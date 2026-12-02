'use strict';
/* Reading configuration.
 *
 * A value pasted into a hosting dashboard arrives with whatever came with it,
 * and a trailing space or newline is invisible there. Every comparison in
 * this app — DB_DRIVER against 'postgres', STORAGE against 'supabase',
 * NODE_ENV against 'production' — would fail on it, and a connection string
 * with a newline on the end fails deeper still, with a worse message.
 *
 * So values are read through here, trimmed. Surrounding quotes are left
 * alone: stripping them would silently change a value, and the configuration
 * check says so instead.
 */

/** An environment variable, trimmed. Empty or whitespace-only reads as unset. */
function env(name, fallback = undefined) {
  const raw = process.env[name];
  if (raw === undefined || raw === null) return fallback;
  const v = String(raw).trim();
  return v === '' ? fallback : v;
}

/** Trimmed and lowercased, for a value compared against a fixed word. */
function envWord(name, fallback = undefined) {
  const v = env(name);
  return v === undefined ? fallback : v.toLowerCase();
}

/** True when the raw value would differ from the trimmed one. */
const hasStrayWhitespace = name => {
  const raw = process.env[name];
  return typeof raw === 'string' && raw !== raw.trim() && raw.trim() !== '';
};

/** True when the value is wrapped in matching quotes — never stripped, only reported. */
const looksQuoted = name => {
  const v = env(name) || '';
  return v.length > 1 && /^(".*"|'.*')$/s.test(v);
};

module.exports = { env, envWord, hasStrayWhitespace, looksQuoted };
