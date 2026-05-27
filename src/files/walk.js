const fs = require('node:fs');
const path = require('node:path');

function walkFiles(rootDirAbs) {
  const out = [];
  const stack = [rootDirAbs];

  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (e) {
      // missing permissions or deleted dir; treat as empty
      continue;
    }

    for (const ent of entries) {
      const full = path.join(current, ent.name);

      // skip symlinks (avoid escaping base directory)
      let lst;
      try {
        lst = fs.lstatSync(full);
      } catch {
        continue;
      }
      if (lst.isSymbolicLink()) continue;

      if (ent.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (ent.isFile()) {
        out.push(full);
      }
    }
  }

  return out;
}

module.exports = { walkFiles };

