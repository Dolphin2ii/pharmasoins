// Guard rails for the compact workspace layout and the dossier answer filtering. The real layout is
// checked in the Chromium harness; these assertions keep the specific rules from regressing silently.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const read = (name) => fs.readFile(new URL(`../clinical/public/consultation/${name}`, import.meta.url), 'utf8');

test('the workspace sidebar and splitter are constrained and touch-safe', async () => {
  const css = await read('consultation.css');
  assert.match(css, /\.schedule-layout \.right-sidebar \{[^}]*height: calc\(100dvh - 5\.2rem\)[^}]*overflow: hidden/s);
  assert.match(css, /#quick-panel \{[^}]*flex: 0 0 auto[^}]*overflow-y: auto/s);
  assert.match(css, /\.month-calendar \{[^}]*flex: 1 1 auto[^}]*min-height: 170px[^}]*overflow-y: auto/s);
  assert.match(css, /\.month-day \{[^}]*min-height: 1\.55rem[^}]*font-size: 0\.78rem/s);
  assert.match(css, /\.splitter \{[^}]*touch-action: none/s);
  // Mobile stacks the sidebar under the schedule instead of leaving it in the desktop column.
  assert.match(css, /@media \(max-width: 1180px\)[\s\S]*\.schedule-layout \.right-sidebar \{ grid-column: 1; grid-row: 2; position: static; height: auto; max-height: none; overflow: visible; \}/);
  assert.match(css, /@media \(max-width: 1180px\)[\s\S]*\.schedule-layout \.splitter \{ display: none; \}/);
  // The old workflow grid must not push the schedule panel to row 2 on the new layout.
  assert.doesNotMatch(css, /\.schedule-panel \{ grid-column: 1; grid-row: 2; \}/);
});

test('the splitter resizes both the quick panel and the month calendar', async () => {
  const js = await read('staff.js');
  const setup = js.slice(js.indexOf('function setupSplitter()'));
  assert.match(setup, /const calendar = byId\('month-calendar'\)/);
  assert.match(setup, /panel\.style\.flex = `0 0 \$\{bounded\}px`/);
  assert.match(setup, /calendar\.style\.flex = '1 1 auto'/);
  assert.match(setup, /ArrowUp.*ArrowDown.*Home.*End/s);
});

test('the dossier hides skipped answers, keeps 0/false, and collapses the missing list', async () => {
  const js = await read('staff.js');
  assert.match(js, /function hasAnswer\(value\) \{\s*return value !== undefined && value !== null && value !== '';/);
  // Private and public answer loops both skip unanswered fields.
  assert.match(js, /for \(const id of Object\.keys\(DEFINITION\.privateFields\)\) \{\s*const value = consultation\.privateAnswers\?\.\[id\];\s*if \(!hasAnswer\(value\)\) continue;/);
  assert.match(js, /const value = consultation\.publicAnswers\?\.\[question\.id\];\s*if \(!hasAnswer\(value\)\) continue;/);
  // The "still missing" list is collapsed by default.
  assert.match(js, /const details = document\.createElement\('details'\);\s*details\.className = 'missing-details';/);
  assert.doesNotMatch(js, /heading\.textContent = c\(\)\.staff\.missing;\s*const ul = document\.createElement\('ul'\);/);
});

test('a non-French patient answer shows a language badge and a copy action', async () => {
  const js = await read('staff.js');
  assert.match(js, /function renderPatientLanguage\(consultation\)/);
  assert.match(js, /consultation\.locale === lang/);
  assert.match(js, /d\(\)\.dossier\.patientLanguage\.replace\('\{lang\}',/);
  assert.match(js, /navigator\.clipboard\.writeText\(value\)/);
  // The exact patient text is copied; nothing is sent to a translation service.
  assert.doesNotMatch(js, /(?:deepl|libretranslate|translate\.googleapis)/i);
});
