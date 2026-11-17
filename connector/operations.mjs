// The complete set of operations a browser may reach through the relay. Public intake/tracking and
// the staff QR form are unauthenticated at the transport but authenticated by capability; staff
// operations require a connector-issued session token inside the encrypted payload. Anything else is
// refused before any local work.
import { PUBLIC_OPERATIONS } from './relay-client.mjs';

export const STAFF_OPERATIONS = Object.freeze([
  'staff.login', 'staff.logout', 'staff.session',
  'staff.queue', 'staff.case', 'staff.note', 'staff.complete', 'staff.assist', 'staff.createCase',
  'staff.addLab', 'staff.removeLab', 'staff.review',
  'staff.createFollowUp', 'staff.updateFollowUp', 'staff.completeFollowUp', 'staff.cancelFollowUp',
  'staff.bookFollowUp', 'staff.book',
  'staff.invitation', 'staff.revokeInvitation',
  'staff.notificationsCount', 'staff.notifications', 'staff.notificationsRead',
  'staff.blocks', 'staff.createBlocks', 'staff.cancelBlock', 'staff.moveBooking',
  'staff.backup.status', 'staff.backup.export', 'staff.backup.restore',
  'staff.intakeList', 'staff.intakeExtend', 'staff.intakeRevoke', 'staff.intakeTracking',
  'staff.profile', 'staff.profileUpdate', 'staff.analytics', 'staff.aggregateExport',
]);

export function createOperationHandler({ intake, staff } = {}) {
  if (!intake) throw new Error('intake service required');
  if (!staff || typeof staff.dispatch !== 'function') throw new Error('staff gateway required');
  const handlers = {
    'intake.verifyKey': (payload) => intake.verifyKey(payload),
    'intake.create': (payload) => intake.createIntake(payload),
    'intake.load': (payload) => intake.load(payload),
    'intake.save': (payload) => intake.save(payload),
    'intake.submit': (payload) => intake.submit(payload),
    'tracking.status': (payload) => intake.trackingStatus(payload),
    'invite.redeem': (payload) => staff.redeem(payload),
    'invite.case': (payload) => staff.invitationCase(payload),
    'invite.save': (payload) => staff.invitationSave(payload),
    'invite.submit': (payload) => staff.invitationSubmit(payload),
  };
  for (const operation of PUBLIC_OPERATIONS) {
    if (typeof handlers[operation] !== 'function') throw new Error(`missing-operation:${operation}`);
  }
  return async ({ operation, payload }) => {
    const safePayload = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    const handler = handlers[operation];
    if (handler) return handler(safePayload);
    if (STAFF_OPERATIONS.includes(operation)) return staff.dispatch(operation, safePayload);
    return { ok: false, code: 'operation-refused' };
  };
}
