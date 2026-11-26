// Staff-only labels for the selected-case overview. Kept out of the boot catalog so
// staff-i18n.js stays under its 64 KiB bound.
export const STAFF_PL67 = {
  fr: {
    overview: {
      title: 'Dossier — prochaine action',
      responsibility: 'Responsabilité',
      ownerPharmacist: 'Pharmacien ou pharmacienne', ownerNone: 'Aucune action en attente',
      codeUnassigned: 'Aucun pharmacien assigné : prendre le dossier.', codeReview: 'Revue professionnelle à faire.',
      codeFollowUp: 'Suivi à traiter.', codeMonitor: 'Aucune action immédiate; dossier surveillé.',
      codeClosed: 'Dossier fermé; aucune action.',
      callback: 'État du rappel',
      callbackNeeded: 'Rappel nécessaire', callbackAttempted: 'Tentative consignée', callbackReached: 'Patient rejoint',
      callbackScheduled: 'Rappel planifié', callbackFollowUp: 'Suivi planifié', callbackNotPlanned: 'Aucun rappel planifié',
      callbackNone: 'Aucun rappel demandé', attempts: 'tentatives',
      missing: 'Information manquante', missingNone: 'Aucune lacune signalée.',
      nextAction: 'Prochaine action', nextActionHint: 'Une seule étape, dans vos mots. Jamais un statut de couverture ou de facturation.',
      nextActionSave: 'Enregistrer la prochaine action', nextActionSaved: 'Prochaine action enregistrée.',
      nextActionRequired: 'Écrivez la prochaine action.', role: 'Seul un pharmacien peut modifier la prochaine action.',
      noClaim: 'Aucun statut de demande ou d’admissibilité n’est déduit de l’état du dossier.',
      patientReason: 'Motif indiqué par le patient', patientReasonUnspecified: 'À préciser',
      intents: {
        symptoms: 'Symptômes ou condition commune', prevention: 'Prévention', 'chronic-followup': 'Suivi de maladie chronique',
        renewal: 'Renouvellement', 'adverse-effect': 'Effet indésirable', administration: 'Administration',
        other: 'Autre', unknown: 'Je ne sais pas',
      },
    },
  },
  en: {
    overview: {
      title: 'Case — next action',
      responsibility: 'Responsibility',
      ownerPharmacist: 'Pharmacist', ownerNone: 'No action waiting',
      codeUnassigned: 'No pharmacist assigned: take the case.', codeReview: 'Professional review pending.',
      codeFollowUp: 'Follow-up to handle.', codeMonitor: 'No immediate action; case monitored.',
      codeClosed: 'Case closed; no action.',
      callback: 'Callback state',
      callbackNeeded: 'Callback needed', callbackAttempted: 'Attempt recorded', callbackReached: 'Patient reached',
      callbackScheduled: 'Callback scheduled', callbackFollowUp: 'Follow-up planned', callbackNotPlanned: 'No callback planned',
      callbackNone: 'No callback requested', attempts: 'attempts',
      missing: 'Missing information', missingNone: 'No gap recorded.',
      nextAction: 'Next action', nextActionHint: 'One step, in your own words. Never a coverage or billing status.',
      nextActionSave: 'Save next action', nextActionSaved: 'Next action saved.',
      nextActionRequired: 'Write the next action.', role: 'Only a pharmacist can change the next action.',
      noClaim: 'No claim or eligibility status is inferred from the case state.',
      patientReason: 'Patient-reported reason', patientReasonUnspecified: 'To be specified',
      intents: {
        symptoms: 'Symptoms or common condition', prevention: 'Prevention', 'chronic-followup': 'Chronic disease follow-up',
        renewal: 'Renewal', 'adverse-effect': 'Adverse effect', administration: 'Administration',
        other: 'Other', unknown: 'I do not know',
      },
    },
  },
};
