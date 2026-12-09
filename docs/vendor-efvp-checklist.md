# Vendor and EFVP checklist — Cloudflare public plane

Status: checklist for the owner/privacy officer and counsel. Empty boxes mean **unresolved**. A checked
box in this file is not legal approval and is not evidence that a contract or assessment exists.

## Processing inventory

- [ ] Confirm the legal operator/controller and the RPRP (name/title/contact).
- [ ] Confirm the purposes: public directory, pharmacy enrollment/review, encrypted relay, abuse
      protection, operational audit.
- [ ] Confirm categories of personal information: registration contact/identity claims, optional coarse
      geolocation, representative/authority evidence, terms acceptance, routing metadata, operator
      review evidence, logs.
- [ ] Confirm no central clinical data, private key, staff password or clinical session (noting the
      ephemeral 24-hour zero-knowledge ciphertext drop box in D1 `remote_vault_blobs`
      `kind='public_inbox'`, deleted immediately upon ECDH-PoP retrieval by the pharmacy or purged at
      24 hours).
- [ ] Confirm retention per category, including backups, logs and CI/build artifacts. Today: undefined /
      platform setting unknown.

## Vendors and locations

- [ ] Cloudflare: plan, account owner, Workers/Pages/D1/Durable Objects/Email Routing, data location
      option, exact processing locations, subprocessor list, contract/DPA.
- [ ] GitHub: repository visibility, Actions logs, artifact retention, who can read them.
- [ ] Email: `info@pharmasoins.ca` routing destination, mailbox provider, access list, no clinical use.
- [ ] Any voice/SMS provider: not configured in this slice; do not add without a separate assessment.
- [ ] Domain/DNS registrar and any tunnel/tunnel provider.

## EFVP / Loi 25 analysis (outside-Québec transfers)

- [ ] Describe the data flow (`docs/cloudflare-data-flow.md`) and validate it against the deployed
      configuration.
- [ ] Assess sensitivity, volume, use, retention and access.
- [ ] Assess the possibility that data is processed outside Québec and the resulting risks.
- [ ] Identify mitigation: minimization, encryption in transit/at rest, access control, TTL, redaction,
      no third-party analytics.
- [ ] Record residual risk and whether the transfer is acceptable.
- [ ] Decide whether a privacy impact assessment must be updated before real-patient activation.
- [ ] Record the decision, date, owner and review date.

## Loi 25 art. 17 — EFVP : transferts hors Québec des fournisseurs d’IA

Loi 25 (art. 17) exige que toute communication de renseignements personnels hors Québec soit
évaluée avant la communication, documentée, et que la sensibilité des données, la finalité, les
mesures de protection et le risque résiduel soient pris en compte. Les cases vides restent
**non résolues** ; ce tableau n’est ni une autorisation, ni une certification.

Statut par défaut du projet : seules des requêtes **texte pré-filtrées** sont permises avec les clés
gérées par le projet ; l’analyse **vision (captures d’écran) est désactivée** sur ces clés, car les
images ne sont pas nettoyées au-delà des métadonnées EXIF (réencodage canvas côté appareil). La
vision n’est permise qu’en **BYOK** avec attestation manuelle de rognage/masquage (nom, DDN,
NAM/RAMQ, adresse, téléphone).

| Fournisseur (`provider`) | Juridiction / traitement | Garantie ZDR (*zero data retention*) | Usage prévu | Vision | Risque résiduel documenté |
| --- | --- | --- | --- | --- | --- |
| `opencode-go` | À confirmer (endpoints hors Québec/Canada) | Aucune garantie formelle déclarée | Texte par défaut / secours (clé gérée par le projet) | Désactivée | Noms non détectés en texte libre ; rétention fournisseur non garantie |
| `groq` | États-Unis | Aucune garantie formelle déclarée | Texte de secours | Désactivée | Noms non détectés en texte libre ; rétention non garantie |
| `zai` | À confirmer (hors Québec/Canada) | Aucune garantie formelle déclarée | Texte de secours | Désactivée | Noms non détectés en texte libre ; juridiction à documenter |
| `openrouter` | Selon la route choisie (souvent États-Unis) | Option de routage **ZDR strict** à activer et vérifier | BYOK texte ; option BYOK vision | BYOK + attestation de rognage | Le routage ZDR doit être confirmé par la pharmacie ; fournisseur aval variable |
| `openai` | États-Unis | À vérifier selon le contrat/plan | BYOK texte et vision | BYOK + attestation de rognage | Rétention/abus à configurer ; transfert hors Canada |
| `gemini` (Google) | États-Unis / régions Google | À vérifier selon le plan payant | BYOK texte et vision | BYOK + attestation de rognage | Conditions de traitement Google à documenter |
| `anthropic` | États-Unis | À vérifier selon le contrat | BYOK texte et vision | BYOK + attestation de rognage | Rétention à configurer ; transfert hors Canada |

Points à consigner pour chaque fournisseur avant activation :

- [ ] Base légale et finalité de la communication (assistance clinique au pharmacien, jamais décision automatisée).
- [ ] Catégories transmises : uniquement du texte filtré ; aucune image sauf BYOK avec attestation.
- [ ] Sensibilité, volume, fréquence et durée de conservation chez le fournisseur (ZDR ou non).
- [ ] Mesures : minimisation, filtrage des identifiants structurés, TLS, clés contrôlées par la pharmacie en BYOK.
- [ ] Risque résiduel : noms de personnes non détectés dans le texte libre ; métadonnées EXIF seules retirées des images.
- [ ] Mention explicite dans la politique de confidentialité (`site/documents.html#confidentialite`, section 10).
- [ ] Décision, date, responsable et date de révision.

## Security review inputs

- [ ] Threat model the public Worker, D1, Durable Objects, Pages service binding, GitHub Actions and
      operator token.
- [ ] Verify rate limits use only platform-authenticated client identity.
- [ ] Verify no secret/PHI in logs, URLs, build previews, PR/fork builds or error responses.
- [ ] Verify revocation/replacement races and D1/DO authority split.
- [ ] Verify expiry-before-read and one-time response consumption.
- [ ] Verify backup/restore and deletion limitations are documented, not overclaimed.
- [ ] Independent security/privacy/clinical review signed off.

## Contract and professional questions

- [ ] Determine whether the service is a technology service only; do not claim it is a clinical service.
- [ ] Confirm pharmacy professional obligations, recordkeeping, identity verification and emergency
      routing.
- [ ] Confirm whether LRSSS or another regime applies and obtain counsel's opinion.
- [ ] Confirm mandatory-law carve-outs and the enforceability of the participation conditions.
- [ ] Confirm insurance, liability and the legal entity status (do not invent them).

## Real-patient launch gate

All of the following must be true and recorded by the owner, not by a config boolean:

1. Legal operator/RPRP identified.
2. EFVP completed, including outside-Québec processing.
3. Processor contracts and locations recorded.
4. LRSSS/professional opinion obtained.
5. Retention, backup and deletion schedule approved.
6. Access/correction/portability procedure and accountable owner in place.
7. Incident response and private register in place.
8. Independent security, privacy and clinical review complete.
9. Participation conditions validated by Québec counsel and versioned.
10. Explicit owner authorization to collect real patient data.

Until then: synthetic/demo only; `realPatientReady:false`.
