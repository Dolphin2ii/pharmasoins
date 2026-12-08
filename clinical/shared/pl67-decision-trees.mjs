// Structured Bill 67 (Loi sur la pharmacie) & RAMQ / Entente MSSS–pharmaciens 2025–2030 Decision Trees.
// Pure ESM, ZERO imports, ZERO PII. Reconstructed as clinical and billing decision support only;
// pharmacist verification against Décret 1340-2026, executed Entente MSSS–pharmaciens, and RAMQ manual is required.

function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
    return Object.freeze(value);
  }
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

/**
 * Exclusions de l'article 6.2.4.1 de la Liste des médicaments (édition du 22 octobre 2026,
 * citée dans le module Centrale PL 67 — Règles 30, 31 et 38 volet prescription).
 */
export const LISTE_6_2_4_1_EXCLUSIONS = deepFreeze([
  {
    id: 'biologiques-reference',
    article: '6.2.4.1 (1°)',
    label: 'Médicaments biologiques de référence',
    keywords: ['biologique de reference'],
  },
  {
    id: 'esthetique-cosmetique',
    article: '6.2.4.1 (2°)',
    label: 'Médicaments prescrits à des fins esthétiques ou cosmétiques',
    keywords: ['esthetique', 'cosmetique', 'cosmetic'],
  },
  {
    id: 'alopecie-calvitie',
    article: '6.2.4.1 (3°)',
    label: 'Médicaments prescrits pour le traitement de l’alopécie ou de la calvitie',
    keywords: ['alopecie', 'calvitie', 'finasteride', 'minoxidil'],
  },
  {
    id: 'dysfonction-erectile',
    article: '6.2.4.1 (4°)',
    label: 'Médicaments prescrits pour le traitement de la dysfonction érectile',
    keywords: ['dysfonction erectile', 'erectile', 'sildenafil', 'tadalafil', 'vardenafil'],
  },
  {
    id: 'perte-de-poids',
    article: '6.2.4.1 (5°)',
    label: 'Médicaments prescrits pour favoriser la perte de poids',
    keywords: ['perte de poids', 'amaigrissement', 'obesite', 'wegovy', 'saxenda', 'orlistat'],
  },
  {
    id: 'cachexie-appetit',
    article: '6.2.4.1 (6°)',
    label: 'Médicaments prescrits pour la cachexie et pour stimuler l’appétit',
    keywords: ['cachexie', 'stimuler l appetit', 'megestrol'],
  },
  {
    id: 'oxygene',
    article: '6.2.4.1 (7°)',
    label: 'Oxygène',
    keywords: ['oxygene', 'oxygenotherapie'],
  },
  {
    id: 'capteurs-glucose',
    article: '6.2.4.1 (8°)',
    label: 'Capteurs et émetteurs d’un système de mesure du glucose en continu (diabète)',
    keywords: ['capteur glucose', 'emetteur glucose', 'mesure du glucose en continu', 'freestyle libre', 'dexcom'],
  },
  {
    id: 'symdeko',
    article: '6.2.4.1 (9°)',
    label: 'Symdeko MC (tezacaftor / ivacaftor)',
    keywords: ['symdeko'],
  },
  {
    id: 'panel-genes-theorique',
    article: '6.2.4.1 (10°)',
    label: 'Médicament dont l’efficacité repose uniquement sur un panel de gènes (efficacité théorique)',
    keywords: ['panel de genes', 'efficacite theorique'],
  },
  {
    id: 'docusate',
    article: '6.2.4.1 (11°)',
    label: 'Docusate de calcium ou docusate de sodium',
    keywords: ['docusate', 'colace', 'surfak'],
  },
]);

/**
 * 17 exceptions nommées à la Règle 30 : l'évaluation peut être facturée même si un traitement
 * d'annexe II, III ou hors annexe est approprié ou choisi.
 */
export const REGLE_30_NAMED_OTC_EXCEPTIONS = deepFreeze([
  { id: 'acne', label: 'Acné', keywords: ['acne', 'acneique'] },
  { id: 'aphtes-buccaux', label: 'Aphtes buccaux', keywords: ['aphte', 'aphtes', 'ulcere buccal'] },
  { id: 'candidose-cutanee', label: 'Candidose cutanée', keywords: ['candidose cutanee', 'mycose cutanee', 'intertrigo'] },
  { id: 'candidose-orale', label: 'Candidose orale', keywords: ['candidose orale', 'muguet', 'candidose buccale'] },
  { id: 'conjonctivite-allergique', label: 'Conjonctivite allergique', keywords: ['conjonctivite allergique', 'allergie oculaire'] },
  { id: 'dermatite-atopique', label: 'Dermatite atopique (eczéma)', keywords: ['dermatite atopique', 'eczema'] },
  { id: 'dermatite-contact-allergique', label: 'Dermatite de contact allergique', keywords: ['dermatite de contact'] },
  { id: 'diarrhee-voyageur-r30', label: 'Diarrhée du voyageur', keywords: ['diarrhee du voyageur', 'turista'] },
  { id: 'dysmenorrhee-primaire', label: 'Dysménorrhée primaire', keywords: ['dysmenorrhee', 'douleur menstruelle', 'crampes menstruelles'] },
  { id: 'dyspepsie-rgo', label: 'Dyspepsie et reflux gastro-œsophagien', keywords: ['dyspepsie', 'reflux', 'rgo', 'brulure estomac'] },
  { id: 'erytheme-fessier', label: 'Érythème fessier', keywords: ['erytheme fessier', 'dermite du siege'] },
  { id: 'hemorroides', label: 'Hémorroïdes', keywords: ['hemorroide', 'hemorroides'] },
  { id: 'herpes-labial', label: 'Herpès labial', keywords: ['herpes labial', 'feu sauvage'] },
  {
    id: 'nausees-vomissements-hors-transports',
    label: 'Nausées et vomissements excluant le mal des transports',
    keywords: ['nausee', 'nausees', 'vomissement', 'vomissements'],
  },
  { id: 'pediculose', label: 'Pédiculose (poux)', keywords: ['pediculose', 'poux'] },
  { id: 'rhinite-allergique', label: 'Rhinite allergique', keywords: ['rhinite allergique', 'allergie saisonniere'] },
  { id: 'vaginite-levure', label: 'Vaginite à levure', keywords: ['vaginite a levure', 'vaginite levure', 'candidose vaginale'] },
]);

/**
 * 4 exceptions nommées à la Règle 31 : l'évaluation peut être facturée même si un traitement
 * d'annexe II, III ou hors annexe est approprié ou choisi.
 */
export const REGLE_31_NAMED_OTC_EXCEPTIONS = deepFreeze([
  {
    id: 'cessation-tabagique',
    label: 'Cessation tabagique',
    limitNote: 'Une amorce par type de traitement par année par patient',
    keywords: ['cessation tabagique', 'arret tabac', 'timbre nicotine', 'tabagisme', 'cesser de fumer'],
  },
  {
    id: 'diarrhee-voyageur-r31',
    label: 'Diarrhée du voyageur (prévention)',
    limitNote: '',
    keywords: ['diarrhee du voyageur'],
  },
  {
    id: 'supplementation-vitaminique-perinatalite',
    label: 'Supplémentation vitaminique en périnatalité',
    limitNote: '',
    keywords: ['acide folique', 'vitamine prenatale', 'perinatalite', 'supplementation vitaminique'],
  },
  {
    id: 'prevention-nausees-vomissements-hors-transports',
    label: 'Prévention des nausées et vomissements excluant le mal des transports',
    limitNote: '',
    keywords: ['nausee grossesse', 'prevention nausees', 'prevention vomissements'],
  },
]);

/**
 * 11 champs thérapeutiques ciblés par la Règle 32 (Service de prise en charge d'une maladie
 * chronique diagnostiquée pour l'atteinte de cibles thérapeutiques).
 */
export const REGLE_32_TARGETED_CHRONIC_FIELDS = deepFreeze([
  { id: 'hypertension-arterielle', label: 'Hypertension artérielle', isNewPl67: false, exclusionCondition: '', keywords: ['hta', 'hypertension'] },
  { id: 'dyslipidemie', label: 'Dyslipidémie', isNewPl67: false, exclusionCondition: '', keywords: ['dyslipidemie', 'cholesterol', 'statine'] },
  { id: 'hypothyroidie', label: 'Hypothyroïdie', isNewPl67: false, exclusionCondition: '', keywords: ['hypothyroidie', 'tsh', 'levothyroxine'] },
  { id: 'diabete', label: 'Diabète traité ou non avec de l’insuline', isNewPl67: false, exclusionCondition: '', keywords: ['diabete', 'hba1c', 'glycemie', 'insuline'] },
  { id: 'migraine-prophylaxie', label: 'Traitement prophylactique de la migraine', isNewPl67: false, exclusionCondition: '', keywords: ['migraine'] },
  { id: 'douleur-chronique', label: 'Douleur chronique', isNewPl67: false, exclusionCondition: '', keywords: ['douleur chronique'] },
  { id: 'asthme', label: 'Asthme', isNewPl67: false, exclusionCondition: '', keywords: ['asthme'] },
  { id: 'mpoc', label: 'Maladie pulmonaire obstructive chronique (MPOC)', isNewPl67: false, exclusionCondition: '', keywords: ['mpoc'] },
  { id: 'trouble-anxiete-generalise', label: 'Trouble d’anxiété généralisé', isNewPl67: true, exclusionCondition: '', keywords: ['anxiete generalisee', 'tag', 'trouble anxieux'] },
  { id: 'trouble-depressif-majeur', label: 'Trouble dépressif majeur', isNewPl67: true, exclusionCondition: '', keywords: ['depression majeure', 'trouble depressif'] },
  {
    id: 'insuffisance-cardiaque-coronarienne',
    label: 'Insuffisance cardiaque et insuffisance coronarienne',
    isNewPl67: true,
    exclusionCondition: 'Admissible uniquement en l’absence de suivi en clinique spécialisée d’insuffisance cardiaque.',
    keywords: ['insuffisance cardiaque', 'insuffisance coronarienne', 'angine', 'coronarien'],
  },
]);

/**
 * Critères du champ de pratique (PL 67 / OPQ) distincts des critères de facturation RAMQ (Entente MSSS–pharmaciens).
 */
export const PL67_SCOPE_CRITERIA = deepFreeze({
  commonCondition: {
    legalBasis: 'PL 67 — Prescription autonome d’un médicament d’annexe I pour un problème de santé courant (aucune liste fermée)',
    criteria: [
      'Fréquent dans la population ou la patientèle',
      'Signes et symptômes typiques, facilement identifiables et évaluables',
      'Évolution généralement favorable avec un traitement limité dans le temps',
      'Faible risque de détérioration de l’état de santé du patient à court terme',
      'Faible risque de préjudice pour le patient',
    ],
  },
  preventive: {
    legalBasis: 'PL 67 — Prescription autonome d’un médicament d’annexe I à titre préventif (retrait de la liste exhaustive)',
    criteria: [
      'Prévenir l’apparition de maladies, de conditions de santé, de signes ou de symptômes',
    ],
  },
  chronicPrescribing: {
    legalBasis: 'PL 67 — Prescription autonome pour une maladie chronique déjà diagnostiquée (Règle 38 volet prescription)',
    criteria: [
      'Maladie diagnostiquée par un professionnel habilité à diagnostiquer et à prescrire des médicaments',
      'État de santé du patient présentant un faible risque de détérioration à court terme',
      'Pour atteindre les cibles thérapeutiques, ou traiter ou soulager une manifestation associée à un traitement prescrit pour une maladie chronique',
    ],
  },
});

/**
 * Régimes de couverture des activités cliniques (Centrale PL 67, diapositive 11).
 */
export const COVERAGE_REGIMES = deepFreeze({
  'couverture-universelle': {
    id: 'couverture-universelle',
    label: 'Couverture universelle (RAMQ pour tous les assurés du Québec, même assurés au privé)',
    rules: ['Règle 30', 'Règle 31', 'Règle 32', 'Règle 33', 'Règle 34', 'Règle 36 (urgence/thérapeutique)', 'Règle 38 (prescription)', 'Règle 39', 'Règle 41', 'Règle 42', 'Règle 44'],
  },
  rgam: {
    id: 'rgam',
    label: 'Régime général d’assurance médicaments (RGAM)',
    rules: ['Règle 35', 'Règle 36 (démonstration)', 'Règle 37', 'Règle 38 (modification / cessation)', 'Règle 40'],
  },
  'assurance-medicaments': {
    id: 'assurance-medicaments',
    label: 'Assurance médicaments (RGAM ou assureur privé selon le cas)',
    rules: ['Règle 10', 'Règle 12', 'Règle 43'],
  },
  'programme-gratuite': {
    id: 'programme-gratuite',
    label: 'Programmes de gratuité MSSS / santé publique',
    rules: ['IVG médicamenteuse (pilule abortive + consultation)', 'ITSS', 'Naloxone (+ enseignement notions de base)', 'Tuberculose'],
  },
});

/**
 * Règles transversales de facturation et de documentation (diapositives 9, 12-14, 32-33, 66, 98, 105).
 */
export const PL67_BILLING_PRINCIPLES = deepFreeze({
  provenanceNote: 'Synthèse opérationnelle fondée sur la législation du PL 67 (Loi sur la pharmacie / Décret 1340-2026) et l’Entente MSSS–pharmaciens 2025–2030 (Novembre 2026). À valider par le pharmacien selon les textes officiels et le Manuel des pharmaciens de la RAMQ.',
  entryIntoForceNote: 'Entente 2025–2030 (1er avril 2025 au 31 mars 2030); intégration clinique PL 67 en vigueur le 9 décembre 2026 (sauf hausses de réallocation du code P au 1er avril 2027).',
  insuredZeroTariffRule: 'Une activité assurée (Règles 30, 31, 36 thérapeutique, 37 ou 38 prescription) dont les critères de rémunération ne sont pas remplis demeure un service assuré tarifé à 0 $ : aucuns frais ne peuvent être facturés au patient.',
  pointOfCareTestsRule: 'Tests en pharmacie (ex. strep/RADT, test urinaire) : hors prise en charge (PEC), le pharmacien peut facturer son PUC au patient pour l’exécution et le matériel (délégation technique possible à l’ATP/TP). En cours de PEC, les frais de tests sont accessoires et non facturables, sauf prélèvements sanguins effectués par une infirmière à l’emploi.',
  nasalVestibuleSamplingRule: 'Prélèvement au-delà du vestibule nasal : service non assuré pouvant faire l’objet de frais justes et raisonnables au patient.',
  feeDisclosureRule: 'Informer le patient que des honoraires peuvent s’appliquer pour les activités cliniques même lorsqu’un assureur ou un tiers assume 100 % des frais (l’ATP peut transmettre l’information).',
  schedule1CriterionIntent: 'Le critère d’annexe I aux Règles 30 et 31 est un critère de facturation qui repose sur le jugement professionnel et ne restreint aucunement le champ de pratique.',
  multiIngredientSingleFeeRule: 'Règle 38 : la prescription, modification ou cessation d’un médicament comportant plus d’un principe actif ne donne droit qu’à un seul paiement du tarif.',
  ramqDocumentationAuditWarning: 'Consigner au dossier toutes les interventions et leur justification clinique (copie transmissible à la RAMQ sur demande); l’absence de documentation expose à un risque de réclamation lors d’une inspection RAMQ.',
});

/**
 * Définition structurée des 4 arbres décisionnels PL 67 / Entente MSSS–pharmaciens.
 */
export const PL67_DECISION_TREES = deepFreeze({
  'regle-30': {
    id: 'regle-30',
    title: 'Prescrire pour une condition courante — Outil d’aide à la facturation (Règle 30)',
    rules: ['Règle 30'],
    coverageRegime: 'couverture-universelle',
    entryNodeId: 'n1_good_professional',
    nodes: [
      {
        id: 'n1_good_professional',
        factKey: 'goodProfessional',
        question: 'À la suite d’une collecte de données suffisante, avez-vous déterminé que le pharmacien est le bon professionnel?',
        yesNext: 'n2_excl_6241',
        noNext: 'non_admissible',
      },
      {
        id: 'n2_excl_6241',
        factKey: 'excluded6241',
        question: 'La condition est-elle visée à l’article 6.2.4.1 de la Liste des médicaments?',
        yesNext: 'non_admissible',
        noNext: 'n3_otc_appropriate',
      },
      {
        id: 'n3_otc_appropriate',
        factKey: 'otcAppropriate',
        question: 'Un traitement des annexes II, III ou hors annexe est-il approprié?',
        yesNext: 'n4a_named_r30',
        noNext: 'n4b_schedule1_eval',
      },
      {
        id: 'n4a_named_r30',
        factKey: 'namedInRegle30',
        question: 'La condition est-elle nommée parmi les 17 exceptions de la Règle 30?',
        yesNext: 'admissible_r30',
        noNext: 'non_admissible',
      },
      {
        id: 'n4b_schedule1_eval',
        factKey: 'schedule1Evaluation',
        question: 'L’évaluation du besoin de prescrire concerne-t-elle un médicament d’annexe I?',
        yesNext: 'admissible_r30',
        noNext: 'non_admissible',
      },
    ],
    outcomes: {
      admissible_r30: {
        status: 'potentially-claimable',
        label: 'Évaluation admissible à la facturation (Règle 30)',
      },
      non_admissible: {
        status: 'non-claimable',
        label: 'Évaluation non admissible à la facturation (service assuré tarifé à 0 $)',
      },
    },
    particularities: [
      'Aucune liste fermée de problèmes de santé courants.',
      'Payable qu’il y ait ou non prescription d’un médicament.',
      'L’opinion pharmaceutique (Règle 10) ne peut pas être facturée en vertu de cette règle.',
      'Tests en pharmacie (ex. streptocoque/RADT) facturables au PUC au patient hors prise en charge.',
    ],
    nonCumulation: [
      'Non cumulable avec la Règle 10 (opinion pharmaceutique) pour la même situation.',
      'Une cessation effectuée à la suite d’une prescription admissible sous la Règle 30 n’est pas facturable séparément (Règle 38).',
    ],
    compactSteps: [
      '1. Collecte de données suffisante (ATP + pharmacien) confirmant que le pharmacien est le bon professionnel.',
      '2. Exclure les conditions visées à l’article 6.2.4.1 de la Liste des médicaments (esthétique, alopécie, DE, perte de poids, docusate, etc.).',
      '3. Vérifier si un traitement d’annexe II, III ou hors annexe est approprié : si Non → évaluer un médicament d’annexe I ; si Oui → admissible uniquement si la condition fait partie des 17 exceptions nommées à la Règle 30.',
      '4. Payable qu’il y ait ou non prescription (couverture universelle) ; si non admissible → service assuré tarifé à 0 $ (aucuns frais au patient; tests hors PEC au PUC).',
    ],
  },
  'regle-31': {
    id: 'regle-31',
    title: 'Prescrire en prévention — Outil d’aide à la facturation (Règle 31)',
    rules: ['Règle 31'],
    coverageRegime: 'couverture-universelle',
    entryNodeId: 'n1_good_professional',
    nodes: [
      {
        id: 'n1_good_professional',
        factKey: 'goodProfessional',
        question: 'À la suite d’une collecte de données suffisante, avez-vous déterminé que le pharmacien est le bon professionnel?',
        yesNext: 'n2_excl_6241',
        noNext: 'non_admissible',
      },
      {
        id: 'n2_excl_6241',
        factKey: 'excluded6241',
        question: 'La condition est-elle visée à l’article 6.2.4.1 de la Liste des médicaments?',
        yesNext: 'non_admissible',
        noNext: 'n3_otc_appropriate',
      },
      {
        id: 'n3_otc_appropriate',
        factKey: 'otcAppropriate',
        question: 'Un traitement des annexes II, III ou hors annexe est-il approprié?',
        yesNext: 'n4a_named_r31',
        noNext: 'n4b_schedule1_eval',
      },
      {
        id: 'n4a_named_r31',
        factKey: 'namedInRegle31',
        question: 'La condition est-elle nommée parmi les 4 exceptions de la Règle 31?',
        yesNext: 'n5_vaccination',
        noNext: 'non_admissible_r42_note',
      },
      {
        id: 'n4b_schedule1_eval',
        factKey: 'schedule1Evaluation',
        question: 'L’évaluation du besoin de prescrire concerne-t-elle un médicament d’annexe I?',
        yesNext: 'n5_vaccination',
        noNext: 'non_admissible',
      },
      {
        id: 'n5_vaccination',
        factKey: 'isVaccination',
        question: 'Est-il question de vaccination?',
        yesNext: 'non_admissible_r42_note',
        noNext: 'admissible_r31',
      },
    ],
    outcomes: {
      admissible_r31: {
        status: 'potentially-claimable',
        label: 'Évaluation admissible à la facturation (Règle 31)',
      },
      non_admissible: {
        status: 'non-claimable',
        label: 'Évaluation non admissible à la facturation (service assuré tarifé à 0 $)',
      },
      non_admissible_r42_note: {
        status: 'non-claimable',
        label: 'Évaluation non admissible à la facturation (si question de vaccination, voir Règle 42)',
      },
    },
    particularities: [
      'Retrait de la liste exhaustive des conditions préventives.',
      'Payable qu’il y ait ou non prescription d’un médicament.',
      'Au Québec, le lévonorgestrel (COU) est un médicament d’annexe I.',
      'Mal des transports explicitement exclu de la Règle 31.',
      'Vaccination exclue de la Règle 31 (facturer selon la Règle 42).',
    ],
    nonCumulation: [
      'Non cumulable avec la Règle 10 (opinion pharmaceutique) pour la même évaluation.',
      'Une cessation effectuée à la suite d’une prescription admissible sous la Règle 31 n’est pas facturable séparément (Règle 38).',
    ],
    compactSteps: [
      '1. Collecte de données suffisante confirmant que le pharmacien est le bon professionnel.',
      '2. Exclure les conditions de l’article 6.2.4.1 de la Liste des médicaments et exclure le mal des transports.',
      '3. Vérifier si un traitement d’annexe II, III ou hors annexe est approprié : si Non → médicament d’annexe I (ex. COU lévonorgestrel, statine prévention CV, PrEP VIH) ; si Oui → admissible seulement pour les 4 exceptions (cessation tabagique 1x/type/an, diarrhée voyageur, vitamines périnatales, prévention nausées/vomissements hors mal des transports).',
      '4. Vérifier qu’il ne s’agit pas de vaccination (sinon non admissible ici → voir Règle 42). Payable avec ou sans prescription (couverture universelle); sinon service assuré tarifé à 0 $.',
    ],
  },
  'chronique-38-32-10': {
    id: 'chronique-38-32-10',
    title: 'Du patient à l’entente — Règles 38, 32 et 10 (maladies chroniques & facturation concomitante)',
    rules: ['Règle 38', 'Règle 32', 'Règle 10'],
    coverageRegime: 'couverture-universelle / rgam / assurance-medicaments',
    entryNodeId: 'n0_chronic_diagnosed',
    nodes: [
      {
        id: 'n0_chronic_diagnosed',
        factKey: 'diagnosedChronic',
        question: 'Le patient a-t-il une ou des maladies chroniques diagnostiquées traitées?',
        yesNext: 'n1_surveillance_need',
        noNext: 'non_applicable_chronic',
      },
      {
        id: 'n1_surveillance_need',
        factKey: 'surveillanceDetectsNeed',
        question: 'Lors de la surveillance de la thérapie, le pharmacien détecte-t-il une intervention requise ou le patient rapporte-t-il un problème?',
        trackA: 'nA_intervention_needed',
        trackB: 'nB1_in_r32_list',
      },
      {
        id: 'nB1_in_r32_list',
        factKey: 'inR32List',
        question: 'La maladie chronique fait-elle partie des 11 champs thérapeutiques ciblés de la Règle 32 (incluant TAG, trouble dépressif majeur, IC/coronarienne sans clinique spécialisée)?',
        yesNext: 'nB2_target_reached',
        noNext: 'nA_intervention_needed',
      },
      {
        id: 'nB2_target_reached',
        factKey: 'targetReached',
        question: 'La cible thérapeutique est-elle atteinte?',
        yesNext: 'nA_intervention_needed',
        noNext: 'nB3_patient_accepts_pec',
      },
      {
        id: 'nB3_patient_accepts_pec',
        factKey: 'patientAcceptsPec',
        question: 'Le patient accepte-t-il la prise en charge (PEC) par la pharmacie?',
        yesNext: 'admissible_r32_pec',
        noNext: 'nA_intervention_needed',
      },
      {
        id: 'nA_intervention_needed',
        factKey: 'interventionNeeded',
        question: 'La modification (cessation, suspension ou ajustement de dose) d’une thérapie ou l’ajout d’une thérapie est-il nécessaire?',
        yesNext: 'nA_action_choice',
        noNext: 'surveillance_incluse',
      },
    ],
    outcomes: {
      admissible_r38: {
        status: 'potentially-claimable',
        label: 'Modification ou prescription autonome admissible (Règle 38)',
      },
      admissible_r10: {
        status: 'potentially-claimable',
        label: 'Opinion pharmaceutique sur l’amorce admissible (Règle 10)',
      },
      admissible_r32_pec: {
        status: 'potentially-claimable',
        label: 'Prise en charge de la maladie chronique admissible (Règle 32)',
      },
      referral_only: {
        status: 'non-claimable',
        label: 'Référence au médecin de famille ou autres professionnels',
      },
      surveillance_incluse: {
        status: 'non-claimable',
        label: 'Surveillance professionnelle usuelle incluse dans l’exécution de l’ordonnance',
      },
    },
    particularities: [
      'Voie A (intervention immédiate : Règle 38, Règle 10 ou Référence) et Voie B (PEC Règle 32) s’évaluent en parallèle.',
      'Si la condition est hors liste Règle 32, si la cible est déjà atteinte ou si le patient refuse la PEC, le flux remonte vers l’évaluation Règle 38 / Règle 10 / Référence.',
      'Règle 32 : max 2 rencontres de suivi par 12 mois par champ thérapeutique; exclut l’insuffisance cardiaque déjà suivie en clinique spécialisée d’IC.',
      'Règle 38 modification : retrait de la liste fermée de motifs, mais justification clinique documentée obligatoire; ajustement de forme/voie/quantité, répartition de même dose quotidienne et reprise après suspension non payables.',
      'Règle 38 prescription autonome (couverture universelle) : maladie diagnostiquée + faible risque de détérioration à court terme + hors Liste 6.2.4.1.',
    ],
    nonCumulation: [
      'Les autres actes réalisés durant une PEC (Règle 32) sont inclus dans la Règle 32, SAUF la Règle 38 et la Règle 10 qui peuvent être facturées en concomitance.',
      'La Règle 10 (opinion) ne peut PAS être facturée lorsque le pharmacien prescrit lui-même pour la maladie chronique (Règle 38).',
      'Un médicament à plusieurs principes actifs ne donne droit qu’à un seul tarif sous la Règle 38.',
    ],
    compactSteps: [
      '1. Vérifier que le patient a une maladie chronique diagnostiquée et nécessite une intervention lors de la surveillance.',
      '2. Voie B (PEC Règle 32, couverture universelle) : condition parmi les 11 champs ciblés (dont TAG, dépression majeure, IC/coronarienne sans clinique spécialisée IC) + cible non atteinte + consentement du patient → PEC Règle 32 (max 2 suivis/12 mois). Sinon (hors liste, cible atteinte ou refus), remonter vers la Voie A.',
      '3. Voie A (intervention immédiate) : choisir entre Règle 38 (modification RGAM hors forme/voie/quantité/répartition/reprise, ou prescription autonome couverture universelle hors Liste 6.2.4.1), Règle 10 (opinion écrite amorce RGAM, assurance médicaments) ou Référence.',
      '4. Concomitance : Règle 32 combinable avec Règle 38 ou Règle 10 ; Règle 38 prescription autonome et Règle 10 non combinables pour le même geste.',
    ],
  },
  'regle-38-cessation': {
    id: 'regle-38-cessation',
    title: 'Règle 38 – Volet cessation (Arbre décisionnel)',
    rules: ['Règle 38'],
    coverageRegime: 'rgam',
    entryNodeId: 'n1_pharmacist_initiative',
    nodes: [
      {
        id: 'n1_pharmacist_initiative',
        factKey: 'pharmacistInitiative',
        question: 'La cessation est-elle à l’initiative du pharmacien (aucun autre professionnel n’a cessé le traitement avant lui)?',
        yesNext: 'n2_active_started',
        noNext: 'non_admissible',
      },
      {
        id: 'n2_active_started',
        factKey: 'activeAlreadyStarted',
        question: 'L’ordonnance est-elle pour un traitement déjà débuté et actuellement utilisé par le patient?',
        yesNext: 'n3a_clinical_justification',
        noNext: 'n3b_file_maintenance_exception',
      },
      {
        id: 'n3b_file_maintenance_exception',
        factKey: 'fileMaintenanceException',
        question: 'Tenue de dossier — vise-t-elle l’une des 2 exceptions : (a) antibiotique jamais servi après test négatif dans les 7 jours suivant la prescription, OU (b) substance désignée jamais servie dans les 90 jours suivant la prescription?',
        yesNext: 'admissible_r38_cessation',
        noNext: 'non_admissible',
      },
      {
        id: 'n3a_clinical_justification',
        factKey: 'clinicalJustification',
        question: 'La cessation a-t-elle une justification clinique?',
        yesNext: 'n4_follows_billable_act',
        noNext: 'non_admissible',
      },
      {
        id: 'n4_follows_billable_act',
        factKey: 'followsBillableActR30R31R37R38',
        question: 'La cessation est-elle à la suite d’une prescription (Règle 30 ou 31), d’une substitution (Règle 37) ou d’une modification/prescription (Règle 38)?',
        yesNext: 'non_admissible',
        noNext: 'admissible_r38_cessation',
      },
    ],
    outcomes: {
      admissible_r38_cessation: {
        status: 'potentially-claimable',
        label: 'Cessation admissible à la facturation (Règle 38)',
      },
      non_admissible: {
        status: 'non-claimable',
        label: 'Cessation non admissible à la facturation',
      },
    },
    particularities: [
      'Un médicament comportant plus d’un principe actif ne donne droit qu’à un seul paiement.',
      'Consigner la justification clinique au dossier (copie transmissible à la RAMQ sur demande).',
      'Les 2 exceptions de tenue de dossier (antibiotique test négatif ≤ 7 jours; substance désignée jamais servie ≤ 90 jours) mènent directement à l’admissibilité.',
    ],
    nonCumulation: [
      'Une cessation effectuée dans la foulée d’un acte facturable sous les Règles 30, 31, 37 ou 38 (ex. ajout de sémaglutide sous Règle 38 entraînant la cessation de la sitagliptine) n’est PAS facturable séparément.',
    ],
    compactSteps: [
      '1. Vérifier que la cessation est à l’initiative du pharmacien (aucun autre professionnel ne l’a cessée avant lui).',
      '2. Traitement déjà débuté et utilisé? Si Non (tenue de dossier) → admissible UNIQUEMENT si antibiotique jamais servi sur test négatif (≤ 7 jours) OU substance désignée jamais servie (≤ 90 jours).',
      '3. Si traitement déjà débuté et utilisé → vérifier la justification clinique au dossier.',
      '4. Vérifier que la cessation ne suit PAS un acte facturable sous les Règles 30, 31, 37 ou 38 : si Oui → non admissible à la facturation.',
    ],
  },
});

function foldText(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function findNamedException(list, conditionId) {
  const id = foldText(conditionId).trim();
  if (!id) return null;
  return list.find((entry) => foldText(entry.id) === id || entry.keywords.some((kw) => id === foldText(kw))) ?? null;
}

function findExclusion6241(exclusionId) {
  const id = foldText(exclusionId).trim();
  if (!id) return null;
  return LISTE_6_2_4_1_EXCLUSIONS.find((entry) => foldText(entry.id) === id) ?? null;
}

function makeStep(nodeId, question, answer) {
  return { nodeId, question, answer };
}

/**
 * Évalue l'arbre décisionnel « Outillage d'aide à la facturation — Règle 30 » (p. 27).
 */
export function evaluateRegle30Tree(facts = {}) {
  const tree = PL67_DECISION_TREES['regle-30'];
  const path = [];
  const nextQuestions = [];
  const matchedException = findNamedException(REGLE_30_NAMED_OTC_EXCEPTIONS, facts.conditionId);
  const matchedExclusion = findExclusion6241(facts.exclusionId);

  const goodProfessional = typeof facts.goodProfessional === 'boolean' ? facts.goodProfessional : null;
  const excluded6241 = typeof facts.excluded6241 === 'boolean'
    ? facts.excluded6241
    : (matchedExclusion ? true : null);
  const otcAppropriate = typeof facts.otcAppropriate === 'boolean' ? facts.otcAppropriate : null;
  const namedInRegle30 = typeof facts.namedInRegle30 === 'boolean'
    ? facts.namedInRegle30
    : (matchedException ? true : null);
  const schedule1Evaluation = typeof facts.schedule1Evaluation === 'boolean' ? facts.schedule1Evaluation : null;

  path.push(makeStep('n1_good_professional', tree.nodes[0].question, goodProfessional));
  if (goodProfessional === false) {
    return {
      treeId: 'regle-30',
      rule: 'Règle 30',
      status: 'non-claimable',
      outcomeCode: 'non_admissible',
      coverageRegime: tree.coverageRegime,
      zeroTariffIfNonBillable: true,
      payableWithoutPrescription: true,
      path,
      nextQuestions,
      rationale: 'Le pharmacien n’est pas le professionnel approprié après collecte de données : évaluation non admissible à la facturation (service assuré tarifé à 0 $).',
      conditionsToVerify: [...tree.compactSteps],
      exclusions: ['Pharmacien non identifié comme bon professionnel lors de la collecte de données'],
    };
  }
  if (goodProfessional === null) nextQuestions.push(tree.nodes[0].question);

  path.push(makeStep('n2_excl_6241', tree.nodes[1].question, excluded6241));
  if (excluded6241 === true) {
    return {
      treeId: 'regle-30',
      rule: 'Règle 30',
      status: 'non-claimable',
      outcomeCode: 'non_admissible',
      coverageRegime: tree.coverageRegime,
      zeroTariffIfNonBillable: true,
      payableWithoutPrescription: true,
      path,
      nextQuestions: [],
      rationale: `Condition exclue selon l’article 6.2.4.1 de la Liste des médicaments${matchedExclusion ? ` (${matchedExclusion.label})` : ''} : service assuré tarifé à 0 $.`,
      conditionsToVerify: [...tree.compactSteps],
      exclusions: [matchedExclusion ? matchedExclusion.label : 'Article 6.2.4.1 de la Liste des médicaments'],
    };
  }
  if (excluded6241 === null) nextQuestions.push(tree.nodes[1].question);

  path.push(makeStep('n3_otc_appropriate', tree.nodes[2].question, otcAppropriate));
  if (otcAppropriate === true) {
    path.push(makeStep('n4a_named_r30', tree.nodes[3].question, namedInRegle30));
    if (namedInRegle30 === true) {
      if (goodProfessional === true && excluded6241 === false) {
        return {
          treeId: 'regle-30',
          rule: 'Règle 30',
          status: 'potentially-claimable',
          outcomeCode: 'admissible_r30',
          coverageRegime: tree.coverageRegime,
          zeroTariffIfNonBillable: true,
          payableWithoutPrescription: true,
          matchedException: matchedException?.label ?? null,
          path,
          nextQuestions: [],
          rationale: `Condition admissible malgré un traitement d’annexe II/III/hors annexe approprié car nommée à la Règle 30${matchedException ? ` (${matchedException.label})` : ''}. Payable qu’il y ait ou non prescription.`,
          conditionsToVerify: [
            'Collecte de données complète consignée au dossier (ATP + pharmacien)',
            'Vérifier les critères cliniques et la couverture universelle',
          ],
          exclusions: [...tree.nonCumulation],
        };
      }
    } else if (namedInRegle30 === false) {
      return {
        treeId: 'regle-30',
        rule: 'Règle 30',
        status: 'non-claimable',
        outcomeCode: 'non_admissible',
        coverageRegime: tree.coverageRegime,
        zeroTariffIfNonBillable: true,
        payableWithoutPrescription: true,
        path,
        nextQuestions: [],
        rationale: 'Un traitement d’annexe II, III ou hors annexe est approprié et la condition ne figure pas parmi les 17 exceptions nommées à la Règle 30 : évaluation non admissible (service assuré tarifé à 0 $).',
        conditionsToVerify: [...tree.compactSteps],
        exclusions: ['Traitement MVL / annexe II-III approprié hors liste des 17 exceptions de la Règle 30'],
      };
    } else {
      nextQuestions.push(tree.nodes[3].question);
    }
  } else if (otcAppropriate === false) {
    path.push(makeStep('n4b_schedule1_eval', tree.nodes[4].question, schedule1Evaluation));
    if (schedule1Evaluation === true) {
      if (goodProfessional === true && excluded6241 === false) {
        return {
          treeId: 'regle-30',
          rule: 'Règle 30',
          status: 'potentially-claimable',
          outcomeCode: 'admissible_r30',
          coverageRegime: tree.coverageRegime,
          zeroTariffIfNonBillable: true,
          payableWithoutPrescription: true,
          path,
          nextQuestions: [],
          rationale: 'Évaluation du besoin de prescrire un médicament d’annexe I admissible à la facturation (Règle 30), qu’il y ait ou non prescription.',
          conditionsToVerify: [
            'Collecte de données suffisante et critères cliniques (5 critères PL 67) documentés au dossier',
            'Tests diagnostiques hors PEC (ex. RADT strep) facturables au PUC au patient',
          ],
          exclusions: [...tree.nonCumulation],
        };
      }
    } else if (schedule1Evaluation === false) {
      return {
        treeId: 'regle-30',
        rule: 'Règle 30',
        status: 'non-claimable',
        outcomeCode: 'non_admissible',
        coverageRegime: tree.coverageRegime,
        zeroTariffIfNonBillable: true,
        payableWithoutPrescription: true,
        path,
        nextQuestions: [],
        rationale: 'L’évaluation ne concerne pas un médicament d’annexe I et aucun traitement d’annexe II/III/hors annexe nommé ne s’applique : non admissible (service assuré tarifé à 0 $).',
        conditionsToVerify: [...tree.compactSteps],
        exclusions: ['Absence de besoin d’évaluation d’un médicament d’annexe I'],
      };
    } else {
      nextQuestions.push(tree.nodes[4].question);
    }
  } else {
    nextQuestions.push(tree.nodes[2].question);
    if (namedInRegle30 === null) nextQuestions.push(tree.nodes[3].question);
    if (schedule1Evaluation === null) nextQuestions.push(tree.nodes[4].question);
  }

  return {
    treeId: 'regle-30',
    rule: 'Règle 30',
    status: 'verify-criteria',
    outcomeCode: 'verification_requise',
    coverageRegime: tree.coverageRegime,
    zeroTariffIfNonBillable: true,
    payableWithoutPrescription: true,
    matchedException: matchedException?.label ?? null,
    path,
    nextQuestions,
    rationale: 'Vérifier au comptoir les étapes restantes de l’arbre décisionnel Règle 30.',
    conditionsToVerify: nextQuestions.length ? [...nextQuestions] : [...tree.compactSteps],
    exclusions: [...tree.nonCumulation],
  };
}

/**
 * Évalue l'arbre décisionnel « Outillage d'aide à la facturation — Règle 31 » (p. 56).
 */
export function evaluateRegle31Tree(facts = {}) {
  const tree = PL67_DECISION_TREES['regle-31'];
  const path = [];
  const nextQuestions = [];
  const matchedException = findNamedException(REGLE_31_NAMED_OTC_EXCEPTIONS, facts.conditionId);
  const matchedExclusion = findExclusion6241(facts.exclusionId);

  const isMotionSickness = facts.isMotionSickness === true;
  const isVaccination = typeof facts.isVaccination === 'boolean' ? facts.isVaccination : null;
  const goodProfessional = typeof facts.goodProfessional === 'boolean' ? facts.goodProfessional : null;
  const excluded6241 = typeof facts.excluded6241 === 'boolean'
    ? facts.excluded6241
    : (matchedExclusion ? true : null);
  const otcAppropriate = typeof facts.otcAppropriate === 'boolean' ? facts.otcAppropriate : null;
  const namedInRegle31 = typeof facts.namedInRegle31 === 'boolean'
    ? facts.namedInRegle31
    : (matchedException ? true : null);
  const schedule1Evaluation = typeof facts.schedule1Evaluation === 'boolean' ? facts.schedule1Evaluation : null;

  if (isMotionSickness) {
    return {
      treeId: 'regle-31',
      rule: 'Règle 31',
      status: 'non-claimable',
      outcomeCode: 'non_admissible_mal_des_transports',
      coverageRegime: tree.coverageRegime,
      zeroTariffIfNonBillable: true,
      payableWithoutPrescription: true,
      path: [makeStep('exclusion_mal_des_transports', 'Prévention ou traitement du mal des transports?', true)],
      nextQuestions: [],
      rationale: 'Exclusion expresse à la Règle 31 : le mal des transports n’est pas admissible à la facturation (service assuré tarifé à 0 $).',
      conditionsToVerify: [...tree.compactSteps],
      exclusions: ['Mal des transports explicitement exclu de la Règle 31'],
    };
  }

  path.push(makeStep('n1_good_professional', tree.nodes[0].question, goodProfessional));
  if (goodProfessional === false) {
    return {
      treeId: 'regle-31',
      rule: 'Règle 31',
      status: 'non-claimable',
      outcomeCode: 'non_admissible',
      coverageRegime: tree.coverageRegime,
      zeroTariffIfNonBillable: true,
      payableWithoutPrescription: true,
      path,
      nextQuestions: [],
      rationale: 'Le pharmacien n’est pas le professionnel approprié après collecte de données : évaluation non admissible à la facturation (service assuré tarifé à 0 $).',
      conditionsToVerify: [...tree.compactSteps],
      exclusions: ['Pharmacien non identifié comme bon professionnel'],
    };
  }
  if (goodProfessional === null) nextQuestions.push(tree.nodes[0].question);

  path.push(makeStep('n2_excl_6241', tree.nodes[1].question, excluded6241));
  if (excluded6241 === true) {
    return {
      treeId: 'regle-31',
      rule: 'Règle 31',
      status: 'non-claimable',
      outcomeCode: 'non_admissible',
      coverageRegime: tree.coverageRegime,
      zeroTariffIfNonBillable: true,
      payableWithoutPrescription: true,
      path,
      nextQuestions: [],
      rationale: `Condition exclue selon l’article 6.2.4.1 de la Liste des médicaments${matchedExclusion ? ` (${matchedExclusion.label})` : ''} : service assuré tarifé à 0 $.`,
      conditionsToVerify: [...tree.compactSteps],
      exclusions: [matchedExclusion ? matchedExclusion.label : 'Article 6.2.4.1 de la Liste des médicaments'],
    };
  }
  if (excluded6241 === null) nextQuestions.push(tree.nodes[1].question);

  if (isVaccination === true) {
    path.push(makeStep('n5_vaccination', tree.nodes[5].question, true));
    return {
      treeId: 'regle-31',
      rule: 'Règle 31',
      status: 'non-claimable',
      outcomeCode: 'non_admissible_vaccination_voir_r42',
      redirectRule: 'Règle 42',
      coverageRegime: tree.coverageRegime,
      zeroTariffIfNonBillable: true,
      payableWithoutPrescription: true,
      path,
      nextQuestions: [],
      rationale: 'L’évaluation relative à la vaccination n’est pas payable en vertu de la Règle 31 : voir la Règle 42.',
      conditionsToVerify: ['Vérifier l’admissibilité et la facturation selon la Règle 42 (Vaccination)'],
      exclusions: ['Vaccination exclue de la Règle 31 (voir Règle 42)'],
    };
  }

  let reachedVaccinationGate = false;
  path.push(makeStep('n3_otc_appropriate', tree.nodes[2].question, otcAppropriate));
  if (otcAppropriate === true) {
    path.push(makeStep('n4a_named_r31', tree.nodes[3].question, namedInRegle31));
    if (namedInRegle31 === true) {
      reachedVaccinationGate = true;
    } else if (namedInRegle31 === false) {
      return {
        treeId: 'regle-31',
        rule: 'Règle 31',
        status: 'non-claimable',
        outcomeCode: 'non_admissible_r42_note',
        coverageRegime: tree.coverageRegime,
        zeroTariffIfNonBillable: true,
        payableWithoutPrescription: true,
        path,
        nextQuestions: [],
        rationale: 'Un traitement d’annexe II, III ou hors annexe est approprié et la condition ne figure pas parmi les 4 exceptions nommées à la Règle 31 : évaluation non admissible (service assuré tarifé à 0 $).',
        conditionsToVerify: [...tree.compactSteps],
        exclusions: ['Condition hors des 4 exceptions nommées à la Règle 31'],
      };
    } else {
      nextQuestions.push(tree.nodes[3].question);
    }
  } else if (otcAppropriate === false) {
    path.push(makeStep('n4b_schedule1_eval', tree.nodes[4].question, schedule1Evaluation));
    if (schedule1Evaluation === true) {
      reachedVaccinationGate = true;
    } else if (schedule1Evaluation === false) {
      return {
        treeId: 'regle-31',
        rule: 'Règle 31',
        status: 'non-claimable',
        outcomeCode: 'non_admissible',
        coverageRegime: tree.coverageRegime,
        zeroTariffIfNonBillable: true,
        payableWithoutPrescription: true,
        path,
        nextQuestions: [],
        rationale: 'L’évaluation ne concerne pas un médicament d’annexe I et aucun traitement d’annexe II/III/hors annexe nommé ne s’applique : non admissible (service assuré tarifé à 0 $).',
        conditionsToVerify: [...tree.compactSteps],
        exclusions: ['Absence de besoin d’évaluation d’un médicament d’annexe I'],
      };
    } else {
      nextQuestions.push(tree.nodes[4].question);
    }
  } else {
    nextQuestions.push(tree.nodes[2].question);
    if (namedInRegle31 === null) nextQuestions.push(tree.nodes[3].question);
    if (schedule1Evaluation === null) nextQuestions.push(tree.nodes[4].question);
  }

  if (reachedVaccinationGate) {
    path.push(makeStep('n5_vaccination', tree.nodes[5].question, isVaccination));
    if (isVaccination === false && goodProfessional === true && excluded6241 === false) {
      return {
        treeId: 'regle-31',
        rule: 'Règle 31',
        status: 'potentially-claimable',
        outcomeCode: 'admissible_r31',
        coverageRegime: tree.coverageRegime,
        zeroTariffIfNonBillable: true,
        payableWithoutPrescription: true,
        matchedException: matchedException?.label ?? null,
        path,
        nextQuestions: [],
        rationale: `Évaluation admissible à la facturation sous la Règle 31${matchedException ? ` (${matchedException.label}${matchedException.limitNote ? ` — ${matchedException.limitNote}` : ''})` : ''}, qu’il y ait ou non prescription.`,
        conditionsToVerify: [
          ...(matchedException?.limitNote ? [matchedException.limitNote] : []),
          'Collecte de données complète et contexte préventif consignés au dossier',
          'Couverture universelle applicable',
        ],
        exclusions: [...tree.nonCumulation],
      };
    }
    if (isVaccination === null) nextQuestions.push(tree.nodes[5].question);
  } else if (isVaccination === null) {
    nextQuestions.push(tree.nodes[5].question);
  }

  return {
    treeId: 'regle-31',
    rule: 'Règle 31',
    status: 'verify-criteria',
    outcomeCode: 'verification_requise',
    coverageRegime: tree.coverageRegime,
    zeroTariffIfNonBillable: true,
    payableWithoutPrescription: true,
    matchedException: matchedException?.label ?? null,
    path,
    nextQuestions,
    rationale: 'Vérifier au comptoir les étapes restantes de l’arbre décisionnel Règle 31.',
    conditionsToVerify: nextQuestions.length ? [...nextQuestions] : [...tree.compactSteps],
    exclusions: [...tree.nonCumulation],
  };
}

/**
 * Évalue le schéma combiné « Du patient à l’entente — Règles 38, 32 et 10 » (p. 72).
 */
export function evaluateChronic383210Tree(facts = {}) {
  const tree = PL67_DECISION_TREES['chronique-38-32-10'];
  const path = [];
  const nextQuestions = [];

  const diagnosedChronic = typeof facts.diagnosedChronic === 'boolean' ? facts.diagnosedChronic : null;
  path.push(makeStep('n0_chronic_diagnosed', tree.nodes[0].question, diagnosedChronic));
  if (diagnosedChronic === false) {
    return {
      treeId: 'chronique-38-32-10',
      rule: 'Règle 38 / Règle 32 / Règle 10',
      status: 'non-claimable',
      outcomeCode: 'non_applicable_chronic',
      applicableRules: [],
      combinableRules: [],
      forbiddenCombinations: [],
      coverageByRule: {},
      pecEligible: false,
      fallbackToTrackA: false,
      path,
      nextQuestions: [],
      rationale: 'Aucune maladie chronique diagnostiquée documentée : l’arbre chronique (Règles 38, 32 et 10) ne s’applique pas.',
      conditionsToVerify: ['Vérifier si une condition aiguë (Règle 30) ou préventive (Règle 31) s’applique'],
      exclusions: [],
    };
  }
  if (diagnosedChronic === null) nextQuestions.push(tree.nodes[0].question);

  const surveillanceDetectsNeed = typeof facts.surveillanceDetectsNeed === 'boolean'
    ? facts.surveillanceDetectsNeed
    : (typeof facts.interventionNeeded === 'boolean' ? facts.interventionNeeded : null);
  path.push(makeStep('n1_surveillance_need', tree.nodes[1].question, surveillanceDetectsNeed));

  const matchedField = facts.chronicFieldId
    ? REGLE_32_TARGETED_CHRONIC_FIELDS.find((f) => foldText(f.id) === foldText(facts.chronicFieldId)) ?? null
    : null;
  const specializedHfClinic = typeof facts.followedBySpecializedHfClinic === 'boolean'
    ? facts.followedBySpecializedHfClinic
    : null;

  let inR32List = typeof facts.inR32List === 'boolean'
    ? facts.inR32List
    : (matchedField ? true : null);
  if (specializedHfClinic === true) {
    inR32List = false;
  } else if (matchedField?.id === 'insuffisance-cardiaque-coronarienne' && specializedHfClinic === null && facts.inR32List === undefined) {
    inR32List = null;
  }

  const targetReached = typeof facts.targetReached === 'boolean' ? facts.targetReached : null;
  const patientAcceptsPec = typeof facts.patientAcceptsPec === 'boolean' ? facts.patientAcceptsPec : null;

  // Voie B : Prise en charge (Règle 32)
  let pecEligible = null; // true | false | null
  let fallbackToTrackA = false;
  let pecExclusionReason = '';

  path.push(makeStep('nB1_in_r32_list', tree.nodes[2].question, inR32List));
  if (matchedField?.id === 'insuffisance-cardiaque-coronarienne' && specializedHfClinic === null) {
    nextQuestions.push('Le patient est-il suivi en clinique spécialisée d’insuffisance cardiaque (si oui, Règle 32 non admissible)?');
  }
  if (inR32List === false) {
    pecEligible = false;
    fallbackToTrackA = true;
    pecExclusionReason = specializedHfClinic === true
      ? 'Patient suivi en clinique spécialisée d’insuffisance cardiaque : Règle 32 non admissible (retour Voie A).'
      : 'Maladie chronique hors des 11 champs ciblés de la Règle 32 (retour Voie A).';
  } else if (inR32List === true) {
    path.push(makeStep('nB2_target_reached', tree.nodes[3].question, targetReached));
    if (targetReached === true) {
      pecEligible = false;
      fallbackToTrackA = true;
      pecExclusionReason = 'Cible thérapeutique déjà atteinte : la PEC Règle 32 ne peut pas débuter (retour Voie A).';
    } else if (targetReached === false) {
      path.push(makeStep('nB3_patient_accepts_pec', tree.nodes[4].question, patientAcceptsPec));
      if (patientAcceptsPec === false) {
        pecEligible = false;
        fallbackToTrackA = true;
        pecExclusionReason = 'Le patient refuse la prise en charge (PEC) : Règle 32 non applicable (retour Voie A).';
      } else if (patientAcceptsPec === true) {
        pecEligible = diagnosedChronic === true;
      } else {
        nextQuestions.push(tree.nodes[4].question);
      }
    } else {
      nextQuestions.push(tree.nodes[3].question);
    }
  } else if (!(matchedField?.id === 'insuffisance-cardiaque-coronarienne' && specializedHfClinic === null)) {
    nextQuestions.push(tree.nodes[2].question);
  }

  // Voie A : Intervention thérapeutique (Règle 38 / Règle 10 / Référence)
  const interventionNeeded = typeof facts.interventionNeeded === 'boolean' ? facts.interventionNeeded : null;
  const actionType = typeof facts.actionType === 'string' ? foldText(facts.actionType) : null;
  const matched6241 = findExclusion6241(facts.exclusionId);
  const excluded6241 = typeof facts.excluded6241 === 'boolean'
    ? facts.excluded6241
    : (matched6241 ? true : null);
  const nonPayableModificationType = facts.nonPayableModificationType === true;
  const opinionForRgamInitiation = typeof facts.opinionForRgamInitiation === 'boolean'
    ? facts.opinionForRgamInitiation
    : null;

  let trackARule = null;
  let trackAEligible = null; // true | false | null
  let trackAReason = '';

  path.push(makeStep('nA_intervention_needed', tree.nodes[5].question, interventionNeeded));
  if (interventionNeeded === false) {
    trackAEligible = false;
    trackAReason = 'Aucune modification ni ajout thérapeutique requis : surveillance professionnelle usuelle incluse dans l’exécution.';
  } else if (interventionNeeded === true) {
    if (actionType === 'modification' || actionType === 'suspension') {
      if (nonPayableModificationType) {
        trackAEligible = false;
        trackAReason = 'Ajustement de forme, voie, quantité, répartition d’une même dose quotidienne ou reprise après suspension : non payable selon la Règle 38.';
      } else {
        trackARule = 'Règle 38';
        trackAEligible = diagnosedChronic === true;
        trackAReason = 'Modification/suspension thérapeutique avec justification clinique documentée admissible (Règle 38 — RGAM, 1 seul paiement même si multi-ingrédients).';
      }
    } else if (actionType === 'prescription') {
      if (excluded6241 === true) {
        trackAEligible = false;
        trackAReason = 'Condition exclue à l’article 6.2.4.1 de la Liste des médicaments : prescription autonome non admissible (service assuré tarifé à 0 $).';
      } else if (excluded6241 === false) {
        trackARule = 'Règle 38';
        trackAEligible = diagnosedChronic === true;
        trackAReason = 'Prescription autonome pour maladie chronique diagnostiquée (faible risque à court terme, hors Liste 6.2.4.1) admissible (Règle 38 — couverture universelle).';
      } else {
        trackARule = 'Règle 38';
        trackAEligible = null;
        trackAReason = 'Confirmer que la condition visée n’est pas exclue à l’article 6.2.4.1 de la Liste des médicaments (si exclue, service tarifé à 0 $).';
        nextQuestions.push('La condition visée par la prescription autonome est-elle exclue à l’article 6.2.4.1 de la Liste des médicaments?');
      }
    } else if (actionType === 'opinion') {
      if (opinionForRgamInitiation === false) {
        trackAEligible = false;
        trackAReason = 'L’opinion ne vise pas l’amorce d’au moins un médicament prescrit assuré RGAM pour optimiser une condition diagnostiquée.';
      } else if (opinionForRgamInitiation === true) {
        trackARule = 'Règle 10';
        trackAEligible = diagnosedChronic === true;
        trackAReason = 'Opinion pharmaceutique écrite propre au patient visant l’amorce d’un médicament RGAM pour optimiser une condition diagnostiquée admissible (Règle 10 — assurance médicaments).';
      } else {
        trackARule = 'Règle 10';
        trackAEligible = null;
        trackAReason = 'Confirmer que l’opinion pharmaceutique vise l’amorce d’au moins un médicament prescrit assuré RGAM pour optimiser une condition diagnostiquée.';
        nextQuestions.push('L’opinion pharmaceutique vise-t-elle l’amorce d’au moins un médicament prescrit assuré RGAM pour optimiser une condition diagnostiquée?');
      }
    } else if (actionType === 'referral' || actionType === 'reference') {
      trackAEligible = false;
      trackAReason = 'Référence au médecin de famille ou à un autre professionnel (non facturée sous Règle 38 ou Règle 10).';
    } else {
      nextQuestions.push('Quelle conduite s’applique en Voie A : modification/prescription (Règle 38), opinion amorce RGAM (Règle 10) ou référence?');
    }
  } else {
    nextQuestions.push(tree.nodes[5].question);
  }

  const applicableRules = [];
  const coverageByRule = {};
  if (trackAEligible === true && trackARule) {
    applicableRules.push(trackARule);
    if (trackARule === 'Règle 38') {
      coverageByRule['Règle 38'] = actionType === 'prescription' ? 'couverture-universelle' : 'rgam';
    } else if (trackARule === 'Règle 10') {
      coverageByRule['Règle 10'] = 'assurance-medicaments';
    }
  }
  if (pecEligible === true) {
    applicableRules.push('Règle 32');
    coverageByRule['Règle 32'] = 'couverture-universelle';
  }

  const combinableRules = [];
  if (pecEligible === true && trackAEligible === true && trackARule) {
    combinableRules.push(['Règle 32', trackARule]);
  }
  const forbiddenCombinations = [
    'Règle 38 (prescription autonome maladie chronique) et Règle 10 (opinion sur l’amorce) ne sont pas cumulables pour la même amorce.',
    'Les autres actes cliniques réalisés dans le cadre d’une PEC (Règle 32) sont inclus dans la Règle 32, sauf la Règle 38 et la Règle 10.',
  ];

  let status = 'verify-criteria';
  if (applicableRules.length > 0) status = 'potentially-claimable';
  else if (pecEligible === false && trackAEligible === false && nextQuestions.length === 0) status = 'non-claimable';

  const primaryRule = applicableRules[0] || (trackARule ?? 'Règle 32');
  const rationaleParts = [trackAReason, pecExclusionReason].filter(Boolean);
  if (pecEligible === true) {
    rationaleParts.push(`Prise en charge Règle 32 admissible${matchedField ? ` (${matchedField.label})` : ''} (couverture universelle, max 2 suivis/12 mois).`);
  }

  return {
    treeId: 'chronique-38-32-10',
    rule: primaryRule,
    status,
    outcomeCode: applicableRules.length
      ? applicableRules.map((r) => foldText(r).replace(/\s+/g, '_')).join('+')
      : (status === 'non-claimable' ? 'non_admissible_ou_surveillance' : 'verification_requise'),
    applicableRules,
    combinableRules,
    forbiddenCombinations,
    coverageByRule,
    pecEligible: pecEligible === true,
    fallbackToTrackA,
    matchedChronicField: matchedField?.label ?? null,
    path,
    nextQuestions,
    rationale: rationaleParts.join(' ') || 'Évaluer en parallèle la Voie A (Règle 38 / Règle 10 / Référence) et la Voie B (PEC Règle 32).',
    conditionsToVerify: [
      ...(nextQuestions.length ? nextQuestions : []),
      'Justification clinique complète consignée au dossier (risque inspection RAMQ)',
      'Tests réalisés dans le cadre d’une PEC = frais accessoires non facturables (sauf prélèvements sanguins par infirmière)',
    ],
    exclusions: forbiddenCombinations,
  };
}

/**
 * Évalue l'arbre décisionnel « Règle 38 – Volet cessation » (p. 106).
 */
export function evaluateRegle38CessationTree(facts = {}) {
  const tree = PL67_DECISION_TREES['regle-38-cessation'];
  const path = [];
  const nextQuestions = [];

  const pharmacistInitiative = typeof facts.pharmacistInitiative === 'boolean' ? facts.pharmacistInitiative : null;
  const activeAlreadyStarted = typeof facts.activeAlreadyStarted === 'boolean' ? facts.activeAlreadyStarted : null;
  const clinicalJustification = typeof facts.clinicalJustification === 'boolean' ? facts.clinicalJustification : null;
  const followsBillableAct = typeof facts.followsBillableActR30R31R37R38 === 'boolean'
    ? facts.followsBillableActR30R31R37R38
    : null;

  let fileMaintenanceException = typeof facts.fileMaintenanceException === 'boolean'
    ? facts.fileMaintenanceException
    : null;
  if (fileMaintenanceException === null) {
    if (facts.unservedAntibioticNegTestWithin7d === true || facts.unservedControlledSubstanceWithin90d === true) {
      fileMaintenanceException = true;
    } else if (facts.unservedAntibioticNegTestWithin7d === false && facts.unservedControlledSubstanceWithin90d === false) {
      fileMaintenanceException = false;
    }
  }

  path.push(makeStep('n1_pharmacist_initiative', tree.nodes[0].question, pharmacistInitiative));
  if (pharmacistInitiative === false) {
    return {
      treeId: 'regle-38-cessation',
      rule: 'Règle 38',
      status: 'non-claimable',
      outcomeCode: 'non_admissible',
      coverageRegime: tree.coverageRegime,
      path,
      nextQuestions: [],
      rationale: 'Le traitement a déjà été cessé par un autre professionnel : cessation non admissible à la facturation.',
      conditionsToVerify: [...tree.compactSteps],
      exclusions: ['Cessation initiée par un autre professionnel avant le pharmacien'],
    };
  }
  if (pharmacistInitiative === null) nextQuestions.push(tree.nodes[0].question);

  path.push(makeStep('n2_active_started', tree.nodes[1].question, activeAlreadyStarted));
  if (activeAlreadyStarted === false) {
    path.push(makeStep('n3b_file_maintenance_exception', tree.nodes[2].question, fileMaintenanceException));
    if (fileMaintenanceException === true) {
      if (pharmacistInitiative === true) {
        return {
          treeId: 'regle-38-cessation',
          rule: 'Règle 38',
          status: 'potentially-claimable',
          outcomeCode: 'admissible_r38_cessation',
          coverageRegime: tree.coverageRegime,
          path,
          nextQuestions: [],
          rationale: 'Cessation de tenue de dossier admissible (Règle 38) en vertu d’une des 2 exceptions prévues (antibiotique jamais servi après test négatif ≤ 7 jours, ou substance désignée jamais servie ≤ 90 jours).',
          conditionsToVerify: [
            'Confirmer les délais exacts (≤ 7 jours antibiotique test négatif ou ≤ 90 jours substance désignée)',
            'Consigner la justification clinique au dossier pharmacie',
          ],
          exclusions: [...tree.nonCumulation],
        };
      }
    } else if (fileMaintenanceException === false) {
      return {
        treeId: 'regle-38-cessation',
        rule: 'Règle 38',
        status: 'non-claimable',
        outcomeCode: 'non_admissible',
        coverageRegime: tree.coverageRegime,
        path,
        nextQuestions: [],
        rationale: 'Cessation pour tenue de dossier ne visant aucune des 2 exceptions prévues (antibiotique test négatif ≤ 7 j ou substance désignée jamais servie ≤ 90 j) : non admissible à la facturation.',
        conditionsToVerify: [...tree.compactSteps],
        exclusions: ['Tenue de dossier hors des 2 exceptions prévues à la Règle 38'],
      };
    } else {
      nextQuestions.push(tree.nodes[2].question);
    }
  } else if (activeAlreadyStarted === true) {
    path.push(makeStep('n3a_clinical_justification', tree.nodes[3].question, clinicalJustification));
    if (clinicalJustification === false) {
      return {
        treeId: 'regle-38-cessation',
        rule: 'Règle 38',
        status: 'non-claimable',
        outcomeCode: 'non_admissible',
        coverageRegime: tree.coverageRegime,
        path,
        nextQuestions: [],
        rationale: 'Cessation sans justification clinique : non admissible à la facturation.',
        conditionsToVerify: [...tree.compactSteps],
        exclusions: ['Absence de justification clinique'],
      };
    }
    if (clinicalJustification === null) nextQuestions.push(tree.nodes[3].question);

    if (clinicalJustification !== false) {
      path.push(makeStep('n4_follows_billable_act', tree.nodes[4].question, followsBillableAct));
      if (followsBillableAct === true) {
        return {
          treeId: 'regle-38-cessation',
          rule: 'Règle 38',
          status: 'non-claimable',
          outcomeCode: 'non_admissible',
          coverageRegime: tree.coverageRegime,
          path,
          nextQuestions: [],
          rationale: 'Cessation effectuée à la suite d’un acte facturable selon les Règles 30, 31, 37 ou 38 : cessation non admissible à une facturation séparée.',
          conditionsToVerify: [...tree.compactSteps],
          exclusions: [...tree.nonCumulation],
        };
      }
      if (followsBillableAct === false && pharmacistInitiative === true && clinicalJustification === true) {
        return {
          treeId: 'regle-38-cessation',
          rule: 'Règle 38',
          status: 'potentially-claimable',
          outcomeCode: 'admissible_r38_cessation',
          coverageRegime: tree.coverageRegime,
          path,
          nextQuestions: [],
          rationale: 'Cessation autonome d’un traitement actif cliniquement justifiée (à l’initiative du pharmacien, sans acte R30/31/37/38 concomitant) admissible à la facturation (Règle 38).',
          conditionsToVerify: [
            'Consigner la justification clinique au dossier (copie RAMQ sur demande)',
            'Un seul paiement même si le médicament comporte plus d’un principe actif',
          ],
          exclusions: [...tree.nonCumulation],
        };
      }
      if (followsBillableAct === null) nextQuestions.push(tree.nodes[4].question);
    }
  } else {
    nextQuestions.push(tree.nodes[1].question);
  }

  return {
    treeId: 'regle-38-cessation',
    rule: 'Règle 38',
    status: 'verify-criteria',
    outcomeCode: 'verification_requise',
    coverageRegime: tree.coverageRegime,
    path,
    nextQuestions,
    rationale: 'Vérifier au comptoir les portes restantes de l’arbre décisionnel Règle 38 – Volet cessation.',
    conditionsToVerify: nextQuestions.length ? [...nextQuestions] : [...tree.compactSteps],
    exclusions: [...tree.nonCumulation],
  };
}

/**
 * Construit un résumé compact des arbres décisionnels pertinents pour ancrer les invites IA
 * sans enfler la fenêtre de contexte (1 à 2 arbres maximum, zéro PII, aucune date ISO).
 */
export function buildCompactDecisionTreeGuidance(ruleCodes = []) {
  const tokens = (Array.isArray(ruleCodes) ? ruleCodes : [ruleCodes])
    .map((v) => foldText(v))
    .filter(Boolean);

  const pickedIds = [];
  const addId = (id) => {
    if (id && PL67_DECISION_TREES[id] && !pickedIds.includes(id)) pickedIds.push(id);
  };

  for (const tok of tokens) {
    if (tok === 'regle-30' || /\b30\b/.test(tok)) addId('regle-30');
    else if (tok === 'regle-31' || /\b31\b/.test(tok)) addId('regle-31');
    else if (tok === 'regle-38-cessation' || tok.includes('cessation')) addId('regle-38-cessation');
    else if (tok === 'chronique-38-32-10' || /\b(10|32|38)\b/.test(tok)) addId('chronique-38-32-10');
  }

  return pickedIds.slice(0, 2).map((id) => {
    const tree = PL67_DECISION_TREES[id];
    const base = {
      id: tree.id,
      title: tree.title,
      rules: [...tree.rules],
      coverageRegime: tree.coverageRegime,
      steps: [...tree.compactSteps],
      nonCumulation: [...tree.nonCumulation],
      insuredZeroTariffNote: PL67_BILLING_PRINCIPLES.insuredZeroTariffRule,
    };
    if (id === 'regle-30') {
      base.namedExceptions17 = REGLE_30_NAMED_OTC_EXCEPTIONS.map((e) => e.label);
      base.exclusions6241 = LISTE_6_2_4_1_EXCLUSIONS.map((e) => e.label);
    } else if (id === 'regle-31') {
      base.namedExceptions4 = REGLE_31_NAMED_OTC_EXCEPTIONS.map((e) => (
        e.limitNote ? `${e.label} (${e.limitNote})` : e.label
      ));
      base.exclusions6241 = LISTE_6_2_4_1_EXCLUSIONS.map((e) => e.label);
    } else if (id === 'chronique-38-32-10') {
      base.targetedFields11 = REGLE_32_TARGETED_CHRONIC_FIELDS.map((f) => (
        f.exclusionCondition ? `${f.label} [${f.exclusionCondition}]` : f.label
      ));
    }
    return base;
  });
}

export const AQPP_DECISION_TREES = PL67_DECISION_TREES;
