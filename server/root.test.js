'use strict';
/* Finding the project's files at runtime.
 *
 * On Netlify the function is bundled into one file by esbuild, so __dirname
 * no longer sits below the project and every route that reads a template or
 * a stylesheet returns 500 — while routing, auth and the database all work,
 * which makes it an unusually misleading failure. These tests pin the two
 * layouts apart, in child processes, since __dirname cannot be moved within
 * one.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/** Build a layout, put root.js at `where`, and ask it for the root. */
function locateFrom(where, { withViews = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-root-'));
  if (withViews) {
    fs.mkdirSync(path.join(dir, 'views'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'views', 'index.ejs'), '<p>hello</p>');
    fs.mkdirSync(path.join(dir, 'public', 'css'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'public', 'css', 'admin.css'), 'body{}');
  }
  const home = path.join(dir, where);
  fs.mkdirSync(home, { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'root.js'), path.join(home, 'root.js'));

  const out = execFileSync(process.execPath,
    ['-e', `const r=require(${JSON.stringify(path.join(home, 'root.js'))});
            console.log(JSON.stringify({root:r.projectRoot(),
              css:require('fs').existsSync(r.inRoot('public','css','admin.css'))}));`],
    { cwd: dir, encoding: 'utf8' });
  const result = JSON.parse(out);
  // Resolve both real paths before the directory goes away: on macOS and in
  // some containers /tmp is a symlink, so the child reports a different
  // spelling of the same place.
  const answer = { root: fs.realpathSync(result.root), css: result.css, expected: fs.realpathSync(dir) };
  fs.rmSync(dir, { recursive: true, force: true });
  return answer;
}

test('a normal checkout resolves to the directory above server/', () => {
  assert.equal(require('./root').projectRoot(), fs.realpathSync(ROOT));
});

test('the templates and stylesheets are found from there', () => {
  const { inRoot } = require('./root');
  assert.ok(fs.existsSync(inRoot('views', 'index.ejs')));
  assert.ok(fs.existsSync(inRoot('public', 'css', 'admin.css')));
});

test('a bundled function, where __dirname sits elsewhere, still finds them', () => {
  // esbuild puts the whole function in one file under .netlify/, so the
  // directory above it holds no views/ at all.
  const r = locateFrom(path.join('.netlify', 'functions-internal'));
  assert.equal(r.root, r.expected,
    'the root must come from the task directory, not from __dirname');
  assert.ok(r.css, 'and the stylesheet must be reachable from it');
});

test('a function one directory down is found too', () => {
  const r = locateFrom('functions');
  assert.equal(r.root, r.expected);
  assert.ok(r.css);
});

test('with nothing to find, it falls back rather than throwing', () => {
  // A wrong answer that names a real path beats an exception with none.
  const r = locateFrom(path.join('deep', 'nested'), { withViews: false });
  assert.ok(r.root.length > 0);
  assert.equal(r.css, false);
});
