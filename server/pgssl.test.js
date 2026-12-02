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
  assert.doesNotThrow(() => tlsFor(PEM.replace(/\n/g, '\\n')));
});

test('a certificate whose newlines became spaces is accepted', () => {
  // This is what Netlify's variable editor does, and it is invisible in the
  // dashboard: the spaces land on the base64 line boundaries.
  assert.doesNotThrow(() => tlsFor(PEM.replace(/\n/g, ' ')));
});

test('a certificate wrapped in quotes and flattened is still accepted', () => {
  assert.doesNotThrow(() => tlsFor('"' + PEM.replace(/\n/g, ' ') + '"'));
});

test('what comes out is a certificate Node can actually parse', () => {
  // String-shaped is not enough; the rebuilt PEM has to survive X.509 parsing.
  const crypto = require('crypto');
  const { execFileSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lo-x509-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048',
    '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'),
    '-days', '1', '-nodes', '-subj', '/CN=Rebuilt Cert Test'], { stdio: 'ignore' });
  const real = fs.readFileSync(path.join(dir, 'c.pem'), 'utf8');

  const src = fs.readFileSync(path.join(__dirname, 'data', 'postgres.js'), 'utf8');
  const normalise = new Function('raw',
    src.match(/function normalisePem\(raw\) \{[\s\S]*?\n\}/)[0] + '; return normalisePem(raw);');

  for (const mangled of [real.replace(/\n/g, ' '), real.replace(/\n/g, '\\n'), '"' + real + '"']) {
    const cert = new crypto.X509Certificate(normalise(mangled));
    assert.equal(cert.subject, 'CN=Rebuilt Cert Test');
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a chain of several certificates keeps all of them', () => {
  const two = PEM + PEM.replace(/\n/g, ' ');
  const src = fs.readFileSync(path.join(__dirname, 'data', 'postgres.js'), 'utf8');
  const normalise = new Function('raw',
    src.match(/function normalisePem\(raw\) \{[\s\S]*?\n\}/)[0] + '; return normalisePem(raw);');
  assert.equal((normalise(two).match(/BEGIN CERTIFICATE/g) || []).length, 2);
});

test('a path to a certificate file is accepted', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lo-ca-')), 'prod-ca-2021.crt');
  fs.writeFileSync(f, PEM);
  assert.doesNotThrow(() => tlsFor(f));
  fs.rmSync(path.dirname(f), { recursive: true, force: true });
});

test('a value that is neither a PEM nor a file says so, rather than ENOENT', () => {
  assert.throws(() => tlsFor('supabase'), /neither a certificate nor a readable file/);
});

test('a truncated paste — no END line — is refused', () => {
  assert.throws(() => tlsFor('-----BEGIN CERTIFICATE-----\nMIIBtruncated'),
    /no certificate in it/);
});

test('a body that is not base64 is refused rather than handed to TLS', () => {
  assert.throws(() => tlsFor('-----BEGIN CERTIFICATE-----\nnot base64 !!!\n-----END CERTIFICATE-----'),
    /not base64/);
});

test('a local database needs no TLS at all', () => {
  assert.doesNotThrow(() => tlsFor(undefined, 'postgresql://postgres@127.0.0.1:5433/loren'));
});
