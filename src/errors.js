/**
 * User-facing error for configuration problems (missing password, bad values).
 * The CLI prints only the message—no stack trace.
 */
class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

/**
 * User-facing error when a required external tool (git, composer, etc.)
 * is not found on the system PATH.
 * The CLI prints only the message with install hints—no stack trace.
 */
class ToolMissingError extends Error {
  constructor(toolName, installHint) {
    const msg =
      `Required tool "${toolName}" is not installed or not in your PATH.\n\n` +
      `Install it and try again:\n` +
      `  ${installHint}`;
    super(msg);
    this.name = 'ToolMissingError';
    this.toolName = toolName;
  }
}

const INSTALL_HINTS = {
  composer: 'https://getcomposer.org/download/  (or: brew install composer)',
  git: 'https://git-scm.com/downloads  (or: brew install git)',
  npm: 'https://nodejs.org/  (or: brew install node)'
};

/**
 * Check if a child-process error looks like "command not found".
 */
function isCommandNotFound(err) {
  if (!err) return false;
  const stderr = err.stderr ? err.stderr.toString() : '';
  const msg = err.message || '';
  const combined = `${stderr}\n${msg}`.toLowerCase();
  return (
    combined.includes('command not found') ||
    combined.includes('is not recognized') ||
    combined.includes('enoent') ||
    (err.code === 'ENOENT')
  );
}

module.exports = { ConfigError, ToolMissingError, INSTALL_HINTS, isCommandNotFound };
