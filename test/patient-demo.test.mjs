import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { STEPS, NOTICE, NARRATIVE_LIMIT, createState, transition, patientSummary, followupQuestions, validateNarrative, canConfirm, mount } from '../site/patient-demo.js';

function reviewState() {
  let state = createState();
  for (const step of STEPS) {
    state = transition(state, { type: 'select', value: step.id === 'narrative' ? 'omitted' : step.options[0][0] });
    if (step.followup && !step.followup.when) state = transition(state, { type: 'detail', value: step.followup.options[0][0] });
    state = transition(state, { type: 'next' });
  }
  assert.equal(state.step, STEPS.length);
  return state;
}
function consent(state) {
  return transition(transition(state, { type: 'consent', key: 'reviewed', value: true }), { type: 'consent', key: 'callback', value: true });
}

test('structured domains remain separate, bounded to 12 stages including review', () => {
  assert.equal(STEPS.length + 1, 12);
  for (const id of ['narrative', 'onset', 'symptoms', 'severity', 'treatments', 'allergies', 'otc', 'actions', 'expectations', 'orientation']) assert.ok(STEPS.some(step => step.id === id));
  let state = createState();
  assert.equal(transition(state, { type: 'next' }), state);
  assert.equal(transition(state, { type: 'select', value: '<patient data>' }), state);
  state = reviewState();
  assert.equal(canConfirm(state), false);
  assert.equal(transition(state, { type: 'confirm' }), state);
  state = consent(state);
  assert.equal(canConfirm(state), true);
  state = transition(state, { type: 'confirm' });
  assert.equal(state.complete, true);
  assert.equal(transition(state, { type: 'back' }), state);
  assert.deepEqual(transition(state, { type: 'reset' }), createState());
});

test('narrative validates length and controls, preserves ordinary text and hostile markup verbatim', () => {
  for (const value of ['', 'a'.repeat(NARRATIVE_LIMIT), 'Éruption fictive.\nJe m’inquiète.\tSuite.', '<img src=x onerror=alert(1)>']) assert.equal(validateNarrative(value), true);
  for (const value of ['a'.repeat(NARRATIVE_LIMIT + 1), 'a\u0000b', '\u001b', '\u007f', '\u0085', '\u202e', '\u2066', null, 123]) assert.equal(validateNarrative(value), false);
  let state = transition(createState(), { type: 'select', value: 'written' });
  assert.equal(transition(state, { type: 'next' }), state);
  assert.equal(transition(state, { type: 'narrative', value: '\u0000' }), state);
  state = transition(state, { type: 'narrative', value: '   ' });
  assert.equal(transition(state, { type: 'next' }), state);
  state = transition(state, { type: 'narrative', value: '<img src=x onerror=alert(1)>' });
  assert.equal(patientSummary(state)[0].value, '<img src=x onerror=alert(1)>');
  assert.equal(transition(state, { type: 'next' }).step, 1);
  state = transition(state, { type: 'select', value: 'refused' });
  assert.equal(state.answers.narrativeText, undefined);
});

test('every correction including narrative resets both confirmations and returns to review', () => {
  let state = transition(consent(reviewState()), { type: 'edit', index: 0 });
  assert.equal(state.reviewed, false);
  assert.equal(state.callback, false);
  state = transition(state, { type: 'select', value: 'written' });
  state = transition(state, { type: 'narrative', value: 'Scénario inventé : gêne depuis hier.' });
  assert.equal(state.reviewed, false);
  assert.equal(state.callback, false);
  state = transition(state, { type: 'next' });
  assert.equal(state.step, STEPS.length);
  assert.equal(canConfirm(state), false);
  state = transition(consent(state), { type: 'back' });
  assert.equal(state.reviewed, false);
  assert.equal(state.callback, false);
});

test('unknown, refused, missing and reported absence remain distinct in summary and followups', () => {
  const state = createState();
  state.answers.treatments = 'unknown';
  state.answers.allergies = 'refused';
  state.answers.otc = 'none-reported';
  const rows = patientSummary(state);
  assert.equal(rows.find(row => row.id === 'treatments').value, 'Ne sait pas');
  assert.equal(rows.find(row => row.id === 'allergies').value, 'Préfère ne pas répondre');
  assert.match(rows.find(row => row.id === 'otc').value, /Aucun autre produit.*à vérifier/);
  assert.equal(rows.find(row => row.id === 'symptoms').value, 'Non renseigné');
  assert.ok(followupQuestions(state).some(text => /inconnu; vérifier sans supposer/.test(text)));
  assert.ok(followupQuestions(state).some(text => /réponse refusée/.test(text)));
  assert.ok(followupQuestions(state).some(text => /non renseigné/.test(text)));
  assert.ok(followupQuestions(state).some(text => /Non recueillis.*groupe d’âge.*antécédents.*grossesse ou allaitement.*aucune réponse négative/.test(text)));
  assert.ok(followupQuestions(state).some(text => /Liste non exhaustive/.test(text)));
});

test('back during an edit preserves edit mode and next returns directly to review', () => {
  let state = transition(consent(reviewState()), { type: 'edit', index: 4 });
  state = transition(state, { type: 'back' });
  assert.equal(state.step, 3);
  assert.equal(state.editing, true);
  assert.equal(state.reviewed, false);
  assert.equal(state.callback, false);
  state = transition(state, { type: 'next' });
  assert.equal(state.step, STEPS.length);
  assert.equal(state.editing, false);
});

test('uncertain or missing orientation cannot select or confirm a fictional slot', () => {
  const orientation = STEPS.findIndex(step => step.id === 'orientation');
  const slot = STEPS.findIndex(step => step.id === 'slot');
  for (const value of ['unknown', 'refused', undefined]) {
    let state = reviewState();
    state.answers.slot = 'demo-am';
    state = transition(state, { type: 'edit', index: orientation });
    if (value) {
      state = transition(state, { type: 'select', value });
      assert.equal(state.answers.slot, 'no-slot');
    } else delete state.answers.orientation;
    assert.ok(followupQuestions(state).some(text => text.startsWith('Pertinence et orientation :')));
    state = { ...state, step: slot };
    assert.equal(transition(state, { type: 'select', value: 'demo-am' }), state);
    assert.equal(transition(state, { type: 'select', value: 'demo-pm' }), state);
    const forged = { ...state, step: STEPS.length, reviewed: true, callback: true, answers: { ...state.answers, slot: 'demo-am' } };
    assert.equal(canConfirm(forged), false);
    assert.equal(transition(forged, { type: 'confirm' }), forged);
    state = transition(state, { type: 'select', value: 'no-slot' });
    state = { ...state, step: STEPS.length, reviewed: true, callback: true };
    assert.equal(canConfirm(state), Boolean(value));
  }
  let state = { ...reviewState(), step: slot };
  state = transition(state, { type: 'select', value: 'demo-am' });
  assert.equal(state.answers.slot, 'demo-am');
});

test('progressive details require an answer including unknown/refused and discard stale branch data', () => {
  let state = transition(reviewState(), { type: 'edit', index: STEPS.findIndex(step => step.id === 'treatments') });
  state = transition(state, { type: 'select', value: 'change' });
  assert.equal(transition(state, { type: 'next' }), state);
  assert.equal(transition(state, { type: 'detail', value: 'untrusted' }), state);
  state = transition(state, { type: 'detail', value: 'unknown' });
  assert.match(patientSummary(state).find(row => row.id === 'treatments').value, /Ne sait pas/);
  assert.equal(transition(state, { type: 'next' }).step, STEPS.length);
  state = transition(state, { type: 'select', value: 'none-reported' });
  assert.equal(state.answers.change, undefined);
  assert.doesNotMatch(patientSummary(state).find(row => row.id === 'treatments').value, /Changement récent/);
});

test('hostile narrative is rendered as text nodes, not parsed markup', () => {
  // Minimal DOM exercises the real review renderer without a browser dependency.
  class Node {
    constructor(tag) { this.tag = tag; this.children = []; this.listeners = {}; this.dataset = {}; this.classList = { add() {} }; }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren() { this.children = []; }
    setAttribute(key, value) { this.attributes ??= {}; this.attributes[key] = value; }
    addEventListener(type, fn) { const prior = this.listeners[type]; this.listeners[type] = () => { prior?.(); fn(); }; }
    focus() {}
    querySelector() { return this.all().find(node => node.dataset.next !== undefined || node.dataset.confirm !== undefined); }
    querySelectorAll(selector) { return this.all().filter(node => selector.includes('.choice') && node.className === 'choice'); }
    all() { return this.children.flatMap(node => [node, ...node.all()]); }
  }
  const previous = globalThis.document;
  globalThis.document = { createElement: tag => new Node(tag) };
  try {
    const root = new Node('section');
    mount(root);
    const click = text => root.all().find(node => node.tag === 'button' && node.textContent === text).listeners.click();
    click('Ajouter un récit d’exemple');
    const field = root.all().find(node => node.tag === 'textarea');
    const errorText = 'Écrivez un récit d’exemple ou choisissez « Continuer sans récit ».';
    assert.equal(field.attributes['aria-invalid'], 'true');
    assert.ok(root.all().some(node => node.textContent === errorText));
    field.value = '   ';
    field.listeners.input();
    assert.equal(field.attributes['aria-invalid'], 'true');
    assert.ok(root.all().some(node => node.textContent === errorText));
    assert.equal(root.querySelector().disabled, true);
    const hostile = '<img src=x onerror=alert(1)> & <script>alert(1)</script>';
    field.value = hostile;
    field.listeners.input();
    click('Continuer');
    for (const step of STEPS.slice(1)) {
      click(step.options[0][1]);
      if (step.followup && !step.followup.when) click(step.followup.options[0][1]);
      click('Continuer');
    }
    assert.ok(root.all().some(node => node.tag === 'dd' && node.textContent === hostile));
    assert.equal(root.all().some(node => ['img', 'script'].includes(node.tag)), false);
    for (const value of ['Ne sait pas', 'Préfère ne pas répondre']) {
      root.all().find(node => node.tag === 'button' && node.attributes?.['aria-label'] === 'Modifier : Pertinence et orientation').listeners.click();
      click(value);
      click('Revenir à la relecture');
      assert.ok(root.all().some(node => node.tag === 'li' && node.textContent?.startsWith('Pertinence et orientation :')));
      root.all().find(node => node.tag === 'button' && node.attributes?.['aria-label'] === 'Modifier : Relais d’exemple').listeners.click();
      assert.equal(root.all().filter(node => node.className === 'choice').length, 1);
      assert.ok(root.all().some(node => node.textContent === 'Aucun créneau : illustrer seulement le résumé'));
      click('Revenir à la relecture');
    }
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test('demo isolates optional fictional text, no persistence/network/clinical suggestions', async () => {
  const html = await readFile(new URL('../site/patient-demo.html', import.meta.url), 'utf8');
  const js = await readFile(new URL('../site/patient-demo.js', import.meta.url), 'utf8');
  assert.ok(html.includes(NOTICE));
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /form-action 'none'/);
  assert.doesNotMatch(html, /<(?:form|iframe)\b|contenteditable|<input\b/i);
  assert.doesNotMatch(js, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|localStorage|sessionStorage|indexedDB|sendBeacon)\b|document\.cookie|innerHTML/);
  assert.match(js, /textarea\.maxLength = NARRATIVE_LIMIT/);
  assert.match(js, /textarea\.setAttribute\('autocomplete', 'off'\)/);
  assert.match(js, /textarea\.setAttribute\('spellcheck', 'false'\)/);
  assert.match(js, /Résumé déterministe/);
  assert.match(js, /Pertinence : non déterminée/);
  assert.match(js, /Indisponibles — aucune preuve applicable approuvée/);
  assert.match(html, /811, option 1 · Info-Santé/);
  assert.match(html, /option 3 · GAP/);
  assert.match(html, /911/);
  assert.match(html, /Aucune conformité à la Loi 25 ou à la LRSSS n’est revendiquée/);
  assert.match(html, /href="\/documents.html#confidentialite"/);
});
