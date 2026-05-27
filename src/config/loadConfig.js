const fs = require('node:fs');
const path = require('node:path');
const { ConfigError } = require('../errors');

function splitSemicolonList(v) {
  if (v == null) return null;
  if (typeof v !== 'string') throw new Error('Expected a semicolon-separated string');
  const parts = v
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : null;
}

function assertString(obj, key) {
  const v = obj[key];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`Config "${key}" must be a non-empty string`);
  return v;
}

function assertOptionalString(obj, key) {
  const v = obj[key];
  if (v == null) return null;
  if (typeof v !== 'string') throw new Error(`Config "${key}" must be a string`);
  return v;
}

function assertOptionalEnum(obj, key, allowed, defaultValue) {
  const v = obj[key];
  if (v == null) return defaultValue;
  if (typeof v !== 'string' || !allowed.includes(v)) {
    throw new Error(`Config "${key}" must be one of: ${allowed.join(', ')}`);
  }
  return v;
}

function assertOptionalPort(obj, key, defaultValue) {
  const v = obj[key];
  if (v == null) return defaultValue;
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v <= 0) throw new Error(`Config "${key}" must be a number > 0`);
    return v;
  }
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) throw new Error(`Config "${key}" must be a number > 0`);
    return n;
  }
  throw new Error(`Config "${key}" must be a number > 0`);
}

function resolvePathFromConfigDir(configPath, p) {
  const configDir = path.dirname(configPath);
  if (path.isAbsolute(p)) return path.normalize(p);
  return path.resolve(configDir, p);
}

function findProjectEnvDir(startDirAbs) {
  let cur = path.resolve(startDirAbs);
  // Walk up to find the project root (has .git or .gitignore) and return its .env path.
  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (fs.existsSync(path.join(cur, '.git')) || fs.existsSync(path.join(cur, '.gitignore'))) {
      return path.join(cur, '.env');
    }
    const parent = path.dirname(cur);
    if (parent === cur) {
      // Fallback: use directory next to the config file.
      return path.join(startDirAbs, '.env');
    }
    cur = parent;
  }
}

function findLocalOverridePath(startDirAbs) {
  let cur = path.resolve(startDirAbs);
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const candidate = path.join(cur, '.env', 'beam-up.config.local.json');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

function readOptionalLocalOverride(configDirAbs) {
  const overridePath = findLocalOverridePath(configDirAbs);
  if (!overridePath) return { override: null, overridePath: null };

  function parseSimpleAssignments(text) {
    // Fallback for simple KEY=VALUE (or "KEY"="VALUE") formats.
    let body = text.trim();
    if (body.startsWith('{') && body.endsWith('}')) body = body.slice(1, -1);

    const out = {};
    const lines = body.split(/\r?\n/);
    for (const rawLine of lines) {
      let line = rawLine.trim();
      if (!line || line === ',' || line === '{' || line === '}') continue;
      if (line.endsWith(',')) line = line.slice(0, -1).trim();

      const eq = line.indexOf('=');
      if (eq === -1) continue;

      let key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();

      if (key.startsWith('"') && key.endsWith('"')) key = key.slice(1, -1);
      if (key.startsWith("'") && key.endsWith("'")) key = key.slice(1, -1);

      if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
      if (val.startsWith("'") && val.endsWith("'")) val = val.slice(1, -1);

      if (key) out[key] = val;
    }
    return out;
  }

  let overrideRaw;
  const txt = fs.readFileSync(overridePath, 'utf8');
  try {
    if (!txt.trim()) return { override: {}, overridePath };
    overrideRaw = JSON.parse(txt);
  } catch (e) {
    // Fallback for simple assignment files.
    const fallback = parseSimpleAssignments(txt);
    if (Object.keys(fallback).length > 0) {
      overrideRaw = fallback;
    } else {
      const msg = e && e.message ? e.message : String(e);
      throw new Error(
        `Failed to parse local override JSON at ${overridePath}: ${msg}\n` +
        'Expected JSON like:\n' +
        '{\n' +
        '  "password": "your_sftp_password_here"\n' +
        '}\n'
      );
    }
  }

  if (overrideRaw == null || typeof overrideRaw !== 'object' || Array.isArray(overrideRaw)) {
    throw new Error(`Local override must be a JSON object: ${overridePath}`);
  }

  return { override: overrideRaw, overridePath };
}

function normalizeRemoteBasePath(p) {
  if (typeof p !== 'string' || !p.trim()) throw new Error('Config "remote-base-path" must be a non-empty string');
  // always use posix separators for remote
  const normalized = p.replace(/\\/g, '/');
  if (!normalized.startsWith('/')) {
    // allow relative remote paths, but keep as-is; SFTP servers typically accept absolute.
    return normalized.replace(/\/+$/, '');
  }
  return normalized.replace(/\/+$/, '');
}

function sanitizeConfigForLogs(cfg) {
  const out = { ...cfg };
  if (out.password) out.password = '[REDACTED]';
  return out;
}

function loadConfig(configPath) {
  const abs = path.resolve(configPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Config file not found: ${abs}`);
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(abs, 'utf8'));
  } catch (e) {
    throw new Error(`Failed to parse JSON config at ${abs}: ${e && e.message ? e.message : String(e)}`);
  }

  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Config must be a JSON object');
  }

  // Optional local overrides from repo `.env/beam-up.config.local.json`
  const { override, overridePath } = readOptionalLocalOverride(path.dirname(abs));
  if (override) {
    raw = { ...raw, ...override };
    // Convenience mapping: allow storing password under BEAM_UP_SFTP_PASSWORD.
    if (raw.password == null && override.BEAM_UP_SFTP_PASSWORD) {
      raw.password = override.BEAM_UP_SFTP_PASSWORD;
    }
  }

  const mode = assertOptionalEnum(raw, 'mode', ['delta', 'full'], 'delta');
  const deltaSource = assertOptionalEnum(raw, 'delta-source', ['git', 'sftp'], 'git');
  const beamUpSftpUtilityPath = assertOptionalString(raw, 'beam-up-sftp-utility-path');

  const host = assertString(raw, 'host');
  const user = assertString(raw, 'user');
  const port = assertOptionalPort(raw, 'port', 22);

  const PASSWORD_PLACEHOLDER = 'REPLACE_WITH_YOUR_SFTP_PASSWORD';

  // If password is missing or still the placeholder, scaffold a local override file for the user.
  if (typeof raw.password !== 'string' || !raw.password.trim() || raw.password.trim() === PASSWORD_PLACEHOLDER) {
    const envDir = findProjectEnvDir(path.dirname(abs));
    const localFilePath = path.join(envDir, 'beam-up.config.local.json');

    if (!fs.existsSync(localFilePath)) {
      if (!fs.existsSync(envDir)) {
        fs.mkdirSync(envDir, { recursive: true });
      }
      const stub = JSON.stringify({ password: PASSWORD_PLACEHOLDER }, null, 2) + '\n';
      fs.writeFileSync(localFilePath, stub, 'utf8');
    }

    throw new ConfigError(
      `Config "password" must be a non-empty string.\n\n` +
      `A local config stub has been created at:\n` +
      `  ${localFilePath}\n\n` +
      `Open that file and replace the placeholder with your real SFTP password, then re-run beam-up-sftp.\n` +
      `(This file is gitignored and will not be committed.)`
    );
  }

  const password = raw.password;

  const foldersToUploadRaw = assertOptionalString(raw, 'folders-to-upload');
  const remoteBasePathRaw = assertString(raw, 'remote-base-path');

  const includesRaw = assertOptionalString(raw, 'includes');
  const excludesRaw = assertOptionalString(raw, 'excludes');
  const forceIncludesRaw = assertOptionalString(raw, 'force-includes');

  let foldersToUploadList;
  let legacyLocalBasePathAbs = null;
  if (foldersToUploadRaw != null) {
    foldersToUploadList = splitSemicolonList(foldersToUploadRaw);
    if (!foldersToUploadList || foldersToUploadList.length === 0) {
      throw new Error('Config "folders-to-upload" must contain at least one folder');
    }
  } else if (raw['local-base-path'] != null) {
    // Back-compat: allow legacy single-folder config.
    const localBasePathRaw = assertString(raw, 'local-base-path');
    legacyLocalBasePathAbs = resolvePathFromConfigDir(abs, localBasePathRaw);
    foldersToUploadList = [localBasePathRaw];
  } else {
    throw new Error('Config must include "folders-to-upload" (or legacy "local-base-path")');
  }

  const foldersToUpload = foldersToUploadList.map((p) => resolvePathFromConfigDir(abs, p));
  const remoteBasePath = normalizeRemoteBasePath(remoteBasePathRaw);

  const includes = includesRaw ? splitSemicolonList(includesRaw) : null;
  const excludes = excludesRaw ? splitSemicolonList(excludesRaw) : null;
  const forceIncludes = forceIncludesRaw ? splitSemicolonList(forceIncludesRaw) : null;

  const config = {
    host,
    port,
    user,
    password,
    'folders-to-upload': foldersToUpload,
    'remote-base-path': remoteBasePath,
    includes,
    excludes,
    'force-includes': forceIncludes,
    mode,
    'delta-source': deltaSource,
    _meta: {
      configPath: abs,
      configDir: path.dirname(abs),
      localOverridePath: overridePath,
      legacyLocalBasePathAbs,
      beamUpSftpUtilityPath
    }
  };

  return { config, configPathUsed: abs, sanitizedForLogs: sanitizeConfigForLogs(config) };
}

module.exports = {
  loadConfig,
  splitSemicolonList,
  sanitizeConfigForLogs
};
