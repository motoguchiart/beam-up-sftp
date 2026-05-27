const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { ToolMissingError, INSTALL_HINTS, isCommandNotFound } = require('../errors');

/**
 * Check whether a folder has a package.json with a "build" script.
 */
function hasBuildScript(folderAbs) {
  const pkgPath = path.join(folderAbs, 'package.json');
  if (!fs.existsSync(pkgPath)) return false;
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return !!(pkg.scripts && pkg.scripts.build);
  } catch {
    return false;
  }
}

/**
 * Run `npm run build` in the given folder.
 *
 * Returns true if the command ran, false if no package.json or no build
 * script found (skipped).  Throws on command failure.
 */
function npmBuild(folderAbs) {
  if (!hasBuildScript(folderAbs)) return false;

  try {
    execSync('npm run build', {
      cwd: folderAbs,
      stdio: 'pipe',
      timeout: 120_000
    });
  } catch (e) {
    if (isCommandNotFound(e)) {
      throw new ToolMissingError('npm', INSTALL_HINTS.npm);
    }
    const stderr = e.stderr ? e.stderr.toString().trim() : '';
    throw new Error(
      `npm run build failed in ${folderAbs}\n${stderr || e.message}`
    );
  }

  return true;
}

module.exports = { npmBuild };
