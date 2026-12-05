import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AQPP_DISCLAIMER,
  AQPP_CLAIMABILITY_RULES,
  matchAqppClaimabilityRules,
} from '../clinical/shared/aqpp-claimability-data.mjs';

/**
 * Règles that must be represented in the AQPP claimability reference data.
 * These cover the clinical situations in the trajectory scope.
 */
const REQUIRED_RULES = [10, 30, 31, 32, 33, 35, 36, 37, 38, 40, 41, 42, 44];

/** Matches "Règle 30", "Regle 30", "rule 30", "Règle n° 30", "Règle #30". */
const RULE_TEXT_PATTERN = /(?:r[èe]gle|regle|rule)\s*(?:n[°o]\s*)?#?\s*(\d{1,3})/gi;

/** Keys that may legitimately carry a rule number. */
const RULE_NUMBER_KEYS = /^(?:id|ids|rule|ruleid|rule_id|regle|regleid|regle_id|number|num|numero|reference|ref)$/i;
const RULE_NUMBER_STRING_KEYS = /^(?:id|ids|rule|ruleid|rule_id|regle|regleid|regle_id|number|num|numero)$/i;

const rulesList = Array.isArray(AQPP_CLAIMABILITY_RULES)
  ? AQPP_CLAIMABILITY_RULES
  : Object.values(AQPP_CLAIMABILITY_RULES ?? {});

function collectStrings(value, out = []) {
  if (value === null || value === undefined) return out;
  if (typeof value === 'string') {
    out.push(value);
    return out;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    out.push(String(value));
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
    return out;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value)) collectStrings(item, out);
    return out;
  }
  return out;
}

function collectKeys(value, out = []) {
  if (value === null || value === undefined || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
    return out;
  }
  for (const [key, item] of Object.entries(value)) {
    out.push(key);
    collectKeys(item, out);
  }
  return out;
}

/** Extracts every rule number attached to an arbitrary match/rule entry. */
function ruleNumbersOf(entry) {
  const numbers = new Set();

  for (const text of collectStrings(entry)) {
    const pattern = new RegExp(RULE_TEXT_PATTERN.source, 'gi');
    let match;
    while ((match = pattern.exec(text)) !== null) {
      numbers.add(Number(match[1]));
    }
  }

  const stack = [entry];
  const seen = new Set();
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === null || typeof current !== 'object' || seen.has(current)) continue;
    seen.add(current);

    if (Array.isArray(current)) {
      stack.push(...current);
      continue;
    }

    for (const [key, value] of Object.entries(current)) {
      if (typeof value === 'number' && RULE_NUMBER_KEYS.test(key)) {
        numbers.add(value);
      }
      if (typeof value === 'string' && RULE_NUMBER_STRING_KEYS.test(key)) {
        const digits = value.match(/(\d{1,3})/);
        if (digits) numbers.add(Number(digits[1]));
      }
      if (value !== null && typeof value === 'object') stack.push(value);
    }
  }

  return numbers;
}

/** Normalises whatever matchAqppClaimabilityRules returns into an array. */
function toMatches(result) {
  if (Array.isArray(result)) return result;
  if (result && typeof result === 'object') {
    for (const key of ['matches', 'results', 'ranked', 'rules']) {
      if (Array.isArray(result[key])) return result[key];
    }
  }
  return [];
}

function unionRuleNumbers(matches) {
  const union = new Set();
  for (const match of matches) {
    for (const number of ruleNumbersOf(match)) union.add(number);
  }
  return union;
}

/** Calls the matcher, tolerating an optional second argument (code). */
function matchAny(payload, codes = []) {
  for (const code of [undefined, ...codes]) {
    const matches = toMatches(matchAqppClaimabilityRules(payload, code));
    if (matches.length > 0) return matches;
  }
  return [];
}

function describeEntry(entry) {
  try {
    const text = JSON.stringify(entry);
    return text.length > 400 ? `${text.slice(0, 400)}…` : text;
  } catch {
    return String(entry);
  }
}

test('AQPP_CLAIMABILITY_RULES couvre les règles 10, 30-33, 35-38, 40-42, 44 et est gelé', () => {
  assert.ok(
    Array.isArray(AQPP_CLAIMABILITY_RULES),
    'AQPP_CLAIMABILITY_RULES doit être exporté sous forme de tableau',
  );
  assert.ok(
    rulesList.length >= REQUIRED_RULES.length,
    `AQPP_CLAIMABILITY_RULES doit contenir au moins ${REQUIRED_RULES.length} règles, reçu ${rulesList.length}`,
  );

  const covered = new Set();
  for (const rule of rulesList) {
    for (const number of ruleNumbersOf(rule)) covered.add(number);
  }

  const missing = REQUIRED_RULES.filter((number) => !covered.has(number));
  assert.deepEqual(
    missing,
    [],
    `Règles AQPP manquantes dans AQPP_CLAIMABILITY_RULES: ${missing.join(', ')}`,
  );

  assert.equal(
    Object.isFrozen(AQPP_CLAIMABILITY_RULES),
    true,
    'AQPP_CLAIMABILITY_RULES doit être gelé (Object.freeze) pour éviter toute mutation accidentelle',
  );
});

test('AQPP_DISCLAIMER mentionne la vérification pharmacien et la non-transmission automatique à la RAMQ', () => {
  assert.equal(typeof AQPP_DISCLAIMER, 'string', 'AQPP_DISCLAIMER doit être une chaîne exportée');

  const text = AQPP_DISCLAIMER.trim();
  assert.ok(text.length > 0, 'AQPP_DISCLAIMER ne doit pas être vide');
  assert.match(text, /pharmacien/i, 'AQPP_DISCLAIMER doit mentionner le pharmacien (vérification humaine)');
  assert.match(text, /RAMQ/, 'AQPP_DISCLAIMER doit mentionner la RAMQ');
  assert.ok(
    /(?:pas|non|jamais|aucun|sans|manuel)/i.test(text),
    'AQPP_DISCLAIMER doit indiquer en français une transmission non automatique (pas / non / manuel) à la RAMQ',
  );
});

test('matchAqppClaimabilityRules classe la Règle 30 en premier pour un mal de gorge fébrile (pharyngite)', () => {
  const matches = matchAny(
    { motif: 'Mal de gorge intense et fièvre', category: 'consultation' },
    ['pharyngitis'],
  );

  assert.ok(
    matches.length > 0,
    'matchAqppClaimabilityRules doit retourner au moins une règle pour pharyngitis / mal de gorge fébrile',
  );

  const [top] = matches;
  assert.ok(
    ruleNumbersOf(top).has(30),
    `La première correspondance doit être la Règle 30, reçu: ${describeEntry(top)}`,
  );
});

test('matchAqppClaimabilityRules classe la Règle 42 en premier pour la vaccination et jamais la Règle 31', () => {
  const matches = matchAny(
    { motif: 'Vaccination antigrippale et mise à jour vaccins', category: 'vaccination' },
    ['vaccination'],
  );

  assert.ok(
    matches.length > 0,
    'matchAqppClaimabilityRules doit retourner au moins une règle pour une vaccination',
  );

  const [top] = matches;
  const topNumbers = ruleNumbersOf(top);

  assert.ok(
    topNumbers.has(42),
    `La première correspondance doit être la Règle 42, reçu: ${describeEntry(top)}`,
  );
  assert.ok(
    !topNumbers.has(31),
    `La Règle 31 ne doit JAMAIS être classée première pour une vaccination, reçu: ${describeEntry(top)}`,
  );
});

test('HTA / diabète correspond à la Règle 32 ou à la Règle 38', () => {
  const matches = matchAny(
    { motif: 'HTA et diabète de type 2', category: 'consultation' },
    ['hta-diabete', 'diabete', 'hta'],
  );

  assert.ok(
    matches.length > 0,
    'matchAqppClaimabilityRules doit retourner au moins une règle pour HTA / diabète',
  );

  const numbers = unionRuleNumbers(matches);
  assert.ok(
    numbers.has(32) || numbers.has(38),
    `HTA / diabète doit correspondre à la Règle 32 ou 38, reçu: ${[...numbers].join(', ')}`,
  );
});

test('Une prolongation correspond à la Règle 35', () => {
  const matches = matchAny(
    { motif: 'Prolongation d’ordonnance', category: 'consultation' },
    ['prolongation', 'prolongation-ordonnance'],
  );

  assert.ok(
    matches.length > 0,
    'matchAqppClaimabilityRules doit retourner au moins une règle pour une prolongation',
  );

  const numbers = unionRuleNumbers(matches);
  assert.ok(
    numbers.has(35),
    `Une prolongation doit correspondre à la Règle 35, reçu: ${[...numbers].join(', ')}`,
  );
});

test('Mal des transports et alopécie esthétique exposent un statut non admissible ou l’exclusion Liste 6.2.4.1 / Règle 31', () => {
  const cases = [
    {
      label: 'mal des transports',
      payload: { motif: 'Mal des transports', category: 'prescription' },
      codes: ['mal-des-transports', 'mal_des_transports'],
    },
    {
      label: 'alopécie esthétique',
      payload: { motif: 'Alopécie esthétique', category: 'prescription' },
      codes: ['alopecie', 'alopecie-esthetique'],
    },
  ];

  for (const { label, payload, codes } of cases) {
    const matches = matchAny(payload, codes);

    // Aucune règle claimable retournée: le cas est de facto non admissible.
    if (matches.length === 0) continue;

    const text = collectStrings(matches).join(' | ');
    const numbers = unionRuleNumbers(matches);
    const nonClaimable =
      /liste\s*6\.2\.4\.1/i.test(text) ||
      /(?:non\s*admissible|non\s*remboursable|non\s*couvert|non\s*claimable|exclu|exclusion|sans\s*couverture)/i.test(text);

    assert.ok(
      nonClaimable || numbers.has(31),
      `${label} doit exposer un statut non admissible ou l’exclusion Liste 6.2.4.1 / Règle 31, reçu: ${text.slice(0, 400)}`,
    );
  }
});

test('Aucune fuite de données personnelles dans les correspondances retournées', () => {
  const results = [
    matchAqppClaimabilityRules(
      { motif: 'Mal de gorge intense et fièvre', category: 'consultation' },
      'pharyngitis',
    ),
    matchAqppClaimabilityRules(
      { motif: 'Vaccination antigrippale et mise à jour vaccins', category: 'vaccination' },
      'vaccination',
    ),
    matchAqppClaimabilityRules({ motif: 'HTA et diabète de type 2', category: 'consultation' }),
    matchAqppClaimabilityRules({ motif: 'Prolongation d’ordonnance', category: 'consultation' }),
  ];

  const emailPattern = /[\w.+-]+@[\w-]+\.[\w.-]+/;
  const longDigitsPattern = /\d{10,}/;
  const formattedPhonePattern = /\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/;
  const isoDatePattern = /\b\d{4}-\d{2}-\d{2}\b/;
  const piiKeyPattern =
    /^(?:patient(?:name|nom|prenom|firstname|lastname)|nom|prenom|name|firstname|lastname|phone|telephone|tel|courriel|email|dob|dateofbirth|date_naissance|birthdate|nas)$/i;

  for (const result of results) {
    const matches = toMatches(result);

    for (const text of collectStrings(matches)) {
      assert.ok(!emailPattern.test(text), `Courriel potentiel détecté dans une correspondance: ${text}`);
      assert.ok(!longDigitsPattern.test(text), `Séquence de chiffres type téléphone/identifiant détectée: ${text}`);
      assert.ok(!formattedPhonePattern.test(text), `Téléphone potentiel détecté dans une correspondance: ${text}`);
      assert.ok(!isoDatePattern.test(text), `Date de naissance potentielle (ISO) détectée: ${text}`);
    }

    for (const key of collectKeys(matches)) {
      assert.ok(
        !piiKeyPattern.test(key),
        `Clé ressemblant à un identifiant patient présente dans les correspondances: ${key}`,
      );
    }

    for (const number of unionRuleNumbers(matches)) {
      assert.ok(
        Number.isInteger(number) && number >= 1 && number <= 999,
        `Numéro de règle inattendu (identifier suspect): ${number}`,
      );
    }
  }
});
