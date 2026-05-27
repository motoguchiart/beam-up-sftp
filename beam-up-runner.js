#!/usr/bin/env node

const path = require('node:path');
const { spawnSync } = require('node:child_process');

function printHelp() {
  console.log(`beam-up-runner

Copy this file into a project root and run beam-up-sftp from that project.

Required in ./beam-up.config.json:
  "beam-up-sftp-utility-path": "../beam-up-sftp"

Usage:
  node ./beam-up-runner.js
  node ./beam-up-runner.js run
  node ./beam-up-runner.js status
  node ./beam-up-runner.js rerun <runId>
`);
}

const args = process.argv.slice(2);
if (args[0] === '-h' || args[0] === '--help' || args[0] === 'help') {
  printHelp();
  process.exit(0);
}

const PROJECT_ROOT = __dirname;
const projectConfig = require(path.join(PROJECT_ROOT, 'beam-up.config.json'));

const utilityPath = path.resolve(PROJECT_ROOT, projectConfig['beam-up-sftp-utility-path']);
const cliPath = path.join(utilityPath, 'src', 'cli.js');

const cliArgs = args.length > 0 ? args : ['run'];

const result = spawnSync(process.execPath, [cliPath, ...cliArgs], {
  cwd: PROJECT_ROOT,
  stdio: 'inherit',
  env: process.env
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status == null ? 1 : result.status);
