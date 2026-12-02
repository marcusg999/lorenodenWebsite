'use strict';
/* Where this project's files live at runtime.
 *
 * Normally that is the directory above server/, and __dirname answers it.
 * Not under Netlify: the function is bundled into a single file by esbuild,
 * which moves __dirname somewhere that has no views/ above it, while the
 * templates and stylesheets named by included_files land relative to the
 * task root instead. The symptom is narrow and confusing — every route that
 * touches the filesystem returns 500 while routing, auth and the database
 * work perfectly.
 *
 * So the root is found rather than assumed: the first candidate that
 * actually holds the templates wins.
 */
const fs = require('fs');
const path = require('path');

const MARKER = path.join('views', 'index.ejs');

let cached = null;

function projectRoot() {
  if (cached) return cached;
  const candidates = [
    path.join(__dirname, '..'),          // a normal checkout
    process.cwd(),                       // a Netlify function: the task root
    process.env.LAMBDA_TASK_ROOT,
  ];
  for (const c of candidates) {
    if (!c) continue;
    try { if (fs.existsSync(path.join(c, MARKER))) return (cached = path.resolve(c)); }
    catch { /* unreadable candidate, try the next */ }
  }
  // Nothing matched. Keep the historical answer so local behaviour is
  // unchanged and the error names a real path.
  return (cached = path.resolve(__dirname, '..'));
}

/** A path inside the project, wherever it turns out to be. */
const inRoot = (...parts) => path.join(projectRoot(), ...parts);

/** Forget the located root — used by the tests. */
const resetRoot = () => { cached = null; };

module.exports = { projectRoot, inRoot, resetRoot };
