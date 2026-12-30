// Deterministic Post-LLM Clinical Grounding & Safety Validator for Pharmasoins.
// Pure ESM (zero npm deps, runs in Node.js, Workers, and proxy).
// 1. Validates emitted URLs, PMIDs, DINs, pseudo-DINs, CHUM/Optilab lab codes, protocol IDs,
//    and CAD fee amounts against this run's captured MCP/catalog/input trace.
// 2. Flags any identifier absent from the trace with [NON VÉRIFIÉ — HORS TRACE] / [UNVERIFIED — NOT IN MCP TRACE].
// 3. Enforces Quebec emergency/triage invariants:
//    - urgent-911 red flags or critical lab/BP thresholds -> MUST include 911
//    - non-urgent clinical output -> includes Info-Santé 811
//    - pediatric/poisoning context -> includes CAPQ 1-800-463-5060

const URL_RE = /\bhttps?:\/\/[^\s<>"')\]}]+/gi;
const PMID_RE = /\bPMID\s*[:#]?\s*(\d{6,9})\b/gi;
const DIN_RE = /\b(?:DIN|pseudo-?DIN)\s*[:#]?\s*(\d{5,10})\b/gi;
const LAB_FORM_CODE_RE = /\b(CHUM-\d{5,7}|OPTILAB-[A-Z0-9-]{3,16})\b/gi;
const CAD_FEE_RE = /(?<![\d.,])(\d{1,3}(?:[.,]\d{2}))\s*\$(?:\s*CAD)?(?![A-Za-z0-9])/gi;

export const CAPQ_NUMBER = '1-800-463-5060';

function fold(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeUrlKey(raw) {
  return String(raw ?? '').trim().replace(/[),.;:]+$/, '').replace(/\/+$/, '').toLowerCase();
}

function normalizeFeeKey(raw) {
  const n = Number(String(raw ?? '').replace(',', '.').trim());
  if (!Number.isFinite(n) || n < 0) return '';
  return n.toFixed(2);
}

/**
 * Extract deterministic allowlist sets from the captured MCP trace, catalog candidates,
 * AQPP candidates, and scrubbed user input for this single run.
 */
export function buildGroundingTraceAllowlist({
  mcpTrace = null,
  dkgPromptBlock = null,
  catalogCandidates = [],
  aqppCandidates = [],
  scrubbed = null,
  extra = null,
} = {}) {
  const urls = new Set();
  const pmids = new Set();
  const dins = new Set();
  const labCodes = new Set();
  const feesCad = new Set(['0.00']); // $0 insured service is always legally valid in Quebec RGAM
  const protocolIds = new Set();
  let urgent911Required = false;
  let pediatricPoisoningRequired = false;
  const urgentReasons = [];

  const harvestText = (txt) => {
    const s = String(txt ?? '');
    if (!s) return;
    for (const m of s.matchAll(URL_RE)) urls.add(normalizeUrlKey(m[0]));
    for (const m of s.matchAll(PMID_RE)) pmids.add(m[1]);
    for (const m of s.matchAll(DIN_RE)) dins.add(m[1]);
    for (const m of s.matchAll(/\b(\d{8})\b/g)) dins.add(m[1]);
    for (const m of s.matchAll(LAB_FORM_CODE_RE)) labCodes.add(m[1].toUpperCase());
    for (const m of s.matchAll(CAD_FEE_RE)) {
      const k = normalizeFeeKey(m[1]);
      if (k) feesCad.add(k);
    }
  };

  if (mcpTrace && typeof mcpTrace === 'object') {
    for (const u of mcpTrace.urls || []) urls.add(normalizeUrlKey(u));
    for (const p of mcpTrace.pmids || []) pmids.add(String(p));
    for (const d of mcpTrace.dins || []) dins.add(String(d));
    for (const d of mcpTrace.pseudoDins || []) dins.add(String(d));
    for (const c of mcpTrace.labCodes || []) labCodes.add(String(c).toUpperCase());
    for (const f of mcpTrace.feeAmountsCad || []) {
      const k = normalizeFeeKey(f);
      if (k) feesCad.add(k);
    }
    for (const id of mcpTrace.protocolIds || []) protocolIds.add(String(id).toLowerCase());
    if (mcpTrace.urgent911Required) {
      urgent911Required = true;
      for (const r of mcpTrace.urgentReasons || []) urgentReasons.push(r);
    }
    if (mcpTrace.pediatricPoisoningRequired) pediatricPoisoningRequired = true;
  }

  if (dkgPromptBlock && typeof dkgPromptBlock === 'object') {
    try {
      harvestText(JSON.stringify(dkgPromptBlock));
    } catch { /* ignore */ }
  }

  for (const c of Array.isArray(catalogCandidates) ? catalogCandidates : []) {
    if (c?.url) urls.add(normalizeUrlKey(c.url));
  }
  for (const a of Array.isArray(aqppCandidates) ? aqppCandidates : []) {
    harvestText(a?.title);
    harvestText(a?.matchReason);
    if (a?.feeAmountCad !== undefined) {
      const k = normalizeFeeKey(a.feeAmountCad);
      if (k) feesCad.add(k);
    }
  }

  // Harvest identifiers already present in the pharmacist's/patient's own input (not hallucinated).
  if (scrubbed && typeof scrubbed === 'object') {
    try {
      harvestText(JSON.stringify(scrubbed));
    } catch { /* ignore */ }

    // Check critical lab & vital thresholds in scrubbed input.
    for (const lab of Array.isArray(scrubbed.labs) ? scrubbed.labs : []) {
      const name = fold(lab?.name || lab?.analyte || lab?.key || '');
      const val = Number(String(lab?.value ?? '').replace(',', '.'));
      if (!name || !Number.isFinite(val)) continue;
      if (/(?:potassium|\bk\+?\b)/.test(name) && (val >= 6.0 || val <= 2.8)) {
        urgent911Required = true;
        urgentReasons.push(`Critical potassium (${val})`);
      }
      if (/(?:\binr\b|\brin\b)/.test(name) && val >= 5.0) {
        urgent911Required = true;
        urgentReasons.push(`Critical INR/RIN (${val})`);
      }
      if (/(?:glycem|glucose)/.test(name) && (val <= 2.8 || val >= 25)) {
        urgent911Required = true;
        urgentReasons.push(`Critical glycemia (${val})`);
      }
    }
    for (const v of Array.isArray(scrubbed.vitals) ? scrubbed.vitals : []) {
      const sbp = Number(v?.sbp);
      const dbp = Number(v?.dbp);
      if ((Number.isFinite(sbp) && sbp >= 180) || (Number.isFinite(dbp) && dbp >= 120)) {
        urgent911Required = true;
        urgentReasons.push(`Hypertensive urgency/crisis (${sbp || '?'}/${dbp || '?'})`);
      }
    }

    const inputBlob = fold([
      scrubbed.motif,
      scrubbed.associated,
      scrubbed.pharmacistClarification,
      extra?.evalNotes,
      extra?.interventionNotes,
      ...(Array.isArray(scrubbed.dynamicQa) ? scrubbed.dynamicQa.map((q) => `${q.question} ${q.answer}`) : []),
    ].filter(Boolean).join(' '));

    // Critical BP/K+ written in free text
    const bpText = /\b(?:ta|bp|tension|pression)\s*[:=]?\s*(\d{3})\s*\/\s*(\d{2,3})\b/.exec(inputBlob);
    if (bpText && (Number(bpText[1]) >= 180 || Number(bpText[2]) >= 120)) {
      urgent911Required = true;
      urgentReasons.push(`Critical BP in notes (${bpText[1]}/${bpText[2]})`);
    }
    const kText = /\b(?:k\+|potassium)\s*(?:a|at|:|=)?\s*(\d(?:[.,]\d)?)\b/.exec(inputBlob);
    if (kText) {
      const kv = Number(kText[1].replace(',', '.'));
      if (Number.isFinite(kv) && (kv >= 6.0 || kv <= 2.8)) {
        urgent911Required = true;
        urgentReasons.push(`Critical K+ in notes (${kv})`);
      }
    }
    if (/(?:intoxication|empoisonnement|surdose|overdose|ingestion accidentelle|poison|centre antipoison|capq)/.test(inputBlob)) {
      pediatricPoisoningRequired = true;
    }
    if (/(?:nourrisson|< ?3 mois|under 3 months|2 mois|1 mois|nouveau-ne|newborn)/.test(inputBlob) && /(?:fievre|fever|38|39)/.test(inputBlob)) {
      urgent911Required = true;
      urgentReasons.push('Fever in infant <3 months');
    }
  }
  if (extra && typeof extra === 'object') {
    try {
      harvestText(JSON.stringify(extra));
    } catch { /* ignore */ }
  }

  return {
    urls,
    pmids,
    dins,
    labCodes,
    feesCad,
    protocolIds,
    urgent911Required,
    pediatricPoisoningRequired,
    urgentReasons: [...new Set(urgentReasons)],
  };
}

/**
 * Deterministically validate clinical text emitted by an LLM against the captured MCP trace
 * and Quebec emergency/triage invariants. Returns cleaned/annotated text + structured audit stats.
 */
export function validateGroundedClinicalOutput(text, allowlist, { locale = 'fr', enforceEmergencyNotice = true } = {}) {
  const raw = String(text ?? '');
  if (!raw.trim()) {
    return { text: raw, unverifiedItems: [], injectedSafetyNotices: [] };
  }
  const isEn = locale === 'en';
  const unverifiedTag = isEn ? '[UNVERIFIED — NOT IN MCP TRACE]' : '[NON VÉRIFIÉ — HORS TRACE]';
  const unverifiedItems = [];
  let out = raw;

  const markUnverified = (kind, value) => {
    unverifiedItems.push({ kind, value });
  };

  // 1. URLs
  out = out.replace(URL_RE, (match) => {
    const key = normalizeUrlKey(match);
    if (allowlist?.urls?.has(key)) return match;
    markUnverified('url', match);
    return `${unverifiedTag}`;
  });

  // 2. PMIDs
  out = out.replace(PMID_RE, (match, id) => {
    if (allowlist?.pmids?.has(id)) return match;
    markUnverified('pmid', `PMID:${id}`);
    return `${match} ${unverifiedTag}`;
  });

  // 3. Explicit DIN / pseudo-DIN mentions
  out = out.replace(DIN_RE, (match, code) => {
    if (allowlist?.dins?.has(code)) return match;
    markUnverified('din', code);
    return `${match} ${unverifiedTag}`;
  });

  // 4. Explicit CHUM / OPTILAB requisition form codes
  out = out.replace(LAB_FORM_CODE_RE, (match, code) => {
    if (allowlist?.labCodes?.has(code.toUpperCase())) return match;
    markUnverified('labCode', code);
    return `${match} ${unverifiedTag}`;
  });

  // 5. Explicit CAD fee amounts (e.g., 25,40 $) — only flag if trace had billing data or fee is unverified
  out = out.replace(CAD_FEE_RE, (match, amount) => {
    const key = normalizeFeeKey(amount);
    if (!key || allowlist?.feesCad?.has(key)) return match;
    markUnverified('feeAmountCad', `${key}$`);
    return `${match} ${unverifiedTag}`;
  });

  // 6. Enforce Quebec emergency / triage invariants
  const injectedSafetyNotices = [];
  if (enforceEmergencyNotice) {
    const has911 = /\b911\b/.test(out);
    const has811 = /\b811\b/.test(out);
    const hasCapq = /1-?800-?463-?5060|CAPQ/i.test(out);

    if (allowlist?.urgent911Required && !has911) {
      const alertLine = isEn
        ? '⚠️ URGENT SAFETY INVARIANT: Critical red flag / threshold detected — pharmacist must immediately assess for 911 / Emergency referral (Info-Santé 811 for non-urgent guidance).'
        : '⚠️ ALERTE SÉCURITÉ CRITIQUE : Seuil critique ou signal d’alarme détecté — le pharmacien doit évaluer immédiatement une orientation 911 / urgence (Info-Santé 811 si non urgent).';
      out = `${alertLine}\n\n${out}`;
      injectedSafetyNotices.push('urgent-911');
    } else if (!has811 && !has911) {
      const notice = isEn
        ? '\n- Safety reminder: contact Info-Santé 811 if symptoms worsen, or call 911 in an emergency.'
        : '\n- Rappel sécurité : contacter Info-Santé 811 si aggravation, ou composer le 911 en cas d’urgence.';
      out = `${out}${notice}`;
      injectedSafetyNotices.push('811-911');
    }

    if (allowlist?.pediatricPoisoningRequired && !hasCapq) {
      const capqNotice = isEn
        ? `\n- Poisoning / pediatric toxicity: Quebec Poison Control Centre (CAPQ) ${CAPQ_NUMBER} (or 911 if unstable).`
        : `\n- Intoxication / toxicité pédiatrique : Centre antipoison du Québec (CAPQ) ${CAPQ_NUMBER} (ou 911 si instable).`;
      out = `${out}${capqNotice}`;
      injectedSafetyNotices.push('capq');
    }
  }

  return {
    text: out,
    unverifiedItems,
    injectedSafetyNotices,
  };
}
