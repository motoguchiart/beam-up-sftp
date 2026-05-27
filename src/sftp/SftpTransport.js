const path = require('node:path');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

class SftpTransport {
  /**
   * Keep `ssh2-sftp-client` usage isolated for easy swapping.
   */
  constructor() {
    this._client = null;
    this._connected = false;
    this._ensuredDirs = new Set();
  }

  async connect({ host, port, user, password }) {
    // Lazy require so `beam-up-sftp status` works without deps installed.
    // eslint-disable-next-line global-require
    const Client = require('ssh2-sftp-client');
    this._client = new Client();

    // ssh2-sftp-client expects `username`
    await this._client.connect({
      host,
      port,
      username: user,
      password
    });
    this._connected = true;
  }

  async end() {
    if (!this._client) return;
    try {
      await this._client.end();
    } finally {
      this._connected = false;
      this._client = null;
      this._ensuredDirs.clear();
    }
  }

  async ensureDir(remoteDirPosix) {
    if (!this._connected) throw new Error('SFTP not connected');
    if (!remoteDirPosix) return;

    const remoteDir = remoteDirPosix.replace(/\\/g, '/');
    if (this._ensuredDirs.has(remoteDir)) return;

    // mkdir -p behavior. If already exists, ignore.
    try {
      await this._client.mkdir(remoteDir, true);
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      // Some servers throw on existing, some don't.
      if (!/exist|failure/i.test(msg)) throw e;
    }

    this._ensuredDirs.add(remoteDir);
  }

  async putFile(localAbsPath, remoteAbsPathPosix, { retries = 1 } = {}) {
    if (!this._connected) throw new Error('SFTP not connected');

    const remoteAbs = remoteAbsPathPosix.replace(/\\/g, '/');
    const remoteDir = path.posix.dirname(remoteAbs);
    await this.ensureDir(remoteDir);

    let attempt = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      attempt++;
      try {
        await this._client.fastPut(localAbsPath, remoteAbs);
        return;
      } catch (e) {
        if (attempt > retries) throw e;
        await sleep(250 * attempt);
      }
    }
  }
}

module.exports = { SftpTransport };
