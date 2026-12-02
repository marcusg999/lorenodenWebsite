'use strict';
/* Test helper. Loads the Netlify function in a fresh process — the function
   reads its configuration once at load, so each scenario needs its own —
   invokes it for the requests given as a JSON argument, and prints the
   results as JSON. Not a test file itself; server/serverless.test.js drives it. */
const fn = require('../netlify/functions/portal');

const requests = JSON.parse(process.argv[2] || '[]');

(async () => {
  const out = [];
  let cookie = null;
  let csrf = null;
  for (const r of requests) {
    // Build a real form body from the token the previous page carried.
    let body = r.body || null;
    if (r.csrfFromPrevious) {
      body = `_csrf=${encodeURIComponent(csrf || '')}` +
             '&username=nobody%40example.com&password=definitely-the-wrong-one';
      if (r.base64) body = Buffer.from(body).toString('base64');
    }
    const res = await fn.handler({
      path: r.path,
      httpMethod: r.method || 'GET',
      headers: {
        host: 'lorenodenwebsite.netlify.app',
        'x-forwarded-for': '203.0.113.9',
        ...(r.useCookie && cookie ? { cookie } : {}),
        ...(r.headers || {}),
      },
      queryStringParameters: null,
      body,
      isBase64Encoded: Boolean(r.csrfFromPrevious && r.base64),
    }, { callbackWaitsForEmptyEventLoop: true });

    // Carry the session on, so a later request can be a separate invocation
    // that still finds the session — the thing a lambda has to get right.
    const set = (res.multiValueHeaders && res.multiValueHeaders['set-cookie']) ||
                [res.headers && res.headers['set-cookie']].filter(Boolean).flat();
    if (set.length) cookie = String(set[0]).split(';')[0];
    const m = String(res.body || '').match(/name="_csrf" value="([^"]+)"/);
    if (m) csrf = m[1];

    out.push({
      statusCode: res.statusCode,
      body: String(res.body || ''),
      contentType: (res.headers || {})['content-type'] || '',
      location: (res.headers || {})['location'] || '',
      setCookie: set.map(String),
    });
  }
  process.stdout.write(JSON.stringify(out));
})().catch(e => {
  process.stdout.write(JSON.stringify([{ threw: e.message }]));
  process.exitCode = 1;
});
