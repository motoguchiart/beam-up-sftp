#!/usr/bin/env node
/* eslint-disable no-console */

const path = require('node:path');

const { loadConfig } = require('./config/loadConfig');
const { ConfigError, ToolMissingError } = require('./errors');
const { getState, setState, findRunDir, readRunJson } = require('./run/runStore');
const { executeRun, executeRerun } = require('./run/runExecutor');

function printHelp() {
  console.log(`beam-up-sftp

Usage:
  beam-up-sftp run [--config path]
  beam-up-sftp rerun <runId> [--config path]
  beam-up-sftp status
`);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const cmd = args[0];
  const rest = args.slice(1);

  const flags = {};
  const positionals = [];

  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith('--config=')) {
      flags.config = a.slice('--config='.length);
      continue;
    }
    if (a === '--config') {
      flags.config = rest[i + 1];
      i++;
      continue;
    }
    if (a === '-h' || a === '--help') {
      flags.help = true;
      continue;
    }
    positionals.push(a);
  }

  return { cmd, flags, positionals };
}

function defaultConfigPath() {
  return path.resolve(process.cwd(), 'beam-up.config.json');
}

async function main() {
  const { cmd, flags, positionals } = parseArgs(process.argv);

  if (!cmd || flags.help || cmd === 'help') {
    printHelp();
    process.exit(cmd ? 0 : 1);
  }

  if (cmd === 'status') {
    const state = getState();
    if (!state) {
      console.log('No beam-up-sftp state found yet.');
      process.exit(2);
    }

    console.log(`Last run: ${state.lastRunId || '(none)'}`);
    console.log(`Last released commit: ${state.lastReleasedCommit || '(none)'}`);

    if (!state.lastRunId) process.exit(0);

    const runDir = findRunDir(state.lastRunId);
    if (!runDir) {
      console.log(`Run details missing for: ${state.lastRunId}`);
      process.exit(2);
    }

    const runJson = readRunJson(runDir);
    const failed = (runJson.files || []).filter((f) => f.status !== 'uploaded');
    const outcome = runJson.outcome || (failed.length === 0 ? 'pass' : 'fail');
    console.log(`Outcome: ${outcome.toUpperCase()}`);
    console.log(`Files: ${(runJson.files || []).length}, pending/failed: ${failed.length}`);
    console.log(`Location: ${path.relative(process.cwd(), runDir)}`);
    process.exit(failed.length > 0 ? 1 : 0);
  }

  if (cmd === 'run') {
    const configPath = path.resolve(process.cwd(), flags.config || defaultConfigPath());
    const { config, configPathUsed } = loadConfig(configPath);
    const res = await executeRun({ config, configPath: configPathUsed });

    if (res.ok) {
      setState({ lastRunId: res.runId, lastReleasedCommit: res.releasedCommit });
      process.exit(0);
    }

    setState({ lastRunId: res.runId });
    process.exit(1);
  }

  if (cmd === 'rerun') {
    const runId = positionals[0];
    if (!runId) {
      console.error('Missing runId. Example: beam-up-sftp rerun 20260205-120101');
      process.exit(1);
    }

    const configPath = path.resolve(process.cwd(), flags.config || defaultConfigPath());
    const { config, configPathUsed } = loadConfig(configPath);

    const res = await executeRerun({ config, configPath: configPathUsed, runId });
    setState({ lastRunId: runId });
    process.exit(res.ok ? 0 : 1);
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  if (err instanceof ConfigError || err instanceof ToolMissingError) {
    console.error(`\n${err.message}\n`);
  } else {
    console.error(err && err.stack ? err.stack : String(err));
  }
  process.exit(1);
});
