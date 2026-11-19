#!/usr/bin/env node
// Cloudflare relay operator CLI. It talks only to the Worker admin API with a dedicated bearer token;
// it never uses a Cloudflare account token, the DKG node-operator token or another project's
// credential. Tokens printed here (only enrollment) are shown once and are not written to disk.
import { normalizePhone } from '../clinical/shared/phone.mjs';
import {
  validateReviewEvidence, validateApproval, sanitizedRegistration,
} from '../relay/registration-core.mjs';

const args = process.argv.slice(2);
const command = args.shift();
function option(name, fallback = null) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
}
function required(name) {
  const value = option(name);
  if (!value) throw new Error(`--${name} is required`);
  return value;
}

const USAGE = `usage: relay/cloudflare-cli.mjs <add-pharmacy|verify|deactivate|enroll|approve-key|revoke-connector|set-staff-origin|rename-pharmacy|list|connectors|events|readiness|registration-list|registration-review|registration-approve|registration-deny|terms-acceptances> --url <worker-url>
  The operator token is read from PHARMASOINS_OPERATOR_TOKEN. It is never accepted on the command line
  and never printed. Use a dedicated token generated for this Worker; do not reuse another project's
  credential.`;

if (!command) {
  console.error(USAGE);
  process.exit(2);
}

const base = required('url').replace(/\/+$/, '');
const token = process.env.PHARMASOINS_OPERATOR_TOKEN;
if (!token || token.length < 32) {
  console.error('PHARMASOINS_OPERATOR_TOKEN is required (at least 32 characters)');
  process.exit(2);
}

async function call(path, body = null, method = body ? 'POST' : 'GET') {
  const response = await fetch(`${base}/relay/v1/admin${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const answer = await response.json().catch(() => null);
  if (!response.ok || !answer?.ok) {
    throw new Error(answer?.code || `admin-request-failed:${response.status}`);
  }
  return answer;
}

try {
  if (command === 'add-pharmacy') {
    const phone = normalizePhone(required('phone'));
    if (!phone) throw new Error('--phone is invalid');
    const answer = await call('/pharmacies', {
      id: required('id'), name: required('name'), address: option('address', ''),
      city: option('city', ''), postalCode: option('postal', ''), phone,
      timezone: option('timezone', 'America/Toronto'),
    });
    console.log(JSON.stringify(answer, null, 2));
  } else if (command === 'verify') {
    const answer = await call(`/pharmacies/${encodeURIComponent(required('id'))}/verify`, {
      reference: required('request'),
    });
    console.log(JSON.stringify(answer, null, 2));
  } else if (command === 'deactivate') {
    console.log(JSON.stringify(await call(`/pharmacies/${encodeURIComponent(required('id'))}/deactivate`, {}), null, 2));
  } else if (command === 'enroll') {
    const answer = await call(`/pharmacies/${encodeURIComponent(required('pharmacy'))}/enroll`, {
      createdBy: option('operator', ''),
      expiresInMs: option('ttl-ms') ? Number(option('ttl-ms')) : undefined,
    });
    console.log(JSON.stringify(answer, null, 2));
  } else if (command === 'approve-key') {
    const answer = await call(`/connectors/${encodeURIComponent(required('connector'))}/approve-key`, {
      keyId: required('key'), reference: required('request'), approvedBy: option('operator', ''),
    });
    console.log(JSON.stringify(answer, null, 2));
  } else if (command === 'revoke-connector') {
    console.log(JSON.stringify(await call(`/connectors/${encodeURIComponent(required('connector'))}/revoke`, {}), null, 2));
  } else if (command === 'set-staff-origin') {
    console.log(JSON.stringify(await call(`/pharmacies/${encodeURIComponent(required('id'))}/staff-origin`, {
      origin: option('origin', ''),
    }), null, 2));
  } else if (command === 'rename-pharmacy') {
    const phone = normalizePhone(required('phone'));
    if (!phone) throw new Error('--phone is invalid');
    console.log(JSON.stringify(await call(`/pharmacies/${encodeURIComponent(required('id'))}/rename`, {
      name: required('name'), address: option('address', ''), city: option('city', ''),
      postalCode: option('postal', ''), phone,
    }), null, 2));
  } else if (command === 'list') {
    const answer = await call('/pharmacies');
    console.log(JSON.stringify(answer, null, 2));
  } else if (command === 'connectors') {
    const pharmacy = option('pharmacy');
    console.log(JSON.stringify(await call(`/connectors${pharmacy ? `?pharmacyId=${encodeURIComponent(pharmacy)}` : ''}`), null, 2));
  } else if (command === 'events') {
    const pharmacyId = option('pharmacy');
    console.log(JSON.stringify(await call(`/events${pharmacyId ? `?pharmacyId=${encodeURIComponent(pharmacyId)}` : ''}`), null, 2));
  } else if (command === 'readiness') {
    console.log(JSON.stringify(await call('/readiness'), null, 2));
  } else if (command === 'registration-list') {
    const status = option('status');
    console.log(JSON.stringify(await call(`/registrations${status ? `?status=${encodeURIComponent(status)}` : ''}`), null, 2));
  } else if (command === 'registration-review') {
    const reference = required('reference');
    const evidence = validateReviewEvidence({
      owner: {
        name: required('owner-name'), licenseReference: required('owner-license'),
        sourceUrl: required('owner-source-url'), retrievedAt: required('owner-retrieved-at'),
        status: required('owner-status'),
      },
      establishment: {
        facilityId: required('facility-id'), name: required('official-name'),
        address: required('official-address'), city: required('official-city'),
        postalCode: option('official-postal', ''), phone: required('official-phone'),
        sourceUrl: required('establishment-source-url'), retrievedAt: required('establishment-retrieved-at'),
      },
      reviewedBy: required('reviewed-by'), reviewNote: option('note', ''),
    });
    const answer = await call(`/registrations/${encodeURIComponent(reference)}/review`, evidence);
    console.log(JSON.stringify({ ...answer, registration: sanitizedRegistration(answer.registration) }, null, 2));
  } else if (command === 'registration-approve') {
    const decision = validateApproval({
      callbackAt: required('callback-at'), callbackBy: required('callback-by'),
      callbackReference: required('callback-reference'), representative: required('representative'),
      authority: required('authority'), connectorIntent: required('connector-intent'),
      connectorId: required('connector'), keyId: required('key'), targetPharmacyId: required('pharmacy'),
      decisionNote: option('note', ''),
    });
    const answer = await call(`/registrations/${encodeURIComponent(required('reference'))}/approve`, {
      ...decision, reason: option('reason', ''),
    });
    console.log(JSON.stringify({ ...answer, registration: sanitizedRegistration(answer.registration) }, null, 2));
  } else if (command === 'registration-deny') {
    const answer = await call(`/registrations/${encodeURIComponent(required('reference'))}/deny`, {
      reason: required('reason'),
    });
    console.log(JSON.stringify({ ...answer, registration: sanitizedRegistration(answer.registration) }, null, 2));
  } else if (command === 'terms-acceptances') {
    const params = new URLSearchParams();
    if (option('reference')) params.set('reference', option('reference'));
    if (option('pharmacy')) params.set('pharmacyId', option('pharmacy'));
    console.log(JSON.stringify(await call(`/terms-acceptances${params.size ? `?${params}` : ''}`), null, 2));
  } else {
    console.error(USAGE);
    process.exit(2);
  }
} catch (error) {
  console.error(`cloudflare-cli: refused: ${error?.message || 'invalid-command'}`);
  process.exit(1);
}
