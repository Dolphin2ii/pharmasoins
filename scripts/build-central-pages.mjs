#!/usr/bin/env node
// Generates the central shells from the shared pages so the central and local workspaces cannot drift
// apart in ids, labels or controls. Run after editing clinical/public/consultation/staff.html or
// invite.html. The central gate is the only added block; the rest is the same document.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const shared = path.join(root, 'clinical/public/consultation');
const site = path.join(root, 'site');

const GATE = `    <section class="panel" id="central-gate" aria-labelledby="gate-title">
      <p class="eyebrow">AI PharmAgent</p>
      <h2 id="gate-title" tabindex="-1"></h2>
      <p class="muted small" id="gate-note"></p>
      <div id="gate-lookup-row" class="hidden">
        <div class="field">
          <label for="gate-phone" id="gate-phone-label"></label>
          <input id="gate-phone" type="tel" inputmode="tel" autocomplete="off">
        </div>
        <div class="row"><button type="button" class="secondary" id="gate-lookup"></button></div>
      </div>
      <ul class="list" id="gate-pharmacies"></ul>
      <div id="gate-select" class="hidden">
        <h3 id="gate-pharmacy-name"></h3>
        <div id="gate-verify" class="hidden">
          <p class="muted small" id="gate-code-note"></p>
          <div class="field">
            <label for="gate-code" id="gate-code-label"></label>
            <input id="gate-code" type="text" autocomplete="off" spellcheck="false" inputmode="text">
          </div>
          <div class="row"><button type="button" class="primary" id="gate-verify-button"></button></div>
        </div>
        <div class="row"><button type="button" class="link" id="gate-back"></button></div>
      </div>
      <p class="status" id="gate-message" role="status" aria-live="polite"></p>
    </section>
`;

let staff = fs.readFileSync(path.join(shared, 'staff.html'), 'utf8');
if (!staff.includes('id="central-gate"')) {
  staff = staff.replace('    <section class="panel login-panel" id="login-panel"', `${GATE}    <section class="panel login-panel hidden" id="login-panel"`);
}
staff = staff.replace('<script type="module" src="/consultation/assets/staff.js"></script>', '<script type="module" src="/staff-central.js"></script>');
// The central page shares an origin with the deployment's local workspace, so its assets are loaded
// from relay paths instead of the local /consultation/ routes.
staff = staff.replace('<link rel="stylesheet" href="/consultation/assets/consultation.css">',
  '<link rel="stylesheet" href="/relay/v1/central/consultation.css">');
staff = staff.replace('<a class="brand" href="/consultation/staff"', '<a class="brand" href="/staff.html"');
if (!staff.includes('/relay/v1/central/consultation.css')) throw new Error('central-staff-stylesheet-not-rewritten');
fs.writeFileSync(path.join(site, 'staff.html'), staff);

let invite = fs.readFileSync(path.join(shared, 'invite.html'), 'utf8');
invite = invite.replace('<script type="module" src="/consultation/assets/invite.js"></script>', '<script type="module" src="/invite-central.js"></script>');
invite = invite.replace('<link rel="stylesheet" href="/consultation/assets/consultation.css">',
  '<link rel="stylesheet" href="/relay/v1/central/consultation.css">');
if (!invite.includes('/relay/v1/central/consultation.css')) throw new Error('central-invite-stylesheet-not-rewritten');
fs.writeFileSync(path.join(site, 'invite.html'), invite);

// The shared workspace scripts are generated, never edited, so the central variants cannot drift
// from the local ones. Their only difference is the two module imports resolved under the relay path.
function centralWorkspace(file, target) {
  const source = fs.readFileSync(path.join(shared, file), 'utf8');
  const rewritten = source
    .replace("from '/consultation/i18n.js'", "from '/relay/v1/central/i18n.js'")
    .replace("from '/consultation/definition.js'", "from '/relay/v1/central/definition.js'");
  if (rewritten === source) throw new Error(`central-workspace-imports-not-rewritten:${file}`);
  fs.writeFileSync(path.join(site, target), rewritten);
}
centralWorkspace('staff.js', 'central-staff.js');
centralWorkspace('invite.js', 'central-invite.js');
console.log('central pages regenerated');
