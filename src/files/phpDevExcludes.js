const fs = require('node:fs');
const path = require('node:path');

const { GIT_IGNORE_TOKEN, expandGitIgnoreExcludes } = require('./gitIgnoreExcludes');

const PHP_DEV_ONLY_TOKEN = '#PHP_DEV_ONLY#';

/**
 * Common junk directories found inside vendor packages that are never
 * needed at runtime. Matched as single-segment folder names anywhere
 * in the path.
 */
const COMMON_VENDOR_JUNK_DIRS = [
  'tests', 'Tests', 'test', 'Test',
  'doc', 'docs',
  '.github', '.psalm',
  'examples', 'example',
  'build', 'tools',
  'bin'
];

/**
 * Common junk files found at vendor package roots. Glob patterns
 * are supported (matched against file basenames via selectFiles.js).
 */
const COMMON_VENDOR_JUNK_FILES = [
  'Makefile',
  'CONTRIBUTING.md',
  '.php-cs-fixer.php',
  '*.dist',
  'phpunit*.xml*'
];

const COMMON_VENDOR_JUNK = [...COMMON_VENDOR_JUNK_DIRS, ...COMMON_VENDOR_JUNK_FILES];

/**
 * Read vendor/composer/installed.json and return the dev-package-names
 * array (Composer 2 format).  Returns null if the file doesn't exist
 * or has no dev-package-names field.
 */
function readDevPackageNames(folderAbs) {
  const installedPath = path.join(folderAbs, 'vendor', 'composer', 'installed.json');
  try {
    const txt = fs.readFileSync(installedPath, 'utf8');
    const data = JSON.parse(txt);
    const names = data['dev-package-names'];
    if (Array.isArray(names) && names.length > 0) return names;
    return null;
  } catch {
    return null;
  }
}

/**
 * Expand the #PHP_DEV_ONLY# token for a given upload folder.
 */
function expandPhpDevExcludes(folderAbs) {
  const devNames = readDevPackageNames(folderAbs);
  const expanded = [...COMMON_VENDOR_JUNK];
  const devCount = devNames ? devNames.length : 0;

  if (devNames) {
    for (const name of devNames) {
      expanded.push(name);
    }
  }

  return { expanded, devCount };
}

// ---------------------------------------------------------------------------
// Unified exclude resolver
// ---------------------------------------------------------------------------

/**
 * Adapt a plain config exclude pattern for a specific upload folder.
 *
 * Exclude patterns in the config may use relative paths from the config
 * directory (e.g. "../car-rental-guide-backend/vendor") or bare folder-name
 * prefixes (e.g. "car-rental-guide-backend/vendor").  This function resolves
 * them to paths relative to the current upload folder so the exclude matcher
 * can compare apples to apples.
 *
 * Returns the adapted pattern string, or null if the pattern targets
 * a different upload folder (and should be skipped for this one).
 */
function adaptConfigExclude(pattern, folderAbs, configDir) {
  const norm = pattern.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  // Single-segment or glob-only patterns are unanchored – keep as-is.
  if (!norm.includes('/')) return norm;
  // Patterns with ** are unanchored – keep as-is.
  if (norm.includes('**')) return norm;

  const resolvedFolder = path.resolve(folderAbs);

  // If configDir is available and the pattern looks like a relative path
  // (starts with ../ or ./), resolve it against the config directory and
  // compute the remainder relative to the upload folder.
  if (configDir && (norm.startsWith('../') || norm.startsWith('./'))) {
    const resolvedPattern = path.resolve(configDir, norm);
    const rel = path.relative(resolvedFolder, resolvedPattern);
    // If the resolved path escapes the upload folder it doesn't apply here.
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return rel.replace(/\\/g, '/') || null;
  }

  // Fallback: strip a bare folder-name prefix (e.g. "car-rental-guide-backend/vendor").
  const folderName = path.basename(resolvedFolder);
  const prefix = folderName + '/';

  if (norm.startsWith(prefix)) {
    const remainder = norm.slice(prefix.length);
    return remainder || null;
  }

  // If the first segment looks like a sibling upload folder (contains no
  // wildcards and differs from this folder's name), skip the pattern for
  // this folder – it targets a different upload folder.
  const firstSeg = norm.split('/')[0];
  if (!/[*?]/.test(firstSeg) && firstSeg !== folderName) {
    return null;
  }

  return norm;
}

/**
 * Given the raw excludes array and an upload folder, resolve all magic
 * tokens (#PHP_DEV_ONLY#, #GIT_IGNORE#) into concrete exclude patterns.
 *
 * Returns {
 *   excludes:       string[],            – flat pattern list
 *   sourceMap:      Map<string, string>,  – pattern → source tag
 *   devCount:       number,
 *   gitIgnoreCount: number
 * }
 */
function resolveExcludes(rawExcludes, folderAbs, configDir) {
  const excludes = [];
  const sourceMap = new Map();
  let devCount = 0;
  let gitIgnoreCount = 0;

  if (!rawExcludes || rawExcludes.length === 0) {
    return { excludes, sourceMap, devCount, gitIgnoreCount };
  }

  for (const item of rawExcludes) {
    if (item === PHP_DEV_ONLY_TOKEN) {
      const { expanded, devCount: dc } = expandPhpDevExcludes(folderAbs);
      devCount += dc;
      for (let i = 0; i < expanded.length; i++) {
        const pat = expanded[i];
        if (!sourceMap.has(pat)) {
          // First COMMON_VENDOR_JUNK.length entries are junk dirs
          const src = i < COMMON_VENDOR_JUNK.length ? '#PHP_DEV_ONLY# (junk)' : '#PHP_DEV_ONLY#';
          sourceMap.set(pat, src);
        }
        excludes.push(pat);
      }
    } else if (item === GIT_IGNORE_TOKEN) {
      const { patterns, fileCount } = expandGitIgnoreExcludes(folderAbs);
      gitIgnoreCount += fileCount;
      for (const pat of patterns) {
        if (!sourceMap.has(pat)) {
          sourceMap.set(pat, '#GIT_IGNORE#');
        }
        excludes.push(pat);
      }
    } else {
      // Plain config exclude – adapt for this upload folder.
      const adapted = adaptConfigExclude(item, folderAbs, configDir);
      if (adapted == null) continue; // targets a different folder
      if (!sourceMap.has(adapted)) {
        sourceMap.set(adapted, 'config');
      }
      excludes.push(adapted);
    }
  }

  return { excludes, sourceMap, devCount, gitIgnoreCount };
}

module.exports = {
  PHP_DEV_ONLY_TOKEN,
  GIT_IGNORE_TOKEN,
  resolveExcludes
};
