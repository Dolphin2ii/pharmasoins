// Central relay configuration. The relay is a deliberately small, self-hostable control plane: it
// publishes the public pharmacy directory, enrolls connectors and forwards opaque envelopes. It has
// no clinical database, no pharmacy private key and no filesystem or SQL passthrough. Every value is
// explicit: there is no default production host, so a fork must state where its relay lives.
import fs from 'node:fs';
import path from 'node:path';

export const RELAY_CONFIG_VERSION = 1;
const PHARMACY = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ORIGIN = /^https:\/\/[a-z0-9.-]+(:\d{2,5})?$/i;
const LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d{2,5})?$/;

function requireAbsolute(value, field) {
  if (typeof value !== 'string' || !value || !path.isAbsolute(value)) throw new Error(`${field}-must-be-absolute`);
  return path.normalize(value);
}

function positiveInt(value, field, { min = 1, max = 1_000_000, fallback } = {}) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${field}-invalid`);
  return number;
}

export function validateRelayConfig(raw, { allowLocalOrigin = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('config-missing');
  const stateDir = requireAbsolute(raw.stateDir, 'state-dir');
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const resolvedState = fs.realpathSync(stateDir);
  const publicOrigin = String(raw.publicOrigin ?? '').replace(/\/+$/, '');
  if (!ORIGIN.test(publicOrigin) && !(allowLocalOrigin && LOCAL_ORIGIN.test(publicOrigin))) {
    throw new Error('public-origin-https-required');
  }
  // Synthetic unverified intake is a test-only exception. It cannot be enabled for an HTTPS
  // production origin, so a real deployment cannot silently accept unverified public forms.
  const allowSyntheticUnverifiedIntake = raw.allowSyntheticUnverifiedIntake === true;
  if (allowSyntheticUnverifiedIntake && !LOCAL_ORIGIN.test(publicOrigin)) {
    throw new Error('synthetic-intake-requires-loopback');
  }
  // A visible label for a clearly fictional test deployment. It is text only: it changes no gate and
  // is never rendered as markup. A real deployment leaves it unset.
  const demoNotice = typeof raw.demoNotice === 'string' ? raw.demoNotice.trim() : '';
  if (demoNotice.length > 240 || /[\u0000-\u001f\u007f<>]/.test(demoNotice)) throw new Error('demo-notice-invalid');
  const port = positiveInt(raw.port, 'port', { min: 1, max: 65535, fallback: 27136 });
  const host = typeof raw.host === 'string' && raw.host ? raw.host : '127.0.0.1';
  return {
    version: RELAY_CONFIG_VERSION,
    stateDir: resolvedState,
    databaseFile: path.join(resolvedState, 'relay.sqlite'),
    publicOrigin,
    port,
    host,
    allowSyntheticUnverifiedIntake,
    demoNotice: demoNotice || null,
    limits: {
      // A request envelope is bounded here as well as at the connector: an oversized or slow client
      // cannot make the relay buffer unbounded ciphertext.
      bodyBytes: positiveInt(raw.limits?.bodyBytes, 'body-limit', {
        min: 4 * 1024, max: 512 * 1024, fallback: 128 * 1024,
      }),
      // Only a staff backup envelope may exceed the normal bound; the relay checks the operation
      // before accepting it, and a pharmacy can have at most the normal in-flight count.
      largeBodyBytes: positiveInt(raw.limits?.largeBodyBytes, 'large-body-limit', {
        min: 512 * 1024, max: 8 * 1024 * 1024, fallback: 7 * 1024 * 1024,
      }),
      // Backup envelopes are multi-megabyte; only a couple may be in flight per pharmacy.
      largeInflightPerPharmacy: positiveInt(raw.limits?.largeInflightPerPharmacy, 'large-inflight-limit', {
        min: 1, max: 8, fallback: 2,
      }),
      inflightPerPharmacy: positiveInt(raw.limits?.inflightPerPharmacy, 'inflight-limit', {
        min: 1, max: 256, fallback: 32,
      }),
      requestsPerMinutePerIp: positiveInt(raw.limits?.requestsPerMinutePerIp, 'ip-limit', {
        min: 1, max: 600, fallback: 60,
      }),
      // Envelopes are ephemeral by design: they expire whether or not anyone collected them.
      requestTtlMs: positiveInt(raw.limits?.requestTtlMs, 'request-ttl', {
        min: 5_000, max: 15 * 60 * 1000, fallback: 2 * 60 * 1000,
      }),
      responseTtlMs: positiveInt(raw.limits?.responseTtlMs, 'response-ttl', {
        min: 5_000, max: 15 * 60 * 1000, fallback: 2 * 60 * 1000,
      }),
      connectorWaitMs: positiveInt(raw.limits?.connectorWaitMs, 'connector-wait', {
        min: 0, max: 60_000, fallback: 25_000,
      }),
    },
  };
}

export function loadRelayConfig(file, options) {
  if (typeof file !== 'string' || !file) throw new Error('config-file-required');
  return validateRelayConfig(JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')), options);
}
