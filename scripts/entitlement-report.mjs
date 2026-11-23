#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lawfulEvidencePlan } from './curation-backlog.mjs';
import { RIGHTS_MANIFEST_VERSION } from './rights-manifest.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const ALLOWED_NOTICE_HOSTS = new Set(['www.inesss.qc.ca', 'www.opq.org']);
const TRACK1_DISPOSITIONS = new Set(['never-attempted']);
const TRACK2_DISPOSITIONS = new Set(['blocked-acquisition-unresolved']);
const TRACK3_DISPOSITIONS = new Set(['blocked-integrity', 'blocked-accounting', 'rights-recorded-unverified']);
const TRACK4_DISPOSITIONS = new Set([
  'attention-proposal',
  'blocked-privacy',
  'blocked-quarantine',
  'retry-due',
  'retry-deferred',
  'unknown-attention',
]);

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) deepFreeze(entry);
    Object.freeze(value);
  }
  return value;
}

export const SOURCE_ENTITLEMENT_POLICIES = deepFreeze({
  'health-canada-dpd': {
    host: 'health-products.canada.ca',
    status: 'resolved-dataset-licence',
    licence: 'Open Government Licence – Canada v2.0',
    licensingUrl: 'https://open.canada.ca/en/open-government-licence-canada',
    datasetUrl: 'https://open.canada.ca/data/en/dataset/bf55e42a-63cb-4556-bfd8-44f26e5a36fe',
    robotsCheckedAt: '2026-11-23',
    robotsStatus: 404,
    commercialUsePermitted: true,
    writtenAuthorizationRequired: false,
    automaticGrantAllowed: false,
    exclusions: ['personal-information', 'third-party-sponsor-monographs', 'official-symbols', 'third-party-intellectual-property'],
  },
  inesss: {
    host: 'www.inesss.qc.ca',
    status: 'partially-resolved-noncommercial-notice',
    licensingUrl: 'https://www.inesss.qc.ca/droits-dauteur.html',
    robotsCheckedAt: '2026-11-23',
    robotsStatus: 200,
    commercialUsePermitted: false,
    writtenAuthorizationRequired: true,
    writtenAuthorizationScope: 'commercial-or-blanket-automated-reuse',
    contact: 'droitdauteur@inesss.qc.ca',
    automaticGrantAllowed: false,
    supportedDocumentPolicies: ['INESSS-attribution', 'INESSS-noncommercial-attribution'],
  },
  opq: {
    host: 'www.opq.org',
    status: 'partially-resolved-document-notice',
    licensingUrl: 'https://www.opq.org/politique-de-confidentialite/',
    robotsCheckedAt: '2026-11-23',
    robotsStatus: 200,
    commercialUsePermitted: false,
    writtenAuthorizationRequired: true,
    writtenAuthorizationScope: 'commercial-or-full-document-or-blanket-automated-reuse',
    automaticGrantAllowed: false,
    supportedDocumentPolicies: ['OPQ-partial-reproduction'],
  },
  'quebec-crown': {
    hosts: [
      'www.legisquebec.gouv.qc.ca',
      'www.publicationsduquebec.gouv.qc.ca',
      'msss.gouv.qc.ca',
      'publications.msss.gouv.qc.ca',
    ],
    status: 'unresolved-written-authorization-required',
    licensingUrl: 'https://www.quebec.ca/droit-auteur',
    requestFormUrl: 'https://www.quebec.ca/droit-auteur/demande-autorisation',
    contact: 'droitdauteur@mcc.gouv.qc.ca',
    robotsCheckedAt: '2026-11-23',
    robotsStatuses: {
      'www.legisquebec.gouv.qc.ca': 403,
      'www.publicationsduquebec.gouv.qc.ca': 200,
      'msss.gouv.qc.ca': 200,
      'publications.msss.gouv.qc.ca': 404,
    },
    commercialUsePermitted: false,
    writtenAuthorizationRequired: true,
    automaticGrantAllowed: false,
  },
  ramq: {
    host: 'www.ramq.gouv.qc.ca',
    status: 'blocked-access-control-and-crown-copyright',
    licensingUrl: 'https://www.quebec.ca/droit-auteur',
    robotsCheckedAt: '2026-11-23',
    robotsStatus: 403,
    commercialUsePermitted: false,
    writtenAuthorizationRequired: true,
    automaticGrantAllowed: false,
  },
});

function sanitizeHostLabel(value) {
  if (typeof value !== 'string' || !value.trim()) return 'unspecified-or-unsupported-host';
  const normalized = value.trim().toLowerCase();
  return ALLOWED_NOTICE_HOSTS.has(normalized) ? normalized : 'other-host';
}

function sumDispositions(dispositions, targetSet) {
  let total = 0;
  for (const key of targetSet) {
    const val = dispositions[key];
    if (val !== undefined) {
      if (!Number.isSafeInteger(val) || val < 0) throw new Error(`Invalid disposition count for ${key}`);
      total += val;
    }
  }
  return total;
}

/**
 * Summarize a read-only `lawfulEvidencePlan()` result into four disjoint entitlement tracks
 * without emitting slugs, source URLs, quotes, or PHI.
 */
export function buildEntitlementReport(plan) {
  if (
    !plan
    || typeof plan !== 'object'
    || Array.isArray(plan)
    || plan.scope !== 'local-lawful-evidence-plan'
    || plan.metadataOnly !== true
  ) {
    throw new Error('Expected a metadataOnly local-lawful-evidence-plan result');
  }
  const dispositions = plan.counts?.dispositions;
  const scanned = plan.counts?.scanned;
  const dispositionsSum = plan.reconciliation?.dispositionsSum;
  if (
    !dispositions
    || typeof dispositions !== 'object'
    || !Number.isSafeInteger(scanned)
    || scanned < 0
    || !Number.isSafeInteger(dispositionsSum)
    || plan.reconciliation?.equalsScanned !== true
    || dispositionsSum !== scanned
  ) {
    throw new Error('Invalid or unreconciled lawfulEvidencePlan counts');
  }

  const track1Total = sumDispositions(dispositions, TRACK1_DISPOSITIONS);
  const track2Total = sumDispositions(dispositions, TRACK2_DISPOSITIONS);
  const track3Total = sumDispositions(dispositions, TRACK3_DISPOSITIONS);
  const track4Total = sumDispositions(dispositions, TRACK4_DISPOSITIONS);
  const tracksSum = track1Total + track2Total + track3Total + track4Total;
  if (tracksSum !== scanned) {
    throw new Error('Entitlement tracks do not reconcile to scanned count');
  }

  const byHost = {};
  const track1ByHost = { 'www.inesss.qc.ca': 0, 'www.opq.org': 0, other: 0 };
  const items = Array.isArray(plan.items) ? plan.items : [];
  for (const item of items) {
    const hostLabel = sanitizeHostLabel(item?.sourceHost);
    byHost[hostLabel] = (byHost[hostLabel] || 0) + 1;
    if (item?.disposition === 'never-attempted') {
      if (hostLabel === 'www.inesss.qc.ca' || hostLabel === 'www.opq.org') {
        track1ByHost[hostLabel]++;
      } else {
        track1ByHost.other++;
      }
    }
  }

  return {
    scope: 'local-entitlement-triage',
    metadataOnly: true,
    reviewOnly: true,
    acquisitionAuthorized: false,
    publicationEligible: false,
    sourcePolicyVersion: typeof plan.policyVersion === 'string' ? plan.policyVersion : null,
    now: plan.now ?? null,
    scanned,
    dispositionsSum,
    tracksSum,
    equalsScanned: tracksSum === scanned,
    itemsComplete: plan.truncated !== true && items.length === scanned,
    tracks: {
      track1DocumentNoticeCheck: {
        total: track1Total,
        byHost: track1ByHost,
        description: 'Receipt-verified positive INESSS/OPQ proposals whose document-contained grants were never checked because loop idempotence skipped resolve-source-reuse.',
      },
      track2WrittenAuthorizationRequired: {
        total: track2Total,
        description: 'Sources on unsupported hosts (Québec Crown / LégisQuébec / Publications du Québec / MSSS) requiring prior written authorization.',
      },
      track3IntegrityOrAccountingRepair: {
        total: track3Total,
        breakdown: {
          blockedIntegrity: dispositions['blocked-integrity'] || 0,
          blockedAccounting: dispositions['blocked-accounting'] || 0,
          rightsRecordedUnverified: dispositions['rights-recorded-unverified'] || 0,
        },
        description: 'Items requiring accounting, integrity, or local rights-record verification fixes.',
      },
      track4ProposalOrHoldReview: {
        total: track4Total,
        breakdown: {
          attentionProposal: dispositions['attention-proposal'] || 0,
          blockedPrivacy: dispositions['blocked-privacy'] || 0,
          blockedQuarantine: dispositions['blocked-quarantine'] || 0,
          retryDue: dispositions['retry-due'] || 0,
          retryDeferred: dispositions['retry-deferred'] || 0,
          unknownAttention: dispositions['unknown-attention'] || 0,
        },
        description: 'Empty/attention proposals, privacy/quarantine holds, or bounded retry states.',
      },
    },
    byHost,
    policies: SOURCE_ENTITLEMENT_POLICIES,
  };
}

/**
 * Create a strictly fail-closed v1 rights-manifest skeleton outside inbox/.
 * Never sets acquisitionPermitted/reusePermitted true or invents reviewerProvenance.
 */
export function createFailClosedManifestTemplate({
  publicSourceId = 'official-000000000000000000000000',
  sourceUrl = 'https://www.inesss.qc.ca/example.pdf',
  originalSha256 = '0'.repeat(64),
  policy = 'INESSS-noncommercial-attribution',
  licensingUrl = 'https://www.inesss.qc.ca/droits-dauteur.html',
  conditionsUrl = 'https://www.inesss.qc.ca/droits-dauteur.html',
  attribution = 'Institut national d’excellence en santé et en services sociaux (INESSS).',
} = {}) {
  return {
    version: RIGHTS_MANIFEST_VERSION,
    publicSourceId,
    originalSha256,
    sourceUrl,
    grantEvidenceLocator: 'PENDING_HUMAN_INSPECTION',
    grantEvidenceHash: '0'.repeat(64),
    licensingUrl,
    conditionsUrl,
    permittedAcquisitionScope: 'public-evidence-inspection',
    permittedReuseScope: 'public-evidence-excerpts-and-derived-claims',
    policy,
    attribution,
    noncommercialScope: policy === 'INESSS-noncommercial-attribution',
    reviewedAt: null,
    expiresAt: null,
    recheckAt: null,
    unresolvedRestrictions: ['human-legal-review-required'],
    acquisitionPermitted: false,
    reusePermitted: false,
  };
}

async function runCli(args) {
  if (args.length > 1 || (args.length === 1 && args[0] !== '--manifest-template')) {
    throw new Error('Usage: entitlement-report.mjs [--manifest-template]');
  }
  if (args[0] === '--manifest-template') {
    return createFailClosedManifestTemplate();
  }
  const inbox = process.env.AIPHARM_INBOX || path.join(ROOT, 'inbox');
  const plan = await lawfulEvidencePlan({ inbox });
  return buildEntitlementReport(plan);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli(process.argv.slice(2))
    .then((out) => console.log(JSON.stringify(out, null, 2)))
    .catch((err) => {
      console.error(err.message || 'Entitlement report failed');
      process.exitCode = 1;
    });
}
