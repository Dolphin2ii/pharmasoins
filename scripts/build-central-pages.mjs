#!/usr/bin/env node
// Generates the central QR invite shell from the shared page so the two cannot drift apart in ids,
// labels or controls. The central staff page is not generated: staff authentication is served by the
// pharmacy-local application, and the central page only points at the published pharmacy origin.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const shared = path.join(root, 'clinical/public/consultation');
const site = path.join(root, 'site');

// Staff sign-in moved to the pharmacy's own origin; the central page is a discovery/redirect shell
// authored in site/equipe.html and is deliberately not generated from the local workspace.
let invite = fs.readFileSync(path.join(shared, 'invite.html'), 'utf8');
invite = invite.replace('<script type="module" src="/consultation/assets/invite.js"></script>', '<script type="module" src="/invite-central.js"></script>');
invite = invite.replace('<link rel="stylesheet" href="/consultation/assets/consultation.css">',
  '<link rel="stylesheet" href="/relay/v1/central/consultation.css">');
if (!invite.includes('/relay/v1/central/consultation.css')) throw new Error('central-invite-stylesheet-not-rewritten');
fs.writeFileSync(path.join(site, 'invitation.html'), invite);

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
centralWorkspace('invite.js', 'central-invite.js');
console.log('central pages regenerated');
