/* eslint-disable no-console */

const useColor = process.stdout.isTTY !== false;

const codes = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
  yellow: '\x1b[33m',
  gray: '\x1b[90m'
};

function c(code, text) {
  if (!useColor) return text;
  return `${codes[code]}${text}${codes.reset}`;
}

function step(title) {
  const line = '\u2500'.repeat(40 - title.length - 1);
  console.log('');
  console.log(c('cyan', `\u2500\u2500 ${title} ${line}`));
}

function info(text) {
  console.log(`  ${text}`);
}

function blank() {
  console.log('');
}

function fileResult(index, total, relPath, ok, error) {
  const pad = String(total).length;
  const num = String(index).padStart(pad, ' ');
  const counter = c('dim', `[${num}/${total}]`);
  if (ok) {
    console.log(`  ${counter} ${relPath} ${c('green', '\u2713')}`);
  } else {
    console.log(`  ${counter} ${relPath} ${c('red', '\u2717 FAIL')}`);
    if (error) console.log(`         ${c('red', error)}`);
  }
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

function formatElapsed(ms) {
  if (ms == null) return '';
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${rem}s`;
}

function result(pass, uploaded, total, runDir, stats) {
  const { elapsedMs, totalBytes } = stats || {};
  step('Result');
  if (pass) {
    console.log(`  ${c('green', c('bold', 'PASS'))}  ${uploaded}/${total} uploaded`);
  } else {
    const failed = total - uploaded;
    console.log(`  ${c('red', c('bold', 'FAIL'))}  ${uploaded}/${total} uploaded, ${failed} failed`);
  }
  const details = [];
  if (elapsedMs != null) details.push(formatElapsed(elapsedMs));
  if (totalBytes != null && totalBytes > 0) details.push(formatBytes(totalBytes));
  if (details.length > 0) {
    console.log(`  ${c('dim', details.join('  \u2502  '))}`);
  }
  if (runDir) {
    console.log(`  ${c('dim', 'Run:')}  ${runDir}`);
  }
  console.log('');
}

function header(version) {
  console.log(`${c('bold', 'beam-up-sftp')} ${c('dim', `v${version}`)}`);
}

module.exports = { step, info, blank, fileResult, result, header };
