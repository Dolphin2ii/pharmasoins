// Fictional Québec branch evidence for the private phone-verification slice.
// These rows are invented fixtures. They are not copies of a directory, a chain page,
// or a patient record, and this module does not call a provider.
import { normalizePhone } from '../../clinical/shared/phone.mjs';

export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_CODE_ATTEMPTS = 3;
const STALE_MS = 365 * 24 * 60 * 60 * 1000;
const PERMISSION = 'synthetic-unresolved';

const FIXTURES = [
  {
    branchId: 'fx-qc-founder', chainId: '', address: 'Montréal, QC', province: 'QC',
    phone: '5141111111', line: 'location', sourceLocator: 'synthetic:fixture/fx-qc-founder',
    retrievedAt: '2026-11-29',
  },
  {
    branchId: 'fx-qc-nord',
    chainId: 'fx-chaine-a',
    address: '100 Rue Fictive, Montréal, QC H2X 1A1',
    province: 'QC',
    phone: '5145550100',
    line: 'location',
    sourceLocator: 'synthetic:fixture/fx-qc-nord',
    retrievedAt: '2026-11-28',
  },
  {
    branchId: 'fx-qc-sud',
    chainId: 'fx-chaine-a',
    address: '200 Rue Fictive, Montréal, QC H2X 1A2',
    province: 'QC',
    phone: '5145550102',
    line: 'location',
    sourceLocator: 'synthetic:fixture/fx-qc-sud',
    retrievedAt: '2026-11-28',
  },
  {
    branchId: 'fx-qc-voix',
    chainId: '',
    address: '350 Rue Fictive, Montréal, QC H2X 1A3',
    province: 'QC',
    phone: '5145550103',
    line: 'voice-only',
    sourceLocator: 'synthetic:fixture/fx-qc-voix',
    retrievedAt: '2026-11-28',
  },
  {
    branchId: 'fx-qc-sms',
    chainId: '',
    address: '375 Rue Fictive, Montréal, QC H2X 1A4',
    province: 'QC',
    phone: '5145550109',
    line: 'sms',
    sourceLocator: 'synthetic:fixture/fx-qc-sms',
    retrievedAt: '2026-11-28',
  },
  {
    branchId: 'fx-qc-perime',
    chainId: '',
    address: '300 Rue Fictive, Québec, QC G1A 1A1',
    province: 'QC',
    phone: '5145550104',
    line: 'location',
    sourceLocator: 'synthetic:fixture/fx-qc-perime',
    retrievedAt: '2020-01-01',
  },
  {
    branchId: 'fx-qc-fax',
    chainId: '',
    address: '400 Rue Fictive, Laval, QC H7A 1A1',
    province: 'QC',
    phone: '5145550105',
    line: 'fax',
    sourceLocator: 'synthetic:fixture/fx-qc-fax',
    retrievedAt: '2026-11-28',
  },
  {
    branchId: 'fx-qc-partage',
    chainId: 'fx-chaine-b',
    address: '500 Rue Fictive, Longueuil, QC J4K 1A1',
    province: 'QC',
    phone: '5145550106',
    line: 'shared',
    sourceLocator: 'synthetic:fixture/fx-qc-partage',
    retrievedAt: '2026-11-28',
  },
  {
    branchId: 'fx-on-hors',
    chainId: '',
    address: '600 Fictive Street, Ottawa, ON K1A 0A6',
    province: 'ON',
    phone: '6135550107',
    line: 'location',
    sourceLocator: 'synthetic:fixture/fx-on-hors',
    retrievedAt: '2026-11-28',
  },
  {
    branchId: 'fx-qc-litige-a',
    chainId: '',
    address: '701 Rue Fictive, Montréal, QC H2X 1A7',
    province: 'QC',
    phone: '5145550108',
    line: 'location',
    sourceLocator: 'synthetic:fixture/fx-qc-litige',
    retrievedAt: '2026-11-28',
  },
  {
    branchId: 'fx-qc-litige-b',
    chainId: '',
    address: '702 Rue Fictive, Montréal, QC H2X 1A8',
    province: 'QC',
    phone: '5145550108',
    line: 'location',
    sourceLocator: 'synthetic:fixture/fx-qc-litige',
    retrievedAt: '2026-11-28',
  },
];

export const PHONE_FIXTURES = FIXTURES.map((row) => ({ ...row }));

function normAddress(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function fresh(row, now) {
  const retrieved = Date.parse(`${row.retrievedAt}T00:00:00Z`);
  return Number.isFinite(retrieved) && now - retrieved <= STALE_MS;
}

function recordFrom(row, phone, reason, outcome, claim) {
  return {
    branchId: row?.branchId || '',
    address: row?.address || '',
    phone: phone || '',
    line: row?.line || '',
    sourceLocator: row?.sourceLocator || '',
    retrievedAt: row?.retrievedAt || '',
    permission: row ? PERMISSION : 'none',
    outcome,
    reason,
    claimedBranchId: claim.branchId,
    claimedAddress: claim.address,
  };
}

function claimOf(input) {
  const body = input && typeof input === 'object' ? input : {};
  return {
    branchId: typeof body.branchId === 'string' ? body.branchId.trim().toLowerCase() : '',
    address: typeof body.address === 'string' ? body.address.trim() : '',
  };
}

export function matchPharmacyPhone(input, { now = Date.now(), records = PHONE_FIXTURES } = {}) {
  const claim = claimOf(input);
  const phone = normalizePhone(input?.phone);
  if (!phone) return recordFrom(null, '', 'invalid-phone', 'manual-review', claim);
  if (!claim.branchId || !claim.address) {
    return recordFrom(null, phone, 'location-missing', 'manual-review', claim);
  }
  const rows = records.filter((row) => row.phone === phone);
  if (rows.length === 0) return recordFrom(null, phone, 'unknown', 'manual-review', claim);
  if (rows.length > 1) return recordFrom(null, phone, 'disputed', 'manual-review', claim);
  const row = rows[0];
  if (row.line === 'fax') return recordFrom(row, phone, 'fax', 'manual-review', claim);
  if (row.line === 'shared') return recordFrom(row, phone, 'shared', 'manual-review', claim);
  if (row.province !== 'QC') return recordFrom(row, phone, 'out-of-province', 'manual-review', claim);
  if (!fresh(row, now)) return recordFrom(row, phone, 'stale', 'manual-review', claim);
  if (row.branchId !== claim.branchId) {
    const claimed = records.find((item) => item.branchId === claim.branchId);
    const sameChain = claimed && claimed.chainId && claimed.chainId === row.chainId;
    return recordFrom(row, phone, sameChain ? 'wrong-branch' : 'mismatched', 'manual-review', claim);
  }
  if (normAddress(row.address) !== normAddress(claim.address)) {
    return recordFrom(row, phone, 'mismatched', 'manual-review', claim);
  }
  return recordFrom(row, phone, row.line === 'voice-only' ? 'voice-only' : 'exact', 'match', claim);
}
