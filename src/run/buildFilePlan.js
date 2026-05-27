const path = require('node:path');

const { walkFiles } = require('../files/walk');
const { assertLocalBasePath, filterByIncludeExclude, toRelFromBase } = require('../files/selectFiles');
const { getGitRoot, listChangedFiles, filterToExistingFiles } = require('../delta/gitDelta');
const { resolveExcludes } = require('../files/phpDevExcludes');

function toPosixRel(relPath) {
  return relPath.replace(/\\/g, '/');
}

function toRemotePath(remoteBasePath, folderName, relPathWithinFolder) {
  const relPosix = toPosixRel(relPathWithinFolder);
  return path.posix.join(remoteBasePath, folderName, relPosix);
}

function toDisplayRelPath(folderName, relPathWithinFolder) {
  const relPosix = toPosixRel(relPathWithinFolder);
  return path.posix.join(folderName, relPosix);
}

function isWithinRoot(rootAbs, candidateAbs) {
  const rel = path.relative(rootAbs, candidateAbs);
  if (rel === '') return true;
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function uniqueAbsPaths(items) {
  const seen = new Set();
  const out = [];
  for (const p of items) {
    if (seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

function buildFullFilePlan(config) {
  const foldersToUploadAbs = config['folders-to-upload'];
  const remoteBasePath = config['remote-base-path'];
  const configDir = config._meta && config._meta.configDir;

  if (!Array.isArray(foldersToUploadAbs) || foldersToUploadAbs.length === 0) {
    throw new Error('folders-to-upload must be a non-empty array');
  }

  const out = [];
  const allExcluded = [];
  let totalDevExcluded = 0;
  let totalGitIgnoreFiles = 0;

  for (const folderAbs of foldersToUploadAbs) {
    assertLocalBasePath(folderAbs);
    const folderName = path.basename(path.resolve(folderAbs));

    const { excludes, sourceMap, devCount, gitIgnoreCount } = resolveExcludes(config.excludes, folderAbs, configDir);
    totalDevExcluded += devCount;
    totalGitIgnoreFiles += gitIgnoreCount;

    const roots = config.includes && config.includes.length > 0
      ? config.includes.map((inc) => path.resolve(folderAbs, inc))
      : [folderAbs];

    const absFiles = uniqueAbsPaths(roots.flatMap((r) => walkFiles(r)));
    const { kept, excluded } = filterByIncludeExclude({
      localBasePathAbs: folderAbs,
      includes: config.includes,
      excludes,
      forceIncludes: config['force-includes'],
      sourceMap,
      absFiles
    });

    for (const f of kept) {
      out.push({
        absPath: f.absPath,
        relPath: toDisplayRelPath(folderName, f.relPath),
        remotePath: toRemotePath(remoteBasePath, folderName, f.relPath)
      });
    }

    for (const e of excluded) {
      allExcluded.push({
        relPath: toDisplayRelPath(folderName, e.relPath),
        rule: e.rule,
        source: e.source
      });
    }
  }

  return { files: out, excluded: allExcluded, devExcludedCount: totalDevExcluded, gitIgnoreCount: totalGitIgnoreFiles };
}

function buildGitDeltaFilePlan({ config, fromCommit }) {
  const foldersToUploadAbs = config['folders-to-upload'];
  const remoteBasePath = config['remote-base-path'];
  const configDir = config._meta && config._meta.configDir;
  if (!Array.isArray(foldersToUploadAbs) || foldersToUploadAbs.length === 0) {
    throw new Error('folders-to-upload must be a non-empty array');
  }
  for (const folderAbs of foldersToUploadAbs) assertLocalBasePath(folderAbs);

  const gitRoot = getGitRoot(foldersToUploadAbs[0]);
  for (const folderAbs of foldersToUploadAbs) {
    if (!isWithinRoot(gitRoot, folderAbs)) {
      throw new Error(
        `All upload folders must be within the same git repo for delta mode.\n` +
        `- gitRoot: ${gitRoot}\n` +
        `- outside: ${folderAbs}`
      );
    }
  }
  const changed = listChangedFiles({ gitRoot, fromCommit, toCommit: 'HEAD' });
  const existing = filterToExistingFiles(gitRoot, changed);

  const out = [];
  const allExcluded = [];
  let totalDevExcluded = 0;
  let totalGitIgnoreFiles = 0;

  for (const folderAbs of foldersToUploadAbs) {
    const folderName = path.basename(path.resolve(folderAbs));

    const { excludes, sourceMap, devCount, gitIgnoreCount } = resolveExcludes(config.excludes, folderAbs, configDir);
    totalDevExcluded += devCount;
    totalGitIgnoreFiles += gitIgnoreCount;

    const underFolderAbs = [];
    for (const f of existing) {
      const relToFolder = toRelFromBase(folderAbs, f.absPath);
      if (!relToFolder) continue;
      underFolderAbs.push(f.absPath);
    }

    const { kept, excluded } = filterByIncludeExclude({
      localBasePathAbs: folderAbs,
      includes: config.includes,
      excludes,
      forceIncludes: config['force-includes'],
      sourceMap,
      absFiles: underFolderAbs
    });

    for (const f of kept) {
      out.push({
        absPath: f.absPath,
        relPath: toDisplayRelPath(folderName, f.relPath),
        remotePath: toRemotePath(remoteBasePath, folderName, f.relPath)
      });
    }

    for (const e of excluded) {
      allExcluded.push({
        relPath: toDisplayRelPath(folderName, e.relPath),
        rule: e.rule,
        source: e.source
      });
    }
  }

  return { files: out, excluded: allExcluded, devExcludedCount: totalDevExcluded, gitIgnoreCount: totalGitIgnoreFiles };
}

module.exports = {
  buildFullFilePlan,
  buildGitDeltaFilePlan,
  toRemotePath
};
