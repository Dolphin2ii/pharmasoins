// Immutable public terms payload served by the Worker and referenced by the registration form.
// The hash is computed from the exact object below; changing any wording changes the hash and makes
// older acceptances stale by construction. This operational version states the applicable law
// (Québec) and does not claim certification or statutory compliance.
import { canonicalJson, sha256Hex } from '../../clinical/shared/envelope.mjs';

export const TERMS_VERSION = '2026-12-04-v1';
export const TERMS_STATUS = 'active';

const BODY = Object.freeze({
  version: TERMS_VERSION,
  status: TERMS_STATUS,
  language: 'fr-CA',
  title: 'Conditions de participation des pharmacies',
  legalReview: {
    state: 'operational-v1',
    note: 'Version opérationnelle en vigueur (droit applicable : Québec, Loi 25 et C.c.Q. arts. 1437, 1474, 1475 et 1476).',
  },
  nature: [
    'PharmaSoins est un service technique de transmission et de découverte. Il ne fournit pas de soins, ne donne aucun avis médical, ne pose pas de diagnostic et ne remplace ni le jugement d’un pharmacien ni les obligations professionnelles de la pharmacie.',
    'Le service est complémentaire et non urgent. Il n’offre aucun délai de transmission, de réponse ou de prise en charge garanti, et aucune disponibilité continue (aucun SLA).',
    'La pharmacie doit conserver un processus téléphonique ou un autre moyen indépendant pour les patients qui ne peuvent pas ou ne veulent pas utiliser le service.',
  ],
  receipt: [
    'Un accusé technique (HTTP 202, sauvegarde locale ou message « envoyé ») ne prouve pas que la pharmacie a reçu la demande ni qu’un membre du personnel l’a lue.',
    'La réception par le système de la pharmacie, la lecture par le personnel, l’assignation à un pharmacien et la révision clinique sont des états distincts.',
    'Si le lien avec la pharmacie est interrompu, le patient doit être orienté vers le téléphone de la pharmacie. Aucune file d’attente centrale indéfinie ni aucun repli clinique central n’est promis.',
  ],
  encryption: [
    'Les enveloppes de demande et de réponse sont chiffrées entre le navigateur et le connecteur de la pharmacie : le texte des enveloppes est chiffré de bout en bout, mais la plateforme ne garantit pas un chiffrement de bout en bout du service complet. La plateforme relaie du texte chiffré et voit des métadonnées d’acheminement.',
    'La plateforme distribue la clé publique et le code JavaScript public : un poste central compromis pourrait techniquement substituer une clé ou lire le contenu avant chiffrement. Les clés privées et les dossiers cliniques restent contrôlés par la pharmacie.',
    'Le chiffrement ne protège pas contre un poste de pharmacie compromis, un navigateur compromis ou une erreur de destination.',
  ],
  privacy: [
    'La pharmacie demeure responsable du traitement des dossiers patients qu’elle contrôle et des décisions cliniques. La plateforme agit comme intermédiaire technique et ne reçoit pas les réponses cliniques, les mots de passe du personnel ni les sessions cliniques.',
    'Une assistance par intelligence artificielle (IA) peut faciliter certaines étapes du parcours : pour le patient, en générant des questions cliniques ciblées pendant la saisie du formulaire; pour l’équipe de la pharmacie ou du laboratoire, en préparant, structurant et traduisant les résumés cliniques vers la langue du tableau de bord. Seuls des éléments cliniques dé-identifiés (motif de consultation, symptômes, réponses structurées) peuvent être transmis à l’IA. Les renseignements personnels identifiants — nom complet, numéro RAMQ, date de naissance, numéro de téléphone, adresse courriel et adresse domiciliaire — ne doivent jamais entrer dans l’IA. L’IA ne sert jamais à poser un diagnostic : le pharmacien conserve l’entière responsabilité clinique.',
    'Le coffre-fort de la pharmacie — chiffré, installé sans déploiement lourd et contrôlé par la pharmacie — ne conserve aucune donnée de santé de patient sur les serveurs centraux de la plateforme.',
    'Les renseignements d’inscription et les métadonnées opérationnelles sont traités par la plateforme et ses fournisseurs d’hébergement. Les questions relatives à la vie privée doivent être adressées à info@pharmasoins.ca; il ne faut jamais envoyer de renseignements de santé personnels (PHI) par courriel.',
    'La pharmacie et la plateforme doivent documenter une entente de confidentialité et une évaluation des facteurs relatifs à la vie privée (EFVP), y compris pour tout traitement hors Québec. Une case à cocher ne remplace ni ces documents, ni les décisions cliniques de la pharmacie.',
  ],
  responsibilities: [
    'La pharmacie confirme que la personne qui accepte est un représentant autorisé à l’engager et que les renseignements fournis sont exacts.',
    'La pharmacie maintient ses obligations professionnelles (notamment celles de l’Ordre des pharmaciens du Québec), ses règles de conservation, sa vérification d’identité, ses procédures d’incident et un moyen de secours téléphonique.',
    'La pharmacie ne doit pas utiliser le service pour des situations urgentes : les urgences relèvent du 911, et les conseils non urgents peuvent passer par Info-Santé 811 ou la pharmacie.',
  ],
  mandatoryLaw: [
    'Aucune clause de ces conditions ne vise à exclure ou limiter une responsabilité que la loi applicable interdit d’exclure ou de limiter, notamment en cas de préjudice corporel ou moral, de faute intentionnelle ou de faute lourde, ni à priver une personne d’un droit impératif.',
    'Les articles 1437, 1474, 1475 et 1476 du Code civil du Québec, ainsi que toute autre règle impérative applicable, encadrent ces conditions et ne peuvent être écartés.',
  ],
  acceptance: [
    'L’acceptation doit être un geste explicite, non précoché, lié à la version et à l’empreinte SHA-256 exactes présentées, et horodatée par le serveur.',
    'Les versions antérieures ne sont pas remplacées silencieusement : une acceptation antérieure reste attachée à sa version et à son empreinte, et ne vaut pas pour la version courante.',
    'La pharmacie peut révoquer son acceptation ou mettre fin au service en tout temps, sans préavis, par les moyens de contact indiqués.',
  ],
});

function digestOf(payload) {
  return sha256Hex(canonicalJson(payload));
}

export function termsBody() {
  return JSON.parse(JSON.stringify(BODY));
}

export async function currentTerms() {
  const body = termsBody();
  return { ...body, hash: await digestOf(body) };
}

export function termsVersion() {
  return TERMS_VERSION;
}

/** Validate an acceptance object against the server's current immutable payload. Never trust a
 * client-provided hash or a stale version: the exact presented version is read from the server. */
export async function validateAcceptance(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('terms-acceptance-required');
  if (input.accepted !== true) throw new Error('terms-acceptance-required');
  if (input.version !== TERMS_VERSION) throw new Error('terms-version-stale');
  if (typeof input.representative !== 'string' || !input.representative.trim()) {
    throw new Error('terms-representative-required');
  }
  if (input.declaredAuthority !== true) throw new Error('terms-authority-required');
  if (input.fallbackAcknowledged !== true) throw new Error('terms-fallback-acknowledgement-required');
  if (input.hash !== undefined && input.hash !== await digestOf(BODY)) throw new Error('terms-hash-mismatch');
  return {
    termsVersion: TERMS_VERSION,
    termsHash: await digestOf(BODY),
    termsStatus: TERMS_STATUS,
    representative: input.representative.replace(/\s+/g, ' ').trim().slice(0, 160),
    declaredAuthority: 'representative-declared',
    fallbackAcknowledged: true,
  };
}
