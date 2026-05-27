const fs = require('node:fs');
const path = require('node:path');

function normalizeRel(relPath) {
  const norm = relPath.replace(/\\/g, path.sep);
  return norm;
}

function splitSegments(relPath) {
  const norm = normalizeRel(relPath);
  return norm.split(path.sep).filter(Boolean);
}

function containsSubPath(relSegments, subSegments) {
  if (subSegments.length === 0) return false;
  if (subSegments.length > relSegments.length) return false;
  for (let i = 0; i <= relSegments.length - subSegments.length; i++) {
    let ok = true;
    for (let j = 0; j < subSegments.length; j++) {
      if (relSegments[i + j] !== subSegments[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Glob → regex conversion for wildcard patterns (e.g. *.log, *.tmp)
// ---------------------------------------------------------------------------

function globToRegex(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      re += '[^/]*';
    } else if (ch === '?') {
      re += '[^/]';
    } else if ('.()[]{}+^$|\\'.includes(ch)) {
      re += '\\' + ch;
    } else {
      re += ch;
    }
  }
  return new RegExp('^' + re + '$');
}

/**
 * Convert a full gitignore-style pattern (possibly containing ** and *)
 * into a regex that matches against the full relative path (posix separators).
 *
 * Examples:
 *   ** /vendor/** /tests  →  matches  vendor/foo/tests  anywhere in the path
 *   *.log                 →  matches  any segment ending in .log
 *   node_modules          →  matches  node_modules as a segment anywhere
 */
function patternToFullPathRegex(pattern) {
  const norm = pattern.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  let re = '';
  let i = 0;
  while (i < norm.length) {
    if (norm[i] === '*' && norm[i + 1] === '*') {
      // ** matches zero or more path segments (including separators)
      i += 2;
      if (norm[i] === '/') i++; // consume trailing slash after **
      re += '(?:.+/)?'; // zero or more segments followed by /
    } else if (norm[i] === '*') {
      re += '[^/]*';
      i++;
    } else if (norm[i] === '?') {
      re += '[^/]';
      i++;
    } else if ('.()[]{}+^$|\\'.includes(norm[i])) {
      re += '\\' + norm[i];
      i++;
    } else if (norm[i] === '/') {
      re += '/';
      i++;
    } else {
      re += norm[i];
      i++;
    }
  }
  // The pattern should match as a contiguous subpath anywhere in the path.
  // Anchor so the pattern matches either at the start or after a /.
  return new RegExp('(?:^|/)' + re + '(?:/|$)');
}

// ---------------------------------------------------------------------------
// Exclude matchers
// ---------------------------------------------------------------------------

function buildExcludeMatchers(excludes) {
  if (!excludes || excludes.length === 0) return [];
  return excludes.map((token) => {
    const t = token.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const segs = t.split('/').filter(Boolean);
    const hasDoublestar = t.includes('**');

    // Patterns with ** need full-path regex matching.
    if (hasDoublestar) {
      return { token, segs, globRe: null, fullPathRe: patternToFullPathRegex(t) };
    }

    // If single-segment pattern contains wildcards, build a regex
    let globRe = null;
    if (segs.length === 1 && /[*?]/.test(t)) {
      globRe = globToRegex(segs[0]);
    }

    return { token, segs, globRe, fullPathRe: null };
  });
}

/**
 * Find which exclude matcher matches the given relative path.
 * Returns the matching matcher object, or null if none matched.
 */
function findExcludeMatch(relPath, excludeMatchers) {
  if (!excludeMatchers || excludeMatchers.length === 0) return null;

  const relPosix = relPath.replace(/\\/g, '/');
  const relSegs = splitSegments(relPath);
  for (const m of excludeMatchers) {
    // Full-path regex for ** patterns
    if (m.fullPathRe) {
      if (m.fullPathRe.test(relPosix)) return m;
      continue;
    }
    if (m.globRe) {
      // Glob pattern – test against each path segment
      for (const seg of relSegs) {
        if (m.globRe.test(seg)) return m;
      }
      continue;
    }
    if (m.segs.length === 1) {
      // Exact folder/file name match anywhere in path
      if (relSegs.includes(m.segs[0])) return m;
      continue;
    }
    // Multi-segment subpath match anywhere
    if (containsSubPath(relSegs, m.segs)) return m;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Force-include matchers (override excludes for specific files)
// ---------------------------------------------------------------------------

/**
 * Build matchers for force-include patterns.
 * Each pattern is tested as an exact relative path match OR as a subpath
 * suffix match (e.g. "assets/css/compiled-tailwind.css" matches
 * "assets/css/compiled-tailwind.css" anywhere).
 */
function buildForceIncludeMatchers(forceIncludes) {
  if (!forceIncludes || forceIncludes.length === 0) return [];
  return forceIncludes.map((pattern) => {
    const norm = pattern.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (norm.includes('**') || /[*?]/.test(norm)) {
      return { pattern: norm, re: patternToFullPathRegex(norm) };
    }
    return { pattern: norm, re: null };
  });
}

/**
 * Check if a relative path matches any force-include pattern.
 */
function isForceIncluded(relPath, forceIncludeMatchers) {
  if (!forceIncludeMatchers || forceIncludeMatchers.length === 0) return false;
  const relPosix = relPath.replace(/\\/g, '/');
  for (const m of forceIncludeMatchers) {
    if (m.re) {
      if (m.re.test(relPosix)) return true;
      continue;
    }
    // Exact match or suffix match
    if (relPosix === m.pattern || relPosix.endsWith('/' + m.pattern)) return true;
  }
  return false;
}

function buildIncludeRoots(localBasePathAbs, includes) {
  if (!includes || includes.length === 0) return null;
  return includes.map((inc) => path.resolve(localBasePathAbs, inc));
}

function isWithinIncludes(absPath, includeRootsAbs) {
  if (!includeRootsAbs) return true;
  for (const r of includeRootsAbs) {
    const rel = path.relative(r, absPath);
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) return true;
  }
  return false;
}

function toRelFromBase(localBasePathAbs, absPath) {
  const rel = path.relative(localBasePathAbs, absPath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel;
}

/**
 * Filter files by include roots and exclude matchers.
 *
 * @param {Object} opts
 * @param {string} opts.localBasePathAbs
 * @param {string[]|null} opts.includes
 * @param {string[]} opts.excludes  - flat pattern strings
 * @param {string[]|null} opts.forceIncludes - patterns that override excludes
 * @param {Map<string,string>|null} opts.sourceMap - pattern → source tag
 * @param {string[]} opts.absFiles
 * @returns {{ kept: Array, excluded: Array }}
 *   kept:     [{ absPath, relPath }]
 *   excluded: [{ relPath, rule, source }]
 */
function filterByIncludeExclude({ localBasePathAbs, includes, excludes, forceIncludes, sourceMap, absFiles }) {
  const includeRootsAbs = buildIncludeRoots(localBasePathAbs, includes);
  const excludeMatchers = buildExcludeMatchers(excludes);
  const forceIncludeMatchers = buildForceIncludeMatchers(forceIncludes);

  const kept = [];
  const excluded = [];

  for (const absPath of absFiles) {
    const rel = toRelFromBase(localBasePathAbs, absPath);
    if (!rel) continue;

    if (!isWithinIncludes(absPath, includeRootsAbs)) {
      excluded.push({ relPath: rel, rule: '(outside includes)', source: 'includes' });
      continue;
    }

    const match = findExcludeMatch(rel, excludeMatchers);
    if (match) {
      // Check if the file is force-included (overrides the exclude).
      if (isForceIncluded(rel, forceIncludeMatchers)) {
        kept.push({ absPath, relPath: rel });
        continue;
      }
      const source = (sourceMap && sourceMap.get(match.token)) || 'config';
      excluded.push({ relPath: rel, rule: match.token, source });
      continue;
    }

    kept.push({ absPath, relPath: rel });
  }

  return { kept, excluded };
}

function assertLocalBasePath(localBasePathAbs) {
  if (!fs.existsSync(localBasePathAbs)) throw new Error(`Upload folder does not exist: ${localBasePathAbs}`);
  const st = fs.statSync(localBasePathAbs);
  if (!st.isDirectory()) throw new Error(`Upload folder must be a directory: ${localBasePathAbs}`);
}

module.exports = {
  assertLocalBasePath,
  filterByIncludeExclude,
  toRelFromBase
};
