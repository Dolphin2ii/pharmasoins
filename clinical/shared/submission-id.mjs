// One canonical identity contract for the submission ledger. The connector's public intake and the
// consultation service write the same column, so every create, submit, replay, export and restore path
// must accept exactly this range. A backup that loses (or silently nulls) an accepted value would let
// the same operation be committed twice.
export const SUBMISSION_ID = /^[A-Za-z0-9_-]{16,128}$/;
export const SUBMISSION_HASH = /^[a-f0-9]{64}$/;

export const isSubmissionId = (value) => typeof value === 'string' && SUBMISSION_ID.test(value);
export const isSubmissionHash = (value) => typeof value === 'string' && SUBMISSION_HASH.test(value);
