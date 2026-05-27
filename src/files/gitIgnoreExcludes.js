const fs = require('node:fs');
const path = require('node:path');

const GIT_IGNORE_TOKEN = '#GIT_IGNORE#';

/**
 * Directories to skip when searching for .gitignore files.
 * These are either handled by other tokens or are noise.
 */
const WALKER_SKIP_DIRS = new Set([
  'node_modules', 'vendor', '.git'
]);

/**
 * Recursively find .gitignore files inside a directory,
 * skipping node_modules/, vendor/, and .git/.
 */
function findGitIgnoreFiles(rootAbs) {
  const results = [];
  const stack = [rootAbs];

  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const ent of entries) {
      if (ent.isDirectory()) {
        if (!WALKER_SKIP_DIRS.has(ent.name)) {
          stack.push(path.join(dir, ent.name));
        }
        continue;
      }
      if (ent.isFile() && ent.name === '.gitignore') {
        results.push(path.join(dir, ent.name));
      }
    }
  }

  return results;
}

/**
 * Parse a single .gitignore file into an array of pattern strings.
 * Skips comments, blank lines, and negation patterns (!).
 */
function parseGitIgnoreFile(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    return [];
  }

  const patterns = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trimEnd();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('!')) continue; // negation – not supported
    // Strip trailing whitespace (unless escaped)
    line = line.replace(/(?<!\\)\s+$/, '');
    if (!line) continue;
    // Strip trailing slash (directory indicator) – we match both files and dirs
    if (line.endsWith('/')) line = line.slice(0, -1);
    // Strip leading slash (anchored to gitignore location – we treat all as unanchored for simplicity)
    if (line.startsWith('/')) line = line.slice(1);
    if (line) patterns.push(line);
  }

  return patterns;
}

/**
 * Walk from startDir up to the filesystem root, stopping at (and including)
 * the first directory that contains a `.git` folder.  Collect any `.gitignore`
 * files found along the way.
 */
function findAncestorGitIgnoreFiles(startDirAbs) {
  const results = [];
  let cur = path.resolve(startDirAbs);

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const candidate = path.join(cur, '.gitignore');
    if (fs.existsSync(candidate)) {
      results.push(candidate);
    }
    // Stop once we've reached the git root.
    if (fs.existsSync(path.join(cur, '.git'))) break;
    const parent = path.dirname(cur);
    if (parent === cur) break; // filesystem root
    cur = parent;
  }

  return results;
}

/**
 * Adapt patterns from an ancestor .gitignore so they are meaningful relative
 * to the upload folder.
 *
 * Given:
 *   gitignoreDir = /project
 *   folderAbs    = /project/car-rental-guide-frontend
 *   folderRel    = car-rental-guide-frontend
 *
 * A pattern like "car-rental-guide-frontend/node_modules" starts with the
 * folder prefix, so it becomes "node_modules" (usable inside the folder).
 *
 * A pattern like "*.log" has no path prefix, so it passes through as-is.
 *
 * A pattern like "other-folder/vendor" targets a different folder entirely,
 * so it is dropped.
 *
 * Patterns with ** (e.g. ** /vendor/** /tests) are kept as-is since they are
 * inherently unanchored and matched by the doublestar-aware matcher.
 */
function adaptAncestorPatterns(rawPatterns, gitignoreDir, folderAbs) {
  const folderRel = path.relative(gitignoreDir, folderAbs).replace(/\\/g, '/');
  const prefix = folderRel + '/';
  const adapted = [];

  for (const p of rawPatterns) {
    const pNorm = p.replace(/\\/g, '/');

    // Patterns containing ** are unanchored – keep as-is.
    if (pNorm.includes('**')) {
      adapted.push(pNorm);
      continue;
    }

    // Single-segment patterns (no slash) are unanchored – keep as-is.
    if (!pNorm.includes('/')) {
      adapted.push(pNorm);
      continue;
    }

    // Multi-segment: check if it targets our upload folder.
    if (pNorm.startsWith(prefix)) {
      const remainder = pNorm.slice(prefix.length);
      if (remainder) adapted.push(remainder);
      continue;
    }

    // Starts with a different folder – not relevant to this upload folder.
    // (drop it)
  }

  return adapted;
}

/**
 * Expand the #GIT_IGNORE# token for a given upload folder.
 *
 * Collects patterns from:
 *   1. .gitignore files in ancestor directories (up to the git root) –
 *      patterns are adapted so paths are relative to the upload folder
 *   2. .gitignore files inside the upload folder itself
 *
 * Returns { patterns: string[], fileCount: number }
 *   patterns  – exclude patterns collected from all .gitignore files
 *   fileCount – number of .gitignore files found
 */
function expandGitIgnoreExcludes(folderAbs) {
  const resolvedFolder = path.resolve(folderAbs);
  const ancestorFiles = findAncestorGitIgnoreFiles(resolvedFolder);
  const innerFiles = findGitIgnoreFiles(resolvedFolder);

  // Deduplicate file paths (ancestor search may overlap with inner at folderAbs).
  const allFilePaths = new Set([...ancestorFiles, ...innerFiles]);

  const seen = new Set();
  const patterns = [];

  for (const filePath of allFilePaths) {
    const gitignoreDir = path.dirname(filePath);
    const isAncestor = !gitignoreDir.startsWith(resolvedFolder);
    const rawParsed = parseGitIgnoreFile(filePath);

    const effective = isAncestor
      ? adaptAncestorPatterns(rawParsed, gitignoreDir, resolvedFolder)
      : rawParsed;

    for (const p of effective) {
      if (!seen.has(p)) {
        seen.add(p);
        patterns.push(p);
      }
    }
  }

  return { patterns, fileCount: allFilePaths.size };
}

module.exports = {
  GIT_IGNORE_TOKEN,
  expandGitIgnoreExcludes
};
