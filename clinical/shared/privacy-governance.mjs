// Shared Law 25 / LRSSS / LCCJTI governance constants. Zero dependencies so the site, the local
// server, the remote-vault API, and tests all verify the exact same bilateral compliance text.
export const PRIVACY_OFFICER_EMAIL = 'confidentialite@pharmasoins.ca';
export const PRIVACY_OFFICER_TITLE_FR = 'Responsable de la protection des renseignements personnels (RPRP) — Pharmacien';
export const PRIVACY_OFFICER_TITLE_EN = 'Privacy Officer (RPRP) — Pharmacist';
export const PATIENT_CONSENT_VERSION = '2026-12-loi25-rgam-v1';

export const PHARMASOINS_COUNTERSIGNER = Object.freeze({
  party: 'Pharmasoins (pharmasoins.ca)',
  roleFr: PRIVACY_OFFICER_TITLE_FR,
  roleEn: PRIVACY_OFFICER_TITLE_EN,
  contact: PRIVACY_OFFICER_EMAIL,
  jurisdiction: 'Québec (Montréal · ca-montreal-1)',
  legalBasisFr: 'Signature électronique bilatérale conforme à la LCCJTI (RLRQ, c. C-1.1, art. 39–40) et au C.c.Q. (art. 2827)',
  legalBasisEn: 'Bilateral electronic signature under Quebec LCCJTI (CQLR c. C-1.1, ss. 39–40) and C.C.Q. (art. 2827)',
});

export const ART77_MANDATE_VERSION = '2026-12-29-v3';
export const ART77_MANDATE_CANONICAL_TEXT = [
  'PHARMASOINS — ENTENTE BILATÉRALE DE CONFORMITÉ ET DE GOUVERNANCE (LOI 25 / LRSSS ART. 77 / LCCJTI)',
  'Version : 2026-12-29-v3 | Parties : (1) La pharmacie signataire (propriétaire / RPRP) et (2) Pharmasoins (pharmasoins.ca, RPRP : confidentialite@pharmasoins.ca, hébergement Québec ca-montreal-1). Logiciel libre GNU GPLv3 fourni « tel quel » (AS-IS, SANS GARANTIE).',
  '1. Acceptation préalable obligatoire : les services faisant transiter des enveloppes chiffrées via pharmasoins.ca (relais QR en ligne <= 24 h et accès à distance chiffré) ainsi que les connexions directes externes (IA CQL Canada, SMS externe) demeurent verrouillés tant que le pharmacien propriétaire ou RPRP n’a pas signé électroniquement la présente entente. Le mode local strict (dossier local chiffré + code QR hors ligne PSV1: + IA locale) demeure utilisable en tout temps sans transit serveur.',
  '2. Services zéro-connaissance hébergés au Québec (pharmasoins.ca · ca-montreal-1) : lorsqu’activés par la pharmacie après signature, le relais QR en ligne (public-inbox, supprimé à la réception ou au plus tard après 24 h) et le miroir d’accès à distance chiffrent les données sur l’appareil avant transmission (ECDH P-256 / AES-256-GCM / PBKDF2 600 000 itérations). Pharmasoins s’engage à maintenir l’hébergement au Québec (ca-montreal-1), à ne conserver aucune clé de déchiffrement, à ne journaliser aucun renseignement de santé personnel et à notifier sans délai tout incident de confidentialité via confidentialite@pharmasoins.ca (Loi 25 art. 3.5–3.8 / art. 18.3, LRSSS art. 77).',
  '3. Fournisseurs directs externes (BYOK — contrats à 2 parties) : pour l’IA souveraine (Canada Quant Labs Inc., direct.api.cql.ca/v1, Colombie-Britannique, ZDR 0 jour) ou les SMS génériques sans donnée patient (Pingram, ClickSend, VoIP.ms, Telnyx), la pharmacie contracte directement avec chaque fournisseur choisi, active les garanties de résidence canadienne et n’y transmet aucun identifiant direct patient.',
  '4. Mode Référence publique et auto-hébergement : le mode démo sur pharmasoins.ca est réservé aux requêtes dénominalisées (pare-feu client actif). La pharmacie peut aussi auto-héberger le code GNU GPLv3 sur sa propre infrastructure sans dépendre de pharmasoins.ca.',
  '5. Obligations du propriétaire / RPRP de la pharmacie : la pharmacie demeure responsable de ses dossiers locaux, de son EFVP (art. 106 et 78 LRSSS / art. 17 Loi 25, incluant tout transfert hors Québec), de son registre PST (art. 107 LRSSS), de son registre des communications externes (art. 265 LRSSS) et de son registre des incidents.',
  '6. Avertissements cliniques et droit impératif : Pharmasoins n’est pas certifié PST/TGV par Santé Québec (realPatientReady: false), ne pose aucun diagnostic et ne remplace ni le jugement du pharmacien ni le 911 / Info-Santé 811. Les règles d’ordre public du Code civil du Québec (art. 1437, 1474–1476) demeurent pleinement applicables.',
  '7. Contresignature électronique bilatérale (LCCJTI art. 39–40 / C.c.Q. art. 2827) : la signature du pharmacien propriétaire / RPRP (nom, titre, cases explicites non précochées, horodatage et empreinte SHA-256) et la contresignature électronique permanente de Pharmasoins (pharmasoins.ca — RPRP · confidentialite@pharmasoins.ca, accompagnée d’un reçu serveur horodaté et scellé par HMAC-SHA256 à l’activation) lient les deux parties pour la version exacte présentée et sont conservées au journal d’audit (révocables en tout temps).',
].join('\n');
export const ART77_MANDATE_SHA256 = 'ecfe9710d85c7c10624bd7c13542f519bdae31312de444e4ad9d7740df51d11a';
export const COMPLIANCE_TERMS_VERSION = '2026-12-04-v1';
