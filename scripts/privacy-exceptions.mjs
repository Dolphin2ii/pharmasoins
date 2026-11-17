// Geometry is evidence, never privacy clearance. There is no defined exact-artifact privacy
// adjudication mechanism, so no screening exception may be authorized, applied or written.
// Do not add an adjudication credential, role, evidence standard, approval schema or clearance
// assertion here without an explicit owner/product decision.
export const PRIVACY_MATCHER = "INTAKE_PHI-patient-name-v1";
export const PRIVACY_EXCEPTION_REASON = "layout-column-pad";
// Screening state is not verification: published material keeps its automatic label.
export const PRIVACY_EXCEPTION_LABEL = "automatically curated; not human verified";

export function refusePrivacyAdjudication() {
  const error = new Error(
    "Exact-artifact privacy adjudication is unavailable: derived geometry is evidence only, so no screening exception may be authorized, applied or written",
  );
  error.code = "PRIVACY_ADJUDICATION_UNAVAILABLE";
  throw error;
}
