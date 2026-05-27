const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');
const { ToolMissingError, INSTALL_HINTS, isCommandNotFound } = require('../errors');

/**
 * Run `composer install --no-dev --optimize-autoloader` in the given folder.
 * This strips dev packages and regenerates the autoloader to only reference
 * production dependencies.
 *
 * Returns true if the command ran, false if no composer.json found (skipped).
 * Throws on command failure.
 */
function composerStripDev(folderAbs) {
  const composerJson = path.join(folderAbs, 'composer.json');
  if (!fs.existsSync(composerJson)) return false;

  try {
    execSync('composer install --no-dev --optimize-autoloader', {
      cwd: folderAbs,
      stdio: 'pipe',
      timeout: 120_000
    });
  } catch (e) {
    if (isCommandNotFound(e)) {
      throw new ToolMissingError('composer', INSTALL_HINTS.composer);
    }
    const stderr = e.stderr ? e.stderr.toString().trim() : '';
    throw new Error(
      `composer install --no-dev failed in ${folderAbs}\n${stderr || e.message}`
    );
  }

  return true;
}

/**
 * Run `composer install` in the given folder to restore dev dependencies
 * after a --no-dev deploy preparation.
 *
 * Returns true if the command ran, false if no composer.json found (skipped).
 * Throws on command failure.
 */
function composerRestoreDev(folderAbs) {
  const composerJson = path.join(folderAbs, 'composer.json');
  if (!fs.existsSync(composerJson)) return false;

  try {
    execSync('composer install', {
      cwd: folderAbs,
      stdio: 'pipe',
      timeout: 120_000
    });
  } catch (e) {
    if (isCommandNotFound(e)) {
      throw new ToolMissingError('composer', INSTALL_HINTS.composer);
    }
    const stderr = e.stderr ? e.stderr.toString().trim() : '';
    throw new Error(
      `composer install (restore) failed in ${folderAbs}\n${stderr || e.message}`
    );
  }

  return true;
}

module.exports = { composerStripDev, composerRestoreDev };
