// Synthetic-only request/response boundary for the invitation domain. No framework, no network,
// no cookies, no logging. Pharmacy identity comes only from the injected authenticated staff
// adapter. Production must use the existing verified gateway/session resolver and derive the
// pharmacy from that verified session; caller-supplied headers are not a production trust source.
// The parsed-object body cap below is not a substitute for a server-side byte-stream limit.
const BODY_LIMIT = 8 * 1024;
const HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
});
const STAFF = {
  '/api/staff/patients': ['resolvePatient', ['ramq', 'name', 'dateOfBirth', 'confirmPatientId', 'createConfirmed']],
  '/api/staff/invitations': ['issueInvitation', ['patientId']],
  '/api/staff/invitations/revoke': ['revokeInvitation', ['invitationId']],
  '/api/staff/sessions/end': ['endSessionById', ['sessionId']],
  '/api/staff/patient-state': ['patientState', ['patientId']],
};
const PAD = {
  '/api/pad/redeem': ['redeem', ['token']],
  '/api/pad/resume': ['resume', ['sessionToken']],
  '/api/pad/mismatch': ['reportMismatch', ['sessionToken', 'note']],
  '/api/pad/end': ['endSession', ['sessionToken']],
};

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const refuse = (status, code, extra) => ({ status, headers: HEADERS, body: { ok: false, code, ...extra } });

function statusFor(result) {
  if (result.ok) return 200;
  if (['invalid-input', 'invalid-name', 'invalid-ramq', 'invalid-date-of-birth', 'invalid-note'].includes(result.code)) return 400;
  if (['patient-not-found', 'invitation-not-found', 'session-not-found', 'invitation-unavailable', 'session-unavailable'].includes(result.code)) return 404;
  if (['confirmation-required', 'ambiguous-identity', 'identity-conflict', 'invitation-not-pending', 'mismatch-limit'].includes(result.code)) return 409;
  return 400;
}

export function createInvitationApi({ authenticateStaff, services } = {}) {
  if (typeof authenticateStaff !== 'function' || !isObject(services)) throw new Error('Invalid invitation API configuration');
  for (const [pharmacyId, service] of Object.entries(services)) {
    if (!isObject(service) || service.pharmacyId !== pharmacyId) throw new Error('Service/pharmacy mismatch');
  }

  function staffCall(request, entry) {
    let auth;
    try { auth = authenticateStaff(request.headers ?? {}); } catch { auth = null; }
    const service = auth && typeof auth.pharmacyId === 'string' ? services[auth.pharmacyId] : undefined;
    if (!service) return refuse(401, 'unauthenticated');
    const [action, keys] = entry;
    const input = {};
    for (const key of keys) if (Object.hasOwn(request.body ?? {}, key)) input[key] = request.body[key];
    if (action === 'patientState') {
      const invitations = service.listInvitations(input);
      if (!invitations.ok) return refuse(statusFor(invitations), invitations.code);
      const sessions = service.listSessions(input);
      if (!sessions.ok) return refuse(statusFor(sessions), sessions.code);
      return { status: 200, headers: HEADERS, body: { ok: true, invitations: invitations.invitations, sessions: sessions.sessions } };
    }
    let result;
    try { result = service[action](input); } catch { return refuse(400, 'invalid-input'); }
    if (!isObject(result)) return refuse(400, 'invalid-input');
    if (result.ok) return { status: 200, headers: HEADERS, body: result };
    return refuse(statusFor(result), result.code, result.candidate ? { candidate: result.candidate } : undefined);
  }

  function padCall(request, entry) {
    const [action, keys] = entry;
    const input = {};
    for (const key of keys) if (Object.hasOwn(request.body ?? {}, key)) input[key] = request.body[key];
    let last = null;
    // A token is opaque and tenant-free, so the owning pharmacy is found by lookup, not by the
    // caller. A wrong service returns "unavailable" without mutating anything.
    for (const service of Object.values(services)) {
      let result;
      try { result = service[action](input); } catch { return refuse(500, 'internal-error'); }
      if (result.ok) return { status: 200, headers: HEADERS, body: result };
      if (result.code !== 'invitation-unavailable' && result.code !== 'session-unavailable') return refuse(statusFor(result), result.code);
      last = result.code;
    }
    return refuse(404, last ?? (action === 'redeem' ? 'invitation-unavailable' : 'session-unavailable'));
  }

  return {
    // `request.query` is deliberately never read: a GET or preview path at this boundary cannot
    // consume a token. The URL fragment keeps the token out of normal navigation request targets
    // and referrers, but page script can read it and a POST body/proxy log can record it; these
    // tests do not prove log hygiene or that an active scanner will never POST a redemption.
    handle(request = {}) {
      const method = String(request.method ?? '').toUpperCase();
      const path = request.path;
      if (typeof path !== 'string' || !path.startsWith('/')) return refuse(404, 'not-found');
      const staffEntry = STAFF[path];
      const padEntry = PAD[path];
      if (!staffEntry && !padEntry) return refuse(404, 'not-found');
      if (method !== 'POST') return { ...refuse(405, 'method-not-allowed'), headers: { ...HEADERS, allow: 'POST' } };
      if (request.body !== undefined && !isObject(request.body)) return refuse(400, 'invalid-input');
      let size;
      try { size = Buffer.byteLength(JSON.stringify(request.body ?? {})); } catch { size = BODY_LIMIT + 1; }
      if (size > BODY_LIMIT) return refuse(413, 'body-too-large');
      if (staffEntry) return staffCall(request, staffEntry);
      return padCall(request, padEntry);
    },
  };
}
