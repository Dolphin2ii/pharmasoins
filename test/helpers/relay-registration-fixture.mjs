// Test-only operator workflow for the relay: record a real reviewed registration (real validators) and
// approve one connector key with it. Production does this through relay/cli.mjs with the same functions;
// no test path writes an approval state the CLI could not produce. The approval records the exact pending
// connector and key id, exactly as the CLI does.
import {
  validateRegistration, validateReviewEvidence, validateApproval,
  compareClaimToEvidence,
} from '../../relay/registration.mjs';

let counter = 0;
const reference = () => `reg_fixture_${String(++counter).padStart(8, '0')}`;
const justNow = () => new Date(Date.now() - 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');

export function seedApprovedRegistration(store, {
  pharmacyId, connectorId, keyId, intent = 'initial', reference: ref = reference(),
} = {}) {
  const pharmacy = store.getPharmacy(pharmacyId);
  if (!pharmacy) throw new Error('pharmacy-not-found');
  if (!store.getPendingKey(connectorId, keyId)) throw new Error('connector-key-not-pending');
  const claim = validateRegistration({
    name: pharmacy.name,
    address: pharmacy.address || '1 rue Fictive',
    city: pharmacy.city || 'Montréal',
    postalCode: pharmacy.postalCode || '',
    phone: pharmacy.phone,
    ownerName: 'Marie Fictive',
    representative: 'Marie Fictive',
    representativeRole: 'owner',
    consent: true,
  });
  store.createRegistration({ reference: ref, claim });
  const retrievedAt = justNow();
  const evidence = validateReviewEvidence({
    owner: {
      name: claim.ownerName,
      licenseReference: 'OPQ-FIXTURE-1',
      sourceUrl: 'https://www.opq.org/trouver-un-pharmacien/',
      retrievedAt,
      status: 'verified-current',
    },
    establishment: {
      facilityId: `facility-${pharmacyId}`,
      name: claim.name,
      address: claim.address,
      city: claim.city,
      postalCode: claim.postalCode,
      phone: claim.phone,
      sourceUrl: 'https://listing.example.test/etablissement',
      retrievedAt,
    },
    reviewedBy: 'fixture-operator',
  });
  store.reviewRegistration({ reference: ref, evidence, mismatches: compareClaimToEvidence(claim, evidence) });
  const decision = validateApproval({
    callbackAt: retrievedAt,
    callbackBy: 'fixture-operator',
    callbackReference: `callback-${ref}`,
    representative: claim.representative,
    authority: 'owner',
    connectorIntent: intent,
    connectorId,
    keyId,
    targetPharmacyId: pharmacyId,
  });
  const approved = store.decideRegistration({ reference: ref, status: 'approved', decision, pharmacyId });
  if (!approved) throw new Error('registration-not-approved');
  return ref;
}

// Approve one exact connector key under a fresh (or supplied) approved registration.
export function approveKeyWithRegistration(store, {
  pharmacyId, connectorId, keyId, intent = 'initial', reference,
}) {
  const ref = reference ?? seedApprovedRegistration(store, { pharmacyId, connectorId, keyId, intent });
  return store.approveKey({ connectorId, keyId, reference: ref, approvedBy: 'fixture-operator' });
}
