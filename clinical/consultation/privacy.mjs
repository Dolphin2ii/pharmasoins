// Privacy matcher shared by the provider-output scanner and the transcript redactor. One normalizer
// is applied everywhere: NFKC, lower case, diacritics stripped, zero-width/format characters removed.
// Matching is separator-insensitive for digits and token-based for words, so reformatted values
// (12/04/1985, 12 avril 1985, (514) 555-0123, １６８) are still recognised while ordinary text such
// as "Depuis 12 heures" or "J'ai 40 ans" is not.
import { PRIVATE_FIELDS } from './schema.mjs';

const MARKS = /\p{M}/gu;
const FORMAT = /\p{Cf}/gu;

// Month names after the same normalization (lower case, no diacritics). Numeric month forms are
// covered by the digit permutations.
const MONTH_NUMBERS = new Map(Object.entries({
  janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
  gennaio: 1, febbraio: 2, aprile: 4, maggio: 5, giugno: 6, luglio: 7, settembre: 9, ottobre: 10, dicembre: 12,
  ιανουαριος: 1, φεβρουαριος: 2, μαρτιος: 3, απριλιος: 4, μαιος: 5, ιουνιος: 6, ιουλιος: 7, αυγουστος: 8, σεπτεμβριος: 9, οκτωβριος: 10, νοεμβριος: 11, δεκεμβριος: 12,
}));

// Produces the normalized text plus a map from each normalized character to the original code-unit
// index, so a match found in the normalized view can be cut out of the original string.
function normalizedView(value) {
  const source = String(value ?? '');
  let text = '';
  const map = [];
  let index = 0;
  for (const character of source) {
    const piece = character.normalize('NFKC').toLowerCase().normalize('NFD')
      .replace(MARKS, '').replace(FORMAT, '');
    for (const output of piece) {
      text += output;
      map.push(index);
    }
    index += character.length;
  }
  map.push(source.length);
  return { source, text, map };
}

const TOKEN = /\p{L}[\p{L}\p{N}]*|\p{N}+(?:[.,]\p{N}+)?/gu;
const DIGIT_RUN = /\d(?:[\d\s().+\-/]*\d)?/gu;
const NUMERIC = /\d+(?:[.,]\d+)?/gu;
const DATE_WINDOW = 3;

function tokensOf(text) {
  const list = [];
  for (const match of text.matchAll(TOKEN)) {
    list.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  }
  return list;
}

function digitRunsOf(text) {
  const runs = [];
  for (const match of text.matchAll(DIGIT_RUN)) {
    const digits = match[0].replace(/\D/gu, '');
    if (digits) runs.push({ digits, start: match.index, end: match.index + match[0].length });
  }
  return runs;
}

function wordsOf(text) {
  return text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

function numberMatcher(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return { kind: 'number', value: number };
}

function dateMatcher(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value).trim());
  if (!match) return null;
  const [, year, month, day] = match;
  const shortYear = year.slice(2);
  const shapes = new Set([
    `${year}${month}${day}`, `${day}${month}${year}`, `${month}${day}${year}`,
    `${shortYear}${month}${day}`, `${day}${month}${shortYear}`, `${month}${day}${shortYear}`,
  ]);
  return {
    kind: 'date', shapes,
    day: Number(day), month: Number(month), year: Number(year), shortYear: Number(shortYear),
  };
}

function phoneMatcher(value) {
  const digits = String(value).replace(/\D/gu, '');
  if (digits.length < 7) return null;
  return { kind: 'phone', digits, last7: digits.slice(-7) };
}

// Function words and address noise are not distinctive enough to identify anyone on their own.
const STOPWORDS = new Set([
  'de', 'la', 'le', 'les', 'du', 'des', 'et', 'est', 'un', 'une', 'aux', 'sur', 'sous', 'chez',
  'rue', 'av', 'app', 'apt', 'chemin', 'ch', 'boul', 'boulevard', 'nord', 'sud', 'ouest',
  'the', 'of', 'and', 'is', 'at', 'in', 'on', 'to', 'for', 'with', 'street', 'road', 'avenue',
  'apartment', 'suite', 'unit', 'east', 'west', 'north', 'south', 'drive', 'lane', 'way',
]);

// One matcher per value: a separator-insensitive code (RAMQ, health number, postal code), a
// digits-only contact, or the distinctive tokens of the free text. Multi-token values keep every
// token of four characters or more that is not a function/address word, so a partial mention such
// as "pénicilline" or "amélie coté" is still identifying.
function textMatcher(value) {
  const normalized = normalizedView(value).text;
  const words = wordsOf(normalized);
  if (!words.length) return null;
  const compact = words.join('');
  const hasLetter = /\p{L}/u.test(compact);
  const hasDigit = /\p{N}/u.test(compact);
  if (words.length === 1 && hasLetter && hasDigit && compact.length <= 24) {
    return { kind: 'code', code: compact };
  }
  if (!hasLetter && compact.length >= 7) {
    return { kind: 'phone', digits: compact, last7: compact.slice(-7) };
  }
  if (words.length === 1) {
    return words[0].length >= 2 ? { kind: 'text', words: [words[0]] } : null;
  }
  const distinctive = [...new Set(words.filter((word) => word.length >= 4 && !STOPWORDS.has(word)))];
  return distinctive.length ? { kind: 'text', words: distinctive } : null;
}

function escapeRegExp(character) {
  return character.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

// Enum codes and booleans are not identifying (sex, pregnant, breastfeeding); phone values must be
// phone-length; a bare 2-digit phone is not a matcher.
export function buildPrivateMatchers(privateAnswers = {}) {
  const matchers = [];
  for (const [field, value] of Object.entries(privateAnswers ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    const definition = PRIVATE_FIELDS[field];
    if (!definition || definition.kind === 'enum') continue;
    if (typeof value === 'boolean') continue;
    let matcher = null;
    if (definition.kind === 'number') matcher = numberMatcher(value);
    else if (field === 'dateOfBirth') matcher = dateMatcher(value);
    else if (field === 'phone' || field === 'phoneAlt') matcher = phoneMatcher(value);
    else matcher = textMatcher(value);
    if (matcher) matchers.push(matcher);
  }
  return matchers;
}

function sameMultiset(left, right) {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function dateWindowSpans(tokens, matcher) {
  const candidates = [];
  for (const token of tokens) {
    const month = MONTH_NUMBERS.get(token.text);
    if (month !== undefined) {
      candidates.push({ value: month, start: token.start, end: token.end });
      continue;
    }
    if (/^\d{1,4}$/.test(token.text)) {
      candidates.push({ value: Number(token.text), start: token.start, end: token.end });
    }
  }
  const full = [matcher.day, matcher.month, matcher.year].sort((a, b) => a - b);
  const short = [matcher.day, matcher.month, matcher.shortYear].sort((a, b) => a - b);
  const spans = [];
  for (let index = 0; index + DATE_WINDOW <= candidates.length; index += 1) {
    const window = candidates.slice(index, index + DATE_WINDOW);
    const values = window.map((entry) => entry.value).sort((a, b) => a - b);
    if (sameMultiset(values, full) || sameMultiset(values, short)) {
      spans.push([window[0].start, window[window.length - 1].end]);
    }
  }
  return spans;
}

function spansFor(matcher, view) {
  if (matcher.kind === 'code') {
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}])${[...matcher.code].map(escapeRegExp).join('[^\\p{L}\\p{N}]*')}(?![\\p{L}\\p{N}])`,
      'gu',
    );
    return [...view.text.matchAll(pattern)].map((match) => [match.index, match.index + match[0].length]);
  }
  if (matcher.kind === 'phone') {
    return digitRunsOf(view.text)
      .filter((run) => run.digits.includes(matcher.digits)
        || (run.digits.length >= 7 && run.digits.endsWith(matcher.last7)))
      .map((run) => [run.start, run.end]);
  }
  if (matcher.kind === 'date') {
    const spans = [];
    for (const run of digitRunsOf(view.text)) {
      if (matcher.shapes.has(run.digits)) spans.push([run.start, run.end]);
    }
    spans.push(...dateWindowSpans(view.tokens, matcher));
    return spans;
  }
  if (matcher.kind === 'number') {
    const spans = [];
    for (const match of view.text.matchAll(NUMERIC)) {
      const value = Number(match[0].replace(',', '.'));
      if (Math.abs(value - matcher.value) < 1e-9) spans.push([match.index, match.index + match[0].length]);
    }
    return spans;
  }
  // Free text: whole tokens only, never inside a word. Any distinctive token of the value is
  // enough to identify a partial mention.
  const spans = [];
  for (const token of view.tokens) {
    if (matcher.words.includes(token.text)) spans.push([token.start, token.end]);
  }
  return spans;
}

function viewOf(text) {
  const view = normalizedView(text);
  view.tokens = tokensOf(view.text);
  return view;
}

export function textMatchesPrivate(text, matchers = []) {
  if (!matchers.length) return false;
  const view = viewOf(text);
  return matchers.some((matcher) => spansFor(matcher, view).length > 0);
}

export function redactPrivate(text, matchers = []) {
  if (!matchers.length) return String(text ?? '');
  const view = viewOf(text);
  const mapped = [];
  for (const matcher of matchers) {
    for (const [start, end] of spansFor(matcher, view)) {
      if (end <= start) continue;
      let from = view.map[start];
      let to = view.map[end];
      // Keep the removal span tidy for formatted numbers: (514) 555-0123 and +1 514 ...
      while (from > 0 && (view.source[from - 1] === '(' || (view.source[from - 1] === '+' && matcher.kind === 'phone'))) from -= 1;
      while (to < view.source.length && view.source[to] === ')') to += 1;
      mapped.push([from, to]);
    }
  }
  if (!mapped.length) return view.source;
  mapped.sort((a, b) => a[0] - b[0]);
  let output = '';
  let cursor = 0;
  for (const [start, end] of mapped) {
    if (end <= cursor) continue;
    if (start > cursor) output += view.source.slice(cursor, start);
    output += '[retiré]';
    cursor = end;
  }
  return output + view.source.slice(cursor);
}
