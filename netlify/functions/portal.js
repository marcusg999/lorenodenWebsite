'use strict';
/* The admin portal, as a Netlify Function.
 *
 * The same Express app that `npm start` runs, wrapped so Netlify can invoke
 * it per request. Three things make that possible, and all three need
 * Supabase — which is why this file exists only now:
 *
 *   sessions      a row in the database, not memory (a lambda is recycled)
 *   rate limits   a row in the database, for the same reason
 *   uploads       Supabase Storage, because there is no writable disk
 *
 * The public pages are not served from here; Netlify serves those from dist/.
 */
const serverless = require('serverless-http');
const { env, envWord, hasStrayWhitespace, looksQuoted } = require('../../server/env');

/* ---------------------------------------------------------------------
   Configuration, checked before the app is loaded.

   The defaults — SQLite in a file, images in a folder — are right for a
   laptop and impossible here: the only writable path is /tmp, and nothing
   written to it outlives the instance. Loading the app without these set
   therefore dies on whichever write came first, with an ENOENT that says
   nothing about the real problem. So the check happens here, where it can
   name what is missing.
   --------------------------------------------------------------------- */
const REQUIRED = [
  ['DB_DRIVER', v => /^(postgres|pg)$/i.test(v || ''),
    "must be 'postgres'. A function has no disk, so the SQLite default cannot work here."],
  ['DATABASE_URL', v => Boolean(v),
    'the Supabase connection string. Use the transaction pooler on port 6543, and keep the ' +
    'postgres.<project-ref> username — the pooler identifies the project from it.'],
  ['STORAGE', v => /^supabase$/i.test(v || ''),
    "must be 'supabase'. Uploads cannot go to a local folder here."],
  ['SUPABASE_URL', v => Boolean(v), 'https://<project-ref>.supabase.co'],
  ['SUPABASE_SERVICE_KEY', (v, e) => Boolean(v || e.SUPABASE_SERVICE_ROLE_KEY),
    'the Supabase secret key (sb_secret_… or the legacy service_role key). Server-side only.'],
  ['SESSION_SECRET', v => Boolean(v), 'openssl rand -hex 32'],
];

/* Not blockers: the portal runs without these, which is exactly why they go
   unnoticed. Nothing here may stop it starting — a warning that takes the
   site down is a bug, not a warning. */
const RECOMMENDED = [
  ['NODE_ENV', v => v === 'production',
    "should be 'production'. Without it the session cookie is not marked Secure " +
    'and HSTS is off, so a sign-in can travel over plain HTTP.'],
  ['APP_URL', v => /^https:\/\/[^\s]+$/.test(v || ''),
    "this site's own address, e.g. https://example.netlify.app. Password-reset " +
    "links are built from it rather than the request's Host header, so a missing " +
    'value sends the owner somewhere that does not exist.'],
];

/* Values are read trimmed, as the app reads them, so the check and the code
   agree. Quotes are not stripped — that would silently change a value — so
   when they are what is wrong, the line says so. */
const valueOf = name => env(name);
const envView = new Proxy({}, { get: (_, k) => env(String(k)) });

const check = list => list
  .filter(([name, ok]) => !ok(valueOf(name), envView))
  .map(([name, , help]) => {
    const extra = looksQuoted(name) ? '  (its value is wrapped in quotes — remove them)'
      : hasStrayWhitespace(name) ? '  (its value has stray whitespace)'
      : '';
    return `  ${name}  —  ${help}${extra}`;
  });

const problems = check(REQUIRED);
const warnings = check(RECOMMENDED);

const ALSO = warnings.length ? [
  '',
  'Not blocking, but worth setting:',
  '',
  warnings.join('\n'),
] : [];

const EXPLAIN = [
  'The portal is not configured.',
  '',
  problems.join('\n'),
  '',
  'Set these in Netlify under Project configuration → Environment variables,',
  'and make sure each one\'s scope includes Functions: a variable scoped to',
  'Builds only is invisible here, which looks exactly like not setting it.',
  ...ALSO,
  '',
  'The public pages are unaffected — they are static and need none of this.',
  '',
].join('\n');

/* Once the required ones are set the page above is never served again, so a
   recommendation would go unseen. Say it in the log instead, where the
   function's output is read. */
if (warnings.length) {
  console.warn('[portal] configuration worth fixing:\n' + warnings.join('\n'));
}

/* Netlify rewrites (status 200) usually hand the function the original path,
   but a direct call to the function URL does not. Strip the prefix either
   way so Express always sees the route the visitor asked for. */
const FN = /^\/\.netlify\/functions\/[^/?]+/;
const strip = p => (p && p.replace(FN, '')) || '/';

const text = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  body,
});

/* Parse the body here, because nothing else will.
 *
 * serverless-http builds its request with `complete: true`, and
 * body-parser 2.x — the one Express 5 carries — begins with
 * `if (onFinished.isFinished(req)) return next()`. Every parser is
 * therefore skipped, and req.body is left as the raw Buffer that
 * serverless-http assigned. Express 4's body-parser tested a different
 * flag, which is why this pairing used to work.
 *
 * The symptom is narrow and misleading: GETs are perfect, sessions persist,
 * and every form POST fails its CSRF check because req.body._csrf is a
 * property of a Buffer. Multipart is left alone — multer reads the stream
 * itself. */
function parseBody(req) {
  if (!Buffer.isBuffer(req.body)) return;
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const text = req.body.toString('utf8');
  if (type === 'application/x-www-form-urlencoded') {
    req.body = Object.fromEntries(new URLSearchParams(text));
  } else if (type === 'application/json') {
    try { req.body = text ? JSON.parse(text) : {}; }
    catch { req.body = {}; }                    // the route rejects it as a bad value
  }
}

let app = null;
let handler = null;
let bootError = null;

if (!problems.length) {
  app = require('../../server/app');
  handler = serverless(app, {
    request(req) {
      req.url = strip(req.url);
      if (req.originalUrl) req.originalUrl = strip(req.originalUrl);
      parseBody(req);
    },
  });
  // The schema is created once per instance. Hold the failure rather than
  // let it surface as an unhandled rejection, which kills the instance
  // before any request can be answered — and so reports nothing useful.
  app.ready.catch(e => { bootError = e; });
}

exports.handler = async (event, context) => {
  // Keep the pg pool alive between invocations on a warm instance.
  context.callbackWaitsForEmptyEventLoop = false;
  if (problems.length) return text(503, EXPLAIN);

  try {
    await app.ready;
  } catch (e) {
    bootError = e;
  }
  if (bootError) {
    return text(503,
      'The portal cannot reach its database.\n\n  ' + bootError.message + '\n\n' +
      'Check DATABASE_URL: the Supabase transaction pooler on port 6543, with the\n' +
      'postgres.<project-ref> username and the project\'s database password.\n\n' +
      'The public pages are unaffected — they are static and need no database.\n');
  }

  if (event.path) event.path = strip(event.path);
  if (event.rawPath) event.rawPath = strip(event.rawPath);
  return handler(event, context);
};
