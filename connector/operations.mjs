// The complete set of operations a browser may reach through the relay. Staff authentication and all
// staff operations moved to the pharmacy-local application reached through its encrypted tunnel, so
// only accountless public intake/tracking and the in-pharmacy QR capabilities remain here. Anything
// else is refused before any local work.
import { PUBLIC_OPERATIONS } from './relay-client.mjs';

export function createOperationHandler({ intake, invite } = {}) {
  if (!intake) throw new Error('intake service required');
  if (!invite || typeof invite.redeem !== 'function' || typeof invite.invitationCase !== 'function') {
    throw new Error('invite gateway required');
  }
  const handlers = {
    'intake.verifyKey': (payload) => intake.verifyKey(payload),
    'intake.create': (payload) => intake.createIntake(payload),
    'intake.load': (payload) => intake.load(payload),
    'intake.save': (payload) => intake.save(payload),
    'intake.submit': (payload) => intake.submit(payload),
    'intake.slots': (payload) => intake.slots(payload),
    'tracking.status': (payload) => intake.trackingStatus(payload),
    'invite.redeem': (payload) => invite.redeem(payload),
    'invite.case': (payload) => invite.invitationCase(payload),
    'invite.save': (payload) => invite.invitationSave(payload),
    'invite.submit': (payload) => invite.invitationSubmit(payload),
  };
  for (const operation of PUBLIC_OPERATIONS) {
    if (typeof handlers[operation] !== 'function') throw new Error(`missing-operation:${operation}`);
  }
  return async ({ operation, payload }) => {
    const safePayload = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    const handler = handlers[operation];
    return handler ? handler(safePayload) : { ok: false, code: 'operation-refused' };
  };
}
