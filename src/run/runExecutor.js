/* eslint-disable no-console */

const fs = require('node:fs');
const path = require('node:path');

const { SftpTransport } = require('../sftp/SftpTransport');
const { buildFullFilePlan, buildGitDeltaFilePlan } = require('./buildFilePlan');
const { getGitRoot, getHeadCommit } = require('../delta/gitDelta');
const { sanitizeConfigForLogs } = require('../config/loadConfig');
const { PHP_DEV_ONLY_TOKEN } = require('../files/phpDevExcludes');
const { composerStripDev, composerRestoreDev } = require('../files/composerPrepare');
const { npmBuild } = require('../files/npmPrepare');
const log = require('../log/logger');
const {
  getState,
  setState,
  createNewRun,
  readRunJson,
  writeRunJson,
  writeRunReport,
  findRunDir,
  finalizeRunDir
} = require('./runStore');

const PKG_VERSION = require('../../package.json').version;

function errToString(e) {
  if (!e) return 'Unknown error';
  if (typeof e === 'string') return e;
  if (e.message) return e.message;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

function validateDeltaSource(config) {
  const deltaSource = config['delta-source'] || 'git';
  if (deltaSource !== 'git' && deltaSource !== 'sftp') throw new Error('delta-source must be git or sftp');
  if (deltaSource === 'sftp') throw new Error('delta-source=sftp is not implemented in v1');
  return deltaSource;
}

function isWithinRoot(rootAbs, candidateAbs) {
  const rel = path.relative(rootAbs, candidateAbs);
  if (rel === '') return true;
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function getValidatedGitRoot(config) {
  const folders = config['folders-to-upload'];
  if (!Array.isArray(folders) || folders.length === 0) {
    throw new Error('folders-to-upload must be a non-empty array');
  }

  const gitRoot = getGitRoot(folders[0]);
  for (const folderAbs of folders) {
    if (!isWithinRoot(gitRoot, folderAbs)) {
      throw new Error(
        `All upload folders must be within the same git repo.\n` +
        `- gitRoot: ${gitRoot}\n` +
        `- outside: ${folderAbs}`
      );
    }
  }

  return gitRoot;
}

// ---------------------------------------------------------------------------
// Build excluded summary from raw excluded array
// ---------------------------------------------------------------------------

function buildExcludedSummary(excluded) {
  if (!excluded || excluded.length === 0) {
    return { total: 0, bySource: {}, topRules: [] };
  }

  const bySource = {};
  const ruleCounts = {};  // key = "rule|||source", value = count

  for (const e of excluded) {
    bySource[e.source] = (bySource[e.source] || 0) + 1;
    const key = `${e.rule}|||${e.source}`;
    ruleCounts[key] = (ruleCounts[key] || 0) + 1;
  }

  // Top 20 rules by count
  const topRules = Object.entries(ruleCounts)
    .map(([key, count]) => {
      const [rule, source] = key.split('|||');
      return { rule, source, count };
    })
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  return { total: excluded.length, bySource, topRules };
}

// ---------------------------------------------------------------------------
// Console helpers for config display
// ---------------------------------------------------------------------------

function logConfig(config) {
  log.step('Config');

  const folders = config['folders-to-upload'];
  const includes = config.includes;
  let sourceLabel;
  if (Array.isArray(folders)) {
    sourceLabel = folders.map((f) => path.basename(f)).join(', ');
  } else {
    sourceLabel = path.basename(String(folders));
  }
  if (includes && includes.length > 0) {
    sourceLabel += ` (${includes.join(', ')})`;
  }

  log.info(`Source:  ${sourceLabel}`);
  log.info(`Remote:  ${config['remote-base-path']}`);
  log.info(`Host:    ${config.host}:${config.port || 22}`);
  log.info(`Mode:    ${config.mode || 'delta'} (${config['delta-source'] || 'git'})`);
}

// ---------------------------------------------------------------------------
// File plan
// ---------------------------------------------------------------------------

function computeFilePlan({ config }) {
  const mode = config.mode || 'delta';
  const deltaSource = validateDeltaSource(config);

  if (mode === 'full') {
    const { files, excluded, devExcludedCount } = buildFullFilePlan(config);
    return { mode, deltaSource, plan: files, baselineFromCommit: null, devExcludedCount, excluded };
  }

  // delta mode
  const state = getState() || {};
  const lastReleasedCommit = state.lastReleasedCommit;
  if (!lastReleasedCommit) {
    const { files, excluded, devExcludedCount } = buildFullFilePlan(config);
    return { mode: 'full', deltaSource, plan: files, baselineFromCommit: null, devExcludedCount, excluded };
  }

  const { files, excluded, devExcludedCount } = buildGitDeltaFilePlan({ config, fromCommit: lastReleasedCommit });
  return {
    mode,
    deltaSource,
    plan: files,
    baselineFromCommit: lastReleasedCommit,
    devExcludedCount,
    excluded
  };
}

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

async function uploadFiles({ config, runDir, runJson, onlyPending = false }) {
  const sftp = new SftpTransport();
  let anyFailed = false;
  let totalBytes = 0;

  log.step('Connecting');
  await sftp.connect({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password
  });
  log.info(`SFTP connected to ${config.host}:${config.port || 22}`);

  const filesToProcess = onlyPending
    ? runJson.files.filter((f) => f.status !== 'uploaded' && f.status !== 'skipped')
    : runJson.files;

  const total = filesToProcess.length;
  log.step(`Uploading ${total} files`);

  let idx = 0;
  try {
    for (const f of runJson.files) {
      if (onlyPending && f.status === 'uploaded') continue;
      if (onlyPending && f.status === 'skipped') continue;

      idx++;

      if (!fs.existsSync(f.localAbsPath)) {
        f.status = 'failed';
        f.attempts += 1;
        f.sizeBytes = 0;
        f.lastError = 'Local file missing at upload time';
        anyFailed = true;
        log.fileResult(idx, total, f.relPath, false, f.lastError);
        writeRunJson(runDir, runJson);
        continue;
      }

      const fileSize = fs.statSync(f.localAbsPath).size;
      f.sizeBytes = fileSize;
      f.attempts += 1;
      try {
        await sftp.putFile(f.localAbsPath, f.remotePath, { retries: 1 });
        f.status = 'uploaded';
        f.lastError = null;
        totalBytes += fileSize;
        log.fileResult(idx, total, f.relPath, true);
      } catch (e) {
        anyFailed = true;
        f.status = 'failed';
        f.lastError = errToString(e);
        log.fileResult(idx, total, f.relPath, false, f.lastError);
      }

      writeRunJson(runDir, runJson);
    }
  } finally {
    await sftp.end();
  }

  return { anyFailed, totalBytes };
}

// ---------------------------------------------------------------------------
// Execute run
// ---------------------------------------------------------------------------

async function executeRun({ config, configPath }) {
  const deployStart = Date.now();
  log.header(PKG_VERSION);
  logConfig(config);

  // When #PHP_DEV_ONLY# is active, strip dev deps before scanning
  // so the autoloader only references production packages.
  const needsComposerPrep = Array.isArray(config.excludes) &&
    config.excludes.includes(PHP_DEV_ONLY_TOKEN);
  const composerFolders = needsComposerPrep ? config['folders-to-upload'] : [];

  const allFolders = config['folders-to-upload'];
  const hasPrepWork = composerFolders.length > 0 || allFolders.length > 0;

  if (hasPrepWork) {
    log.step('Preparing');

    for (const folderAbs of composerFolders) {
      const folderName = path.basename(folderAbs);
      const started = Date.now();
      const ran = composerStripDev(folderAbs);
      if (ran) {
        const elapsed = ((Date.now() - started) / 1000).toFixed(1);
        log.info(`composer install --no-dev (${folderName}) ${elapsed}s`);
      }
    }

    for (const folderAbs of allFolders) {
      const folderName = path.basename(folderAbs);
      const started = Date.now();
      const ran = npmBuild(folderAbs);
      if (ran) {
        const elapsed = ((Date.now() - started) / 1000).toFixed(1);
        log.info(`npm run build (${folderName}) ${elapsed}s`);
      }
    }
  }

  try {
    const planResult = computeFilePlan({ config });

    const sanitized = sanitizeConfigForLogs(config);
    const { mode, deltaSource, plan, baselineFromCommit, excluded } = planResult;

    const excludedSummary = buildExcludedSummary(excluded);

    // Log scan results
    log.step('Scanning');
    const exNote = excludedSummary.total > 0 ? `, ${excludedSummary.total} excluded` : '';
    if (baselineFromCommit) {
      log.info(`Found ${plan.length} files (delta from ${baselineFromCommit.slice(0, 7)}${exNote})`);
    } else {
      log.info(`Found ${plan.length} files (${mode}${exNote})`);
    }

    const { runId, runJson, runDir } = createNewRun({
      sanitizedConfig: sanitized,
      configPath,
      mode,
      deltaSource,
      files: plan,
      excludedSummary
    });

    if (runJson.files.length === 0) {
      log.info('No files to upload.');
      const outcome = 'pass';
      const elapsedMs = Date.now() - deployStart;
      runJson.outcome = outcome;
      runJson.finishedAt = new Date().toISOString();
      runJson.elapsedMs = elapsedMs;
      runJson.totalBytes = 0;
      writeRunJson(runDir, runJson);
      writeRunReport(runDir, runId, runJson, { outcome, releasedCommit: null });
      const finalDir = finalizeRunDir(runId, outcome);
      log.result(true, 0, 0, path.relative(process.cwd(), finalDir), { elapsedMs, totalBytes: 0 });
      return { ok: true, runId, releasedCommit: (getState() || {}).lastReleasedCommit || null };
    }

    const { anyFailed, totalBytes } = await uploadFiles({ config, runDir, runJson, onlyPending: false });

    const uploaded = runJson.files.filter((f) => f.status === 'uploaded').length;
    const total = runJson.files.length;
    const elapsedMs = Date.now() - deployStart;

    if (anyFailed) {
      const outcome = 'fail';
      runJson.outcome = outcome;
      runJson.finishedAt = new Date().toISOString();
      runJson.elapsedMs = elapsedMs;
      runJson.totalBytes = totalBytes;
      writeRunJson(runDir, runJson);
      writeRunReport(runDir, runId, runJson, { outcome, releasedCommit: null });
      const finalDir = finalizeRunDir(runId, outcome);
      log.result(false, uploaded, total, path.relative(process.cwd(), finalDir), { elapsedMs, totalBytes });
      return { ok: false, runId, releasedCommit: null };
    }

    // Mark released commit only on fully successful run.
    const gitRoot = getValidatedGitRoot(config);
    const head = getHeadCommit(gitRoot);
    setState({ lastReleasedCommit: head });

    const outcome = 'pass';
    runJson.outcome = outcome;
    runJson.finishedAt = new Date().toISOString();
    runJson.elapsedMs = elapsedMs;
    runJson.totalBytes = totalBytes;
    writeRunJson(runDir, runJson);
    writeRunReport(runDir, runId, runJson, { outcome, releasedCommit: head });
    const finalDir = finalizeRunDir(runId, outcome);
    log.result(true, uploaded, total, path.relative(process.cwd(), finalDir), { elapsedMs, totalBytes });
    return { ok: true, runId, releasedCommit: head };
  } finally {
    // Always restore dev deps, even if scanning fails
    if (composerFolders.length > 0) {
      for (const folderAbs of composerFolders) {
        const folderName = path.basename(folderAbs);
        try {
          const ran = composerRestoreDev(folderAbs);
          if (ran) log.info(`composer install (${folderName} dev restored)`);
        } catch (e) {
          // Log but don't fail the deploy for a restore error
          log.info(`Warning: failed to restore dev deps in ${folderName}: ${e.message}`);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Execute rerun
// ---------------------------------------------------------------------------

async function executeRerun({ config, configPath, runId }) {
  const deployStart = Date.now();
  log.header(PKG_VERSION);
  logConfig(config);

  const runDir = findRunDir(runId);
  if (!runDir) {
    throw new Error(`Run not found: ${runId}. Looked in runs/pass/, runs/fail/, and runs/.`);
  }

  const runJson = readRunJson(runDir);

  const pending = runJson.files.filter((f) => f.status !== 'uploaded' && f.status !== 'skipped');
  log.step('Scanning');
  log.info(`Rerun ${runId}: ${pending.length} files to retry`);

  const { anyFailed, totalBytes } = await uploadFiles({ config, runDir, runJson, onlyPending: true });

  const uploaded = runJson.files.filter((f) => f.status === 'uploaded').length;
  const total = runJson.files.length;
  const elapsedMs = Date.now() - deployStart;

  if (anyFailed) {
    const outcome = 'fail';
    runJson.outcome = outcome;
    runJson.finishedAt = new Date().toISOString();
    runJson.elapsedMs = elapsedMs;
    runJson.totalBytes = totalBytes;
    writeRunJson(runDir, runJson);
    writeRunReport(runDir, runId, runJson, { outcome, releasedCommit: null });
    const finalDir = finalizeRunDir(runId, outcome);
    log.result(false, uploaded, total, path.relative(process.cwd(), finalDir), { elapsedMs, totalBytes });
    return { ok: false, runId };
  }

  const gitRoot = getValidatedGitRoot(config);
  const head = getHeadCommit(gitRoot);
  setState({ lastReleasedCommit: head });

  const outcome = 'pass';
  runJson.outcome = outcome;
  runJson.finishedAt = new Date().toISOString();
  runJson.elapsedMs = elapsedMs;
  runJson.totalBytes = totalBytes;
  writeRunJson(runDir, runJson);
  writeRunReport(runDir, runId, runJson, { outcome, releasedCommit: head });
  const finalDir = finalizeRunDir(runId, outcome);
  log.result(true, uploaded, total, path.relative(process.cwd(), finalDir), { elapsedMs, totalBytes });
  return { ok: true, runId };
}

module.exports = { executeRun, executeRerun };
