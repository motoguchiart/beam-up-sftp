const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const { ToolMissingError, INSTALL_HINTS, isCommandNotFound } = require('../errors');

function runGit(args, cwd) {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.error) {
    if (isCommandNotFound(res.error)) {
      throw new ToolMissingError('git', INSTALL_HINTS.git);
    }
    throw new Error(`Failed to run git: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const stderr = (res.stderr || '').trim();
    throw new Error(`git ${args.join(' ')} failed: ${stderr || `exit ${res.status}`}`);
  }
  return (res.stdout || '').trim();
}

function getGitRoot(cwd) {
  const out = runGit(['rev-parse', '--show-toplevel'], cwd);
  return out;
}

function getHeadCommit(cwd) {
  return runGit(['rev-parse', 'HEAD'], cwd);
}

function listChangedFiles({ gitRoot, fromCommit, toCommit = 'HEAD' }) {
  // ACMR: added/copied/modified/renamed (no deletions)
  const out = runGit(
    ['diff', '--name-only', '--diff-filter=ACMR', `${fromCommit}..${toCommit}`],
    gitRoot
  );
  if (!out) return [];
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
}

function filterToExistingFiles(gitRoot, relPathsFromGitRoot) {
  const out = [];
  for (const rel of relPathsFromGitRoot) {
    const abs = path.resolve(gitRoot, rel);
    try {
      const st = fs.statSync(abs);
      if (st.isFile()) out.push({ absPath: abs, relFromGitRoot: rel });
    } catch {
      // missing now; skip
    }
  }
  return out;
}

module.exports = {
  getGitRoot,
  getHeadCommit,
  listChangedFiles,
  filterToExistingFiles
};

