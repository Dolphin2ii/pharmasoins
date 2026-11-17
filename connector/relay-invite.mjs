// Relay invite capability gateway. Staff authentication and staff operations are served by the
// pharmacy-local application; only the in-pharmacy QR form still crosses the relay, and it is
// authorized by its own single-use, case-bound invitation token. Nothing here holds a staff session,
// a password or a credential.
export function createInviteGateway({ service, now = () => new Date() } = {}) {
  if (!service || typeof service.redeemInvitation !== 'function') throw new Error('invite-service-required');
  const INVITE_REDEEM_LIMIT = 30;
  const inviteAttempts = { count: 0, until: 0 };

  function redeem({ token } = {}) {
    const at = now().getTime();
    if (inviteAttempts.until <= at) { inviteAttempts.count = 0; inviteAttempts.until = at + 60_000; }
    if (inviteAttempts.count >= INVITE_REDEEM_LIMIT) return { ok: false, code: 'rate-limited' };
    inviteAttempts.count += 1;
    return service.redeemInvitation({ token });
  }

  return {
    redeem,
    invitationCase: ({ sessionToken } = {}) => service.invitationCase({ sessionToken }),
    invitationSave: (payload = {}) => service.invitationSave(payload),
    invitationSubmit: (payload = {}) => service.invitationSubmit(payload),
  };
}
