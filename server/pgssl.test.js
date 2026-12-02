'use strict';
/* PGSSL_CA. Verification is on by default, so this variable is the way a
   Supabase deployment supplies the CA that Node's bundle does not carry —
   which makes its failure modes worth being exact about. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PEM = '-----BEGIN CERTIFICATE-----\nMIIBnotArealCertificate\n-----END CERTIFICATE-----\n';

/** Build a pool in a fresh module, and report the ssl options it was given. */
function tlsFor(value, url = 'postgresql://u:p@db.example.com:6543/postgres') {
  const prev = { ca: process.env.PGSSL_CA, url: process.env.DATABASE_URL };
  if (value === undefined) delete process.env.PGSSL_CA; else process.env.PGSSL_CA = value;
  process.env.DATABASE_URL = url;
  delete require.cache[require.resolve('./data/postgres')];
  try {
    const driver = require('./data/postgres').create();
    return driver._ssl !== undefined ? driver._ssl : 'built';
  } finally {
    if (prev.ca === undefined) delete process.env.PGSSL_CA; else process.env.PGSSL_CA = prev.ca;
    process.env.DATABASE_URL = prev.url;
    delete require.cache[require.resolve('./data/postgres')];
  }
}

test('a certificate pasted with real newlines is accepted', () => {
  assert.doesNotThrow(() => tlsFor(PEM));
});

test('a certificate whose newlines were escaped is accepted', () => {
  // Hosting dashboards flatten multi-line values; Node's TLS layer then
  // rejects the PEM with a parse error that names nothing useful.
  assert.doesNotThrow(() => tlsFor(PEM.replace(/\n/g, '\\n')));
});

test('a path to a certificate file is accepted', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lo-ca-')), 'prod-ca-2021.crt');
  fs.writeFileSync(f, PEM);
  assert.doesNotThrow(() => tlsFor(f));
  fs.rmSync(path.dirname(f), { recursive: true, force: true });
});

test('a value that is neither says so, rather than ENOENT', () => {
  assert.throws(() => tlsFor('supabase'), /neither a certificate nor a readable file/);
});

test('something that looks like a PEM but is truncated is refused', () => {
  assert.throws(() => tlsFor('-----BEGIN CERTIFICATE-----\nMIIBtruncated'),
    /does not look like a certificate/);
});

test('a local database needs no TLS at all', () => {
  assert.doesNotThrow(() => tlsFor(undefined, 'postgresql://postgres@127.0.0.1:5433/loren'));
});
