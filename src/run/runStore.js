const fs = require('node:fs');
const path = require('node:path');

const STATE_DIR = path.resolve(process.cwd(), '.beam-up');
const STATE_PATH = path.resolve(STATE_DIR, 'state.json');

function ensureDir(absDir) {
  fs.mkdirSync(absDir, { recursive: true });
}

function nowId() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function getState() {
  try {
    const txt = fs.readFileSync(STATE_PATH, 'utf8');
    const parsed = JSON.parse(txt);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}

function setState(patch) {
  ensureDir(STATE_DIR);
  const current = getState() || {};
  const next = { ...current, ...patch };
  fs.writeFileSync(STATE_PATH, JSON.stringify(next, null, 2) + '\n', 'utf8');
}

// ---------------------------------------------------------------------------
// Run directory helpers
// ---------------------------------------------------------------------------

function getRunsDir() {
  return path.resolve(process.cwd(), 'runs');
}

/**
 * Staging directory used while the run is in progress (before outcome is known).
 */
function getStagingRunDir(runId) {
  return path.resolve(getRunsDir(), runId);
}

/**
 * Final directory after the run is classified as pass or fail.
 */
function getOutcomeRunDir(runId, outcome) {
  return path.resolve(getRunsDir(), outcome, runId);
}

/**
 * Search for a run directory across pass/, fail/ and legacy flat locations.
 * Returns the absolute path if found, or null.
 */
function findRunDir(runId) {
  const candidates = [
    getOutcomeRunDir(runId, 'pass'),
    getOutcomeRunDir(runId, 'fail'),
    getStagingRunDir(runId) // legacy / in-progress
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'run.json'))) return dir;
  }
  return null;
}

function getRunJsonPath(runDir) {
  return path.resolve(runDir, 'run.json');
}

function getRunMdPath(runDir, runId) {
  return path.resolve(runDir, `${runId}-run.md`);
}

// ---------------------------------------------------------------------------
// Create / read / write run JSON
// ---------------------------------------------------------------------------

function createNewRun({ sanitizedConfig, configPath, mode, deltaSource, files, excludedSummary }) {
  const runId = nowId();
  const runDir = getStagingRunDir(runId);
  ensureDir(runDir);

  const runJson = {
    runId,
    startedAt: new Date().toISOString(),
    configPath,
    config: sanitizedConfig,
    mode,
    deltaSource,
    outcome: null,
    finishedAt: null,
    excludedSummary: excludedSummary || null,
    files: files.map((f) => ({
      relPath: f.relPath,
      localAbsPath: f.absPath,
      remotePath: f.remotePath,
      status: 'pending',
      attempts: 0,
      lastError: null
    }))
  };

  fs.writeFileSync(getRunJsonPath(runDir), JSON.stringify(runJson, null, 2) + '\n', 'utf8');

  return { runId, runJson, runDir };
}

function readRunJson(runDir) {
  const p = getRunJsonPath(runDir);
  const txt = fs.readFileSync(p, 'utf8');
  return JSON.parse(txt);
}

function writeRunJson(runDir, runJson) {
  fs.writeFileSync(getRunJsonPath(runDir), JSON.stringify(runJson, null, 2) + '\n', 'utf8');
}

// ---------------------------------------------------------------------------
// Finalize: write report + move to outcome directory
// ---------------------------------------------------------------------------

function formatDuration(startIso, endIso) {
  const ms = new Date(endIso) - new Date(startIso);
  return formatMs(ms);
}

function formatMs(ms) {
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${rem}s`;
}

function formatBytes(bytes) {
  if (bytes == null || bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let val = bytes;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return i === 0 ? `${val} ${units[i]}` : `${val.toFixed(1)} ${units[i]}`;
}

/**
 * Build and write the final -run.md report with a file table and PASS/FAIL.
 */
function writeRunReport(runDir, runId, runJson, { outcome, releasedCommit }) {
  const uploaded = runJson.files.filter((f) => f.status === 'uploaded').length;
  const total = runJson.files.length;
  const tag = outcome === 'pass' ? 'PASS' : 'FAIL';

  const lines = [];

  // Header
  lines.push(`# beam-up-sftp run ${runId} -- ${tag}`);
  lines.push('');

  // Metadata
  lines.push(`- Started: ${runJson.startedAt}`);
  if (runJson.finishedAt) {
    lines.push(`- Finished: ${runJson.finishedAt}`);
    const duration = runJson.elapsedMs != null
      ? formatMs(runJson.elapsedMs)
      : formatDuration(runJson.startedAt, runJson.finishedAt);
    lines.push(`- Duration: ${duration}`);
  }
  if (runJson.totalBytes != null && runJson.totalBytes > 0) {
    lines.push(`- Transferred: ${formatBytes(runJson.totalBytes)}`);
  }
  lines.push(`- Mode: \`${runJson.mode}\` / \`${runJson.deltaSource}\``);
  const host = runJson.config.host || '';
  const port = runJson.config.port || 22;
  lines.push(`- Host: \`${host}:${port}\``);

  // Source folders
  const folders = runJson.config['folders-to-upload'] || runJson.config['local-base-path'] || '';
  const includes = runJson.config.includes;
  let sourceLabel;
  if (Array.isArray(folders)) {
    sourceLabel = folders.map((f) => path.basename(f)).join(', ');
  } else {
    sourceLabel = typeof folders === 'string' ? path.basename(folders) : '';
  }
  if (includes && includes.length > 0) {
    sourceLabel += ` (${includes.join(', ')})`;
  }
  lines.push(`- Source: \`${sourceLabel}\``);
  lines.push(`- Remote: \`${runJson.config['remote-base-path'] || ''}\``);
  lines.push('');

  // File table
  lines.push(`## Files (${total})`);
  lines.push('');

  if (total > 0) {
    lines.push('| # | File | Status |');
    lines.push('|---|------|--------|');
    runJson.files.forEach((f, i) => {
      let status;
      if (f.status === 'uploaded') {
        status = 'PASS';
      } else if (f.status === 'failed') {
        status = f.lastError ? `FAIL: ${f.lastError}` : 'FAIL';
      } else {
        status = f.status.toUpperCase();
      }
      lines.push(`| ${i + 1} | \`${f.relPath}\` | ${status} |`);
    });
  } else {
    lines.push('No files to upload.');
  }

  lines.push('');

  // Excluded summary
  const exSum = runJson.excludedSummary;
  if (exSum && exSum.total > 0) {
    lines.push(`## Excluded (${exSum.total} files)`);
    lines.push('');
    lines.push('| Source | Files |');
    lines.push('|--------|-------|');
    for (const [source, count] of Object.entries(exSum.bySource)) {
      lines.push(`| ${source} | ${count} |`);
    }
    if (exSum.topRules && exSum.topRules.length > 0) {
      lines.push('');
      lines.push('<details><summary>Top rules</summary>');
      lines.push('');
      lines.push('| Rule | Source | Files |');
      lines.push('|------|--------|-------|');
      for (const r of exSum.topRules) {
        lines.push(`| \`${r.rule}\` | ${r.source} | ${r.count} |`);
      }
      lines.push('');
      lines.push('</details>');
    }
    lines.push('');
  }

  // Summary
  lines.push('## Summary');
  lines.push('');

  const statParts = [];
  if (runJson.elapsedMs != null) statParts.push(formatMs(runJson.elapsedMs));
  if (runJson.totalBytes != null && runJson.totalBytes > 0) statParts.push(formatBytes(runJson.totalBytes));
  const statSuffix = statParts.length > 0 ? ` (${statParts.join(', ')})` : '';

  if (outcome === 'pass') {
    lines.push(`**PASS** -- ${uploaded}/${total} uploaded${statSuffix}`);
    if (releasedCommit) {
      lines.push('');
      lines.push(`Released commit: \`${releasedCommit}\``);
    }
  } else {
    const failed = total - uploaded;
    lines.push(`**FAIL** -- ${uploaded}/${total} uploaded, ${failed} failed${statSuffix}`);
    lines.push('');
    lines.push(`Rerun: \`beam-up-sftp rerun ${runId}\``);
  }

  lines.push('');
  fs.writeFileSync(getRunMdPath(runDir, runId), lines.join('\n') + '\n', 'utf8');
}

/**
 * Move the run directory from staging to runs/pass/ or runs/fail/.
 * Returns the new absolute directory path.
 */
function finalizeRunDir(runId, outcome) {
  const src = getStagingRunDir(runId);
  const dest = getOutcomeRunDir(runId, outcome);

  // If already in the target location (e.g. rerun), nothing to do.
  if (src === dest) return dest;

  // Handle rerun: source may already be in pass/ or fail/ instead of staging.
  const actualSrc = findRunDir(runId);
  if (!actualSrc) throw new Error(`Run directory not found for ${runId}`);
  if (actualSrc === dest) return dest;

  ensureDir(path.dirname(dest));
  fs.renameSync(actualSrc, dest);
  return dest;
}

module.exports = {
  getState,
  setState,
  nowId,
  createNewRun,
  readRunJson,
  writeRunJson,
  writeRunReport,
  findRunDir,
  finalizeRunDir,
  getRunsDir,
  getStagingRunDir,
  getOutcomeRunDir,
  getRunJsonPath,
  getRunMdPath
};
