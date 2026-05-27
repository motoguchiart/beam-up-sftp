# beam-up-sftp

Minimal CLI for creating simple releases by uploading changed files to a server over SFTP.

This repo is meant to live once in its own shared folder and be called from other projects.

## Shared Tool Setup

```bash
cd /Users/igsu/Projects/beam-up-sftp
npm install
```

You can run it directly:

```bash
cd /path/to/project
node /Users/igsu/Projects/beam-up-sftp/src/cli.js run
```

Or copy the root runner into a project:

```bash
cp /Users/igsu/Projects/beam-up-sftp/beam-up-runner.js /path/to/project/beam-up-runner.js
```

The copied runner uses its own folder as the project root, then calls the shared utility CLI from there. For example, if it lives at `/Users/igsu/Projects/namecheckup/beam-up-runner.js`, then `./namecheckup-frontend` in `beam-up.config.json` resolves to `/Users/igsu/Projects/namecheckup/namecheckup-frontend`.

Set the shared tool path in that project's `beam-up.config.json` with `beam-up-sftp-utility-path`. Then from the project:

```bash
node ./beam-up-runner.js
node ./beam-up-runner.js status
node ./beam-up-runner.js rerun 20260205-120101
```

See [BEAM-UP-RUNNER.md](./BEAM-UP-RUNNER.md) for runner-specific setup.

Optional `package.json` scripts in the project:

```json
{
  "scripts": {
    "deploy": "node ./beam-up-runner.js",
    "deploy:status": "node ./beam-up-runner.js status",
    "deploy:rerun": "node ./beam-up-runner.js rerun"
  }
}
```

## Project Layout

Example for `namecheckup`:

```text
namecheckup/
  beam-up.config.json
  .env/
    beam-up.config.local.json
  namecheckup-frontend/
  namecheckup-data/
```

`beam-up.config.json`:

```json
{
  "beam-up-sftp-utility-path": "../beam-up-sftp",
  "host": "s33.wpx.net",
  "port": "2222",
  "user": "nc_sftp_deployer.ftp@namecheckup.com",
  "folders-to-upload": "./namecheckup-frontend;./namecheckup-data",
  "remote-base-path": "/wp-content/plugins/",
  "includes": "",
  "excludes": "#GIT_IGNORE#;#PHP_DEV_ONLY#;./namecheckup-data/vendor;./namecheckup-data/composer.json",
  "force-includes": "assets/css/compiled-tailwind.css",
  "mode": "full",
  "delta-source": "git"
}
```

`.env/beam-up.config.local.json`:

```json
{
  "password": "your_sftp_password_here"
}
```

Relative paths in `folders-to-upload`, `excludes`, and the legacy `local-base-path` are resolved from the directory containing `beam-up.config.json`. That means project-local paths like `./namecheckup-frontend;./namecheckup-data` work when the config is in the project root.

## Config Keys

- `host`, `port`, `user`, `password` (SFTP password auth only)
- `folders-to-upload`: `;`-separated local folders to upload
- `remote-base-path`: remote entrance directory to upload into
- `includes`: optional `;`-separated folders under each upload root
- `excludes`: optional `;`-separated folder names or relative paths to exclude
- `force-includes`: optional `;`-separated paths that override excludes
- `mode`: `delta` or `full` (default: `delta`)
- `delta-source`: `git` or `sftp` (default: `git`, `sftp` is not implemented in v1)

Each upload folder is uploaded into its own remote subfolder:

```text
remote-base-path/<folderBasename>/...
```

## Direct CLI

If installed or linked as a bin:

```bash
beam-up-sftp run
beam-up-sftp run --config ./beam-up.config.json
beam-up-sftp status
beam-up-sftp rerun 20260205-120101
```

The old `beam-up` bin name is still available as an alias.

## Build Preparation

Before scanning files, beam-up-sftp automatically runs preparation steps for each upload folder:

- Composer: If `#PHP_DEV_ONLY#` is in `excludes` and a `composer.json` exists, runs `composer install --no-dev` to strip dev dependencies. Dev deps are restored after the run.
- npm: If a `package.json` with a `build` script exists, runs `npm run build` to compile assets.

## Delta Mode

`mode=delta` + `delta-source=git`:

- beam-up-sftp remembers the last released git commit in `.beam-up/state.json` under the project working directory.
- Each run uploads files changed since that commit, filtered to `folders-to-upload` and `includes/excludes`.
- On the first delta run with no state yet, it behaves like a full upload and then records `HEAD` as baseline.

## Run Logs And Rerun

Each run creates:

- `runs/<outcome>/<runId>/<runId>-run.md`
- `runs/<outcome>/<runId>/run.json`

If a run partially failed, rerun it:

```bash
beam-up-sftp rerun <runId>
```

This only attempts files not marked as `uploaded` in that run's `run.json`.
