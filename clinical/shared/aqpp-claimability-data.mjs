// Structured Quebec Pharmacy Remuneration Rules Reference (AQPP–MSSS / RAMQ / PL 67 & PL 31).
// Pure ESM, ZERO imports, ZERO PII. Documentation support only; pharmacist verification required.

export const AQPP_DISCLAIMER =
  'Aide documentaire AQPP/RAMQ : vérification et soumission manuelle par le pharmacien requises.';

function freezeRule(entry) {
  return Object.freeze({
    ...entry,
    keywords: Object.freeze([...(entry.keywords ?? [])]),
    topics: Object.freeze([...(entry.topics ?? [])]),
    conditionsToVerify: Object.freeze([...(entry.conditionsToVerify ?? [])]),
    exclusions: Object.freeze([...(entry.exclusions ?? [])]),
  });
}

export const AQPP_CLAIMABILITY_RULES = Object.freeze([
  freezeRule({
    rule: 'Règle 10',
    code: '10',
    title: 'Opinion pharmaceutique sur l’amorce ou l’optimisation thérapeutique',
    category: 'opinion',
    defaultStatus: 'verify-criteria',
    topics: ['general', 'pain', 'respiratory', 'gi'],
    keywords: [
      'opinion', 'amorce', 'interaction', 'duplication', 'contre-indication', 'allergie',
      'ordonnance', 'optimisation', 'medecin', 'prescripteur', 'refus',
    ],
    conditionsToVerify: [
      'Médicament assuré RGAM visé par l’opinion pharmaceutique',
      'Problématique thérapeutique documentée et transmise au prescripteur',
      'Vérifier non-cumulation avec une prescription autonome selon la Règle 38',
    ],
    exclusions: [
      'Non cumulable dans une même séquence avec la prescription d’un ajustement (Règle 38)',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 10',
  }),
  freezeRule({
    rule: 'Règle 30',
    code: '30',
    title: 'Condition mineure (Problème de santé courant — PL 31 / PL 67)',
    category: 'minor-ailment',
    defaultStatus: 'potentially-claimable',
    topics: ['pharyngitis', 'uti', 'eye', 'skin', 'gi', 'respiratory'],
    keywords: [
      'condition mineure', 'probleme courant', 'pharyngite', 'streptocoque', 'strep', 'mal de gorge', 'gorge',
      'angine', 'radt', 'urinaire', 'cystite', 'dysurie', 'impetigo', 'conjonctivite', 'oeil',
      'candidose', 'muguet', 'eczema', 'dermatite', 'reflux', 'dyspepsie', 'oxyurose',
      'herpes', 'feu sauvage', 'rhinite', 'otite', 'sinusite', 'eruption', 'peau', 'fievre',
    ],
    conditionsToVerify: [
      'Diagnostic médical antérieur si requis par le règlement (ex. herpès, dysménorrhée, goutte)',
      'Critères cliniques et absence de signaux d’alarme documentés au dossier',
      'Prescription d’un médicament couvert RGAM requise (un simple conseil MVL non couvert est exclu)',
    ],
    exclusions: [
      'Liste 6.2.4.1 : affections ou traitements purement esthétiques (alopécie esthétique, acné légère esthétique), dysfonction érectile',
      'Conseil MVL sans ordonnance émise en vertu du règlement sur une condition mineure admissible',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 30 & Annexe 6.2.4.1',
  }),
  freezeRule({
    rule: 'Règle 31',
    code: '31',
    title: 'Amorce d’une thérapie à titre préventif',
    category: 'prevention',
    defaultStatus: 'verify-criteria',
    topics: ['voyage', 'cou'],
    keywords: [
      'preventif', 'prophylaxie', 'voyage', 'diarrhee du voyageur', 'paludisme', 'malaria',
      'cessation tabagique', 'tabac', 'fumeur', 'prep', 'doxycycline', 'altitude', 'vitamines',
      'cou', 'contraception', 'contraception orale', 'ulipristal', 'levonorgestrel', 'plan b', 'ella',
    ],
    conditionsToVerify: [
      'Situation admissible à titre préventif (ex. diarrhée du voyageur, cessation tabagique max 1x/an, prophylaxie VIH/ITS)',
      'Patient assuré RGAM admissible au programme de médication préventive',
    ],
    exclusions: [
      'Vaccination explicitement EXCLUE de la Règle 31 (facturer selon la Règle 42)',
      'Mal des transports non réclamable sous la Règle 31',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 31',
  }),
  freezeRule({
    rule: 'Règle 32',
    code: '32',
    title: 'Prise en charge de maladies chroniques ciblées (PEC)',
    category: 'chronic-care',
    defaultStatus: 'potentially-claimable',
    topics: [
      'general', 'respiratory', 'pain',
      'hypertension', 'diabetes', 'dyslipidemia', 'hypothyroidism', 'asthma', 'migraine',
    ],
    keywords: [
      'pec', 'prise en charge', 'chronique', 'hta', 'hypertension', 'tension', 'diabete',
      'glycemie', 'hba1c', 'dyslipidemie', 'cholesterol', 'hypothyroidie', 'tsh', 'asthme',
      'mpoc', 'anxiete', 'depression', 'insuffisance cardiaque', 'migraine', 'douleur chronique',
    ],
    conditionsToVerify: [
      'Démarche proactive et planifiée de prise en charge (cibles thérapeutiques et échéancier documentés)',
      'Condition visée parmi les maladies chroniques ciblées (HTA, diabète, dyslipidémie, asthme/MPOC, etc.)',
      'Distincte d’une simple surveillance usuelle au renouvellement',
    ],
    exclusions: [
      'Surveillance ponctuelle ordinaire lors d’un renouvellement courant sans plan de prise en charge structuré',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 32',
  }),
  freezeRule({
    rule: 'Règle 33',
    code: '33',
    title: 'Soutien à la déprescription et cessation sécuritaire',
    category: 'deprescribing',
    defaultStatus: 'verify-criteria',
    topics: ['general', 'gi', 'pain'],
    keywords: [
      'deprescription', 'deprescrire', 'cessation', 'sevrage', 'ipp', 'benzodiazepine',
      'polypharmacie', 'chute', 'reduire dose',
    ],
    conditionsToVerify: [
      'Plan structuré de diminution progressive ou d’arrêt convenu avec le patient et communiqué au prescripteur',
      'Suivi de tolérance et rebond documenté',
    ],
    exclusions: [
      'Simple non-renouvellement passif à la demande du patient sans encadrement clinique',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 33',
  }),
  freezeRule({
    rule: 'Règle 35',
    code: '35',
    title: 'Prolongation d’ordonnance par le pharmacien',
    category: 'renewal',
    defaultStatus: 'potentially-claimable',
    topics: ['general'],
    keywords: [
      'prolongation', 'prolonger', 'renouvellement', 'depannage', 'ordonnance expiree',
      'rupture ordonnance', 'continuité',
    ],
    conditionsToVerify: [
      'Respect des limites réglementaires (jusqu’à 3 prolongations / max 12 mois selon admissibilité)',
      'Enregistrer la durée réelle prolongée et l’évaluation de stabilité clinique au dossier',
    ],
    exclusions: [
      'Substances contrôlées / stupéfiants hors cadre dérogatoire fédéral autorisé',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 35',
  }),
  freezeRule({
    rule: 'Règle 36',
    code: '36',
    title: 'Administration d’un médicament (SC / IM / démonstration)',
    category: 'administration',
    defaultStatus: 'verify-criteria',
    topics: ['general'],
    keywords: [
      'administration', 'injection', 'sous-cutanee', 'intramusculaire', 'sc', 'im', 'b12',
      'denosumab', 'prolia', 'methotrexate', 'biologique',
    ],
    conditionsToVerify: [
      'Acte d’administration requis pour démontrer la technique ou assurer la thérapie appropriée',
      'Voie sous-cutanée, intramusculaire ou autre voie admissible documentée',
    ],
    exclusions: [
      'Insuline et stylos auto-injecteurs courants exclus de la Règle 36',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 36',
  }),
  freezeRule({
    rule: 'Règle 37',
    code: '37',
    title: 'Substitution thérapeutique',
    category: 'substitution',
    defaultStatus: 'verify-criteria',
    topics: ['general'],
    keywords: [
      'substitution', 'substituer', 'rupture', 'penurie', 'boite manquante', 'backorder',
      'equivalence', 'remplacer medicament',
    ],
    conditionsToVerify: [
      'Rupture d’approvisionnement confirmée ou besoin clinique justifié',
      'Communication au prescripteur et explication au patient consignées',
    ],
    exclusions: [
      'Changement de marque générique à générique dans une même dénomination commune',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 37',
  }),
  freezeRule({
    rule: 'Règle 38',
    code: '38',
    title: 'Ajustement, modification de thérapie ou prescription chronique',
    category: 'adjustment',
    defaultStatus: 'potentially-claimable',
    topics: [
      'general', 'respiratory', 'pain',
      'hypertension', 'diabetes', 'dyslipidemia', 'hypothyroidism', 'asthma', 'migraine',
    ],
    keywords: [
      'ajustement', 'ajuster', 'modifier', 'posologie', 'dose', 'titration', 'hta',
      'diabete', 'dyslipidemie', 'antibiotherapie', 'creatinine', 'dfge', 'chronique',
      'prescription autonome', 'cible',
    ],
    conditionsToVerify: [
      'Atteinte d’une cible thérapeutique, sécurité rénale/hépatique ou cessation cliniquement justifiée',
      'Paramètres cliniques (TA, HbA1c, DFGe, tolérance) et avis au prescripteur documentés',
    ],
    exclusions: [
      'Non cumulable avec l’honoraire d’opinion pharmaceutique (Règle 10) pour le même geste',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 38',
  }),
  freezeRule({
    rule: 'Règle 40',
    code: '40',
    title: 'Prise en charge après hospitalisation (bilan comparatif / transition)',
    category: 'post-hospital',
    defaultStatus: 'verify-criteria',
    topics: ['general'],
    keywords: [
      'hospitalisation', 'conge hopital', 'sortie hopital', 'bilan comparatif', 'bcm', 'transition',
    ],
    conditionsToVerify: [
      'Patient récemment libéré d’un établissement hospitalier avec changements médicamenteux',
      'Revue complète des divergences et suivi post-congé documentés',
    ],
    exclusions: [],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 40',
  }),
  freezeRule({
    rule: 'Règle 41',
    code: '41',
    title: 'Demande de consultation pharmacologique',
    category: 'consultation',
    defaultStatus: 'verify-criteria',
    topics: ['general'],
    keywords: [
      'consultation pharmacologique', 'demande de consultation', 'recommandation specifique',
      'mvl', 'conseil', 'question medicament',
    ],
    conditionsToVerify: [
      'Demande explicite et recommandation thérapeutique spécifique consignée au dossier patient',
      'Respect des critères RGAM applicables si réclamée',
    ],
    exclusions: [
      'Information générale ou vérification administrative courante sans jugement clinique spécifique',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 41',
  }),
  freezeRule({
    rule: 'Règle 42',
    code: '42',
    title: 'Vaccination (évaluation pré-vaccinale et administration PIQ)',
    category: 'vaccination',
    defaultStatus: 'potentially-claimable',
    topics: ['vaccination'],
    keywords: [
      'vaccin', 'vaccination', 'immunisation', 'antigrippal', 'influenza', 'covid', 'zona',
      'shingrix', 'pneumocoque', 'rsv', 'vrs', 'tetanos', 'piq', 'registre vaccinal',
    ],
    conditionsToVerify: [
      'Admissibilité selon le Programme d’immunisation du Québec (PIQ) ou programme gratuit MSSS',
      'Saisie conforme au registre vaccinal du Québec et consentement documenté',
    ],
    exclusions: [
      'Règle spécifique à la vaccination (distincte de l’amorce thérapeutique préventive générale)',
      'Vaccins voyage non couverts facturés hors RGAM (selon tarification pharmacie)',
    ],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 42 (Vaccination PIQ)',
  }),
  freezeRule({
    rule: 'Règle 44',
    code: '44',
    title: 'Prise en charge en oncologie orale',
    category: 'oncology',
    defaultStatus: 'verify-criteria',
    topics: ['general'],
    keywords: [
      'oncologie', 'cancer', 'chimiotherapie orale', 'antineoplasique', 'capecitabine',
      'imatinib', 'tamoxifene', 'letrozole', 'inhibiteur kinase',
    ],
    conditionsToVerify: [
      'Thérapie anticancéreuse orale active nécessitant suivi étroit de toxicité et d’adhésion',
      'Coordination documentée avec l’équipe d’oncologie',
    ],
    exclusions: [],
    sourceRef: 'AQPP–MSSS · Guide d’application Règle 44',
  }),
]);

function fold(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function collectSafeText(scrubbed) {
  if (!scrubbed || typeof scrubbed !== 'object') return '';
  const parts = [
    scrubbed.motif,
    scrubbed.category,
    scrubbed.intent,
    scrubbed.pharmacistClarification,
    scrubbed.tried,
    scrubbed.associated,
    scrubbed.location,
  ];
  if (Array.isArray(scrubbed.dynamicQa)) {
    for (const qa of scrubbed.dynamicQa) {
      if (qa?.question) parts.push(qa.question);
      if (qa?.answer) parts.push(qa.answer);
    }
  }
  if (Array.isArray(scrubbed.conditions)) parts.push(...scrubbed.conditions);
  if (typeof scrubbed.conditions === 'string') parts.push(scrubbed.conditions);
  if (Array.isArray(scrubbed.meds)) parts.push(...scrubbed.meds);
  if (typeof scrubbed.meds === 'string') parts.push(scrubbed.meds);
  return fold(parts.filter(Boolean).join(' '));
}

function toOutput(ruleEntry, defaultStatusOverride = null, matchReason = '', combinableHint = '') {
  const out = {
    rule: ruleEntry.rule,
    title: ruleEntry.title,
    category: ruleEntry.category,
    defaultStatus: defaultStatusOverride || ruleEntry.defaultStatus,
    conditionsToVerify: [...ruleEntry.conditionsToVerify],
    exclusions: [...ruleEntry.exclusions],
    sourceRef: ruleEntry.sourceRef,
    matchReason: matchReason || `${ruleEntry.rule} — ${ruleEntry.title}`,
  };
  if (combinableHint) out.combinableHint = combinableHint;
  return out;
}

const CHRONIC_TOPICS = new Set([
  'hypertension', 'diabetes', 'dyslipidemia', 'hypothyroidism', 'asthma', 'migraine',
]);
const CHRONIC_BLOB_RE = /(hta|hypertension|diabete|dyslipidemie|hypothyroidie|asthme|migraine|chronique|glycemie|hba1c|tension art|pression art)/;
// Only an explicit physician-only / contraindication trigger should let Règle 10 outrank
// the autonomous adjustment and chronic-care acts (Règles 32 / 38).
const EXPLICIT_PHYSICIAN_RE = /(contre.?indication|interaction majeure|physician.?only|medecin seulement|avis medical obligatoire|refus du pharmacien|necessite une opinion)/;

function buildCombinableHint(codes, chronicCase) {
  if (chronicCase && codes.has('32') && codes.has('38')) {
    return 'Combinable selon critères : Règle 32 (PEC HTA/chronique) + Règle 38 (Ajustement de dose) avant d’envisager une opinion (Règle 10).';
  }
  if (chronicCase && (codes.has('32') || codes.has('38'))) {
    return 'Combinable selon critères : Règle 32 (PEC chronique) ou Règle 38 (Ajustement de dose) avant d’envisager une opinion (Règle 10).';
  }
  if (codes.has('30') && codes.has('31')) {
    return 'Combinable selon critères : Règle 30 (Condition mineure) et Règle 31 (Amorce préventive) si les deux volets sont documentés.';
  }
  if (codes.has('35') && (codes.has('32') || codes.has('38'))) {
    return 'Combinable selon critères : Règle 35 (Prolongation) avec Règle 32/38 si une prise en charge ou un ajustement est documenté.';
  }
  return '';
}

/**
 * Score AQPP/RAMQ claimability rules from strictly de-identified clinical payload + topic.
 * Never echoes patient identifiers and always surfaces Liste 6.2.4.1 / Règle 31 guardrails.
 */
export function matchAqppClaimabilityRules(scrubbed = {}, topic = '') {
  const safeBlob = collectSafeText(scrubbed);
  const safeCategory = fold(scrubbed?.category ?? '');
  const safeIntent = fold(scrubbed?.intent ?? '');
  const safeTopic = fold(topic);

  const isVaccination = safeCategory === 'vaccination' || safeTopic === 'vaccination'
    || /\b(vaccin\w*|immunis\w*|antigrippal\w*|shingrix|piq)\b/.test(safeBlob);
  const isMotionSickness = /mal des transports|cinetose|dimenhydrinate|gravol|scopolamine/.test(safeBlob);
  const isCosmeticExcluded = /alopecie|calvitie|finasteride.*esthet|minoxidil.*esthet|esthetique|cosmetiq|dysfonction erectile|sildenafil|tadalafil/.test(safeBlob);

  if (isMotionSickness) {
    const r31 = AQPP_CLAIMABILITY_RULES.find((r) => r.code === '31');
    const r41 = AQPP_CLAIMABILITY_RULES.find((r) => r.code === '41');
    return [
      toOutput(
        r31,
        'non-claimable',
        'Exclusion Règle 31 : le mal des transports n’est pas réclamable à titre préventif RGAM.',
      ),
      toOutput(r41, 'non-claimable', 'Demande hors couverture préventive Règle 31 (conseil MVL / hors RGAM).'),
    ];
  }

  if (isCosmeticExcluded) {
    const r30 = AQPP_CLAIMABILITY_RULES.find((r) => r.code === '30');
    const r41 = AQPP_CLAIMABILITY_RULES.find((r) => r.code === '41');
    return [
      toOutput(
        r30,
        'non-claimable',
        'Exclusion Liste 6.2.4.1 (Règle 30) : affection esthétique / dysfonction érectile non admissible RGAM.',
      ),
      toOutput(r41, 'verify-criteria', 'Vérifier si autre indication médicale admissible hors Liste 6.2.4.1.'),
    ];
  }

  const minorAilmentCase = ['pharyngitis', 'uti', 'eye', 'skin'].includes(safeTopic)
    || /\b(gorge|pharyng\w*|strep\w*|angine|urinaire|cystite|impetigo|conjonctiv\w*|eczema|dermatit\w*|candidose|reflux|herpes|oxyurose|otite|sinusite)\b/.test(safeBlob);
  const preventiveCase = safeCategory === 'voyage' || safeCategory === 'cou' || safeTopic === 'cou' || safeTopic === 'voyage';
  const renewalCase = safeIntent === 'renewal' || /prolong\w*|renouvel\w*|depannage/.test(safeBlob);
  const chronicCase = CHRONIC_TOPICS.has(safeTopic)
    || safeIntent === 'chronic-followup'
    || CHRONIC_BLOB_RE.test(safeBlob);
  const explicitPhysician = EXPLICIT_PHYSICIAN_RE.test(safeBlob);
  const autonomousCase = minorAilmentCase || preventiveCase || renewalCase || chronicCase;

  const scored = AQPP_CLAIMABILITY_RULES.map((entry) => {
    let score = 0;
    const matchedKeywords = [];

    if (safeTopic && entry.topics.includes(safeTopic)) score += 12;
    if ((safeCategory === 'voyage' || safeCategory === 'cou' || safeTopic === 'cou' || safeTopic === 'voyage') && entry.code === '31') score += 18;
    if (safeIntent === 'renewal' && entry.code === '35') score += 20;
    if (chronicCase && (entry.code === '32' || entry.code === '38')) {
      score += 22;
    }
    if (minorAilmentCase && entry.code === '30') {
      score += 30;
    }
    if (renewalCase && entry.code === '35') {
      score += 28;
    }

    for (const kw of entry.keywords) {
      const k = fold(kw);
      if (!k) continue;
      if (safeBlob.includes(k)) {
        score += k.length >= 7 ? 10 : 6;
        if (matchedKeywords.length < 3) matchedKeywords.push(kw);
      }
    }

    if (isVaccination) {
      if (entry.code === '42') score += 80;
      if (entry.code === '31') score = -100;
    }

    // Autonomous pharmacist acts (PEC, dose/therapy adjustment, minor ailment,
    // preventive start, prolongation) deliberately outrank an opinion request.
    if (chronicCase && !explicitPhysician) {
      if (entry.code === '32') score += 45;
      if (entry.code === '38') score += 40;
    }
    if (autonomousCase && !explicitPhysician && entry.code === '10') {
      score -= 45;
    }

    const matchReason = entry.code === '42' && isVaccination
      ? 'Acte vaccinal identifié : Règle 42 applicable selon le PIQ.'
      : matchedKeywords.length
        ? `Mots-clés cliniques repérés : ${matchedKeywords.join(', ')}.`
        : `${entry.rule} — ${entry.title}`;

    return { entry, score, matchReason };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored.filter((s) => s.score > 0).slice(0, 3);

  if (!top.length) {
    const r41 = AQPP_CLAIMABILITY_RULES.find((r) => r.code === '41');
    const r30 = AQPP_CLAIMABILITY_RULES.find((r) => r.code === '30');
    const r32 = AQPP_CLAIMABILITY_RULES.find((r) => r.code === '32');
    return [
      toOutput(r41, 'verify-criteria', 'Motif général : vérifier critères de consultation pharmacologique (Règle 41).'),
      toOutput(r30, 'verify-criteria', 'Vérifier si problème de santé courant admissible (Règle 30).'),
      toOutput(r32, 'verify-criteria', 'Vérifier si prise en charge d’une maladie chronique ciblée (Règle 32).'),
    ];
  }

  const topCodes = new Set(top.map((item) => item.entry.code));
  const combinableHint = buildCombinableHint(topCodes, chronicCase);
  return top.map((item) => toOutput(item.entry, null, item.matchReason, combinableHint));
}
