# beam-up-runner

`beam-up-runner.js` is the copyable project-local script for running the shared `beam-up-sftp` utility.

## Copy It

```bash
cp /Users/igsu/Projects/beam-up-sftp/beam-up-runner.js /Users/igsu/Projects/namecheckup/beam-up-runner.js
```

## Configure The Project

In `/Users/igsu/Projects/namecheckup/beam-up.config.json`, set the shared utility path:

```json
{
  "beam-up-sftp-utility-path": "../beam-up-sftp",
  "folders-to-upload": "./namecheckup-frontend;./namecheckup-data"
}
```

The utility path may be absolute or relative to the project root.

## Run It

From the project root:

```bash
node ./beam-up-runner.js
node ./beam-up-runner.js status
node ./beam-up-runner.js rerun 20260205-120101
node ./beam-up-runner.js --help
```

With package scripts:

```json
{
  "scripts": {
    "deploy": "node ./beam-up-runner.js",
    "deploy:status": "node ./beam-up-runner.js status",
    "deploy:rerun": "node ./beam-up-runner.js rerun"
  }
}
```
