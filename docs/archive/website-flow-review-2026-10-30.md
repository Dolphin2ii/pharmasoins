# Website flow review — 2026-10-30

## Scope and method

Reviewed `site/index.html`, `site/site.js`, shared `site/styles.css`, and the connected writer HTML/JavaScript without authenticating or submitting. Chromium exercised the deployed HTTPS site read-only and local source assets intercepted under an isolated test origin. Tested desktop 1440 px and mobile 390/320 px, keyboard skip links and every native disclosure. Public pages only: no passwords, reader tokens, patient files or clinical actions. Local `/status` deliberately returned HTTP 503; live `/status` supplied the genuine aggregate display.

No deployment or service restart occurred. Live observations describe the existing deployment, not proof that the local fixes have shipped.

## Flow findings and minimal corrections

### Home and patient

- Three entrances resolve to Patient / Professionnel / Agent IA sections without fake tabs or forms. Patient copy explicitly states that consultations, reservations and callback requests are not received. Provided pharmacy identity, address, telephone, fax and 911/811 safety links remain unchanged.
- Made the home skip-link target explicitly programmatically focusable (`tabindex="-1"`), preserving native anchor navigation.
- Replaced the professional entrance subtitle with **« Références et dépôt propriétaire »**. The previous invitation to propose sources sounded publicly available although the only working deposit is owner-authenticated. No public contribution or patient queue was added.
- Patient help/contact information remains under native disclosures; this is discoverable without JavaScript and avoids suggesting an available online care service. No clinical promises were added.

### Professional and writer

- Official OPQ, INESSS and RAMQ references remain separate from complementary Réclamacie. Documentation counters remain expressly distinct from reviewed clinical coverage, with graph-empty messaging intact.
- The parent session corrected writer source-host validation to match the backend exact allowlist and its return links to `/#professionnel`, rather than landing on a collapsed source-deposit disclosure. This review owns the connected regression tests, not writer implementation changes.
- Regression exercises all **13** exported backend source hosts and rejects a lookalike, unlisted subdomain, non-443 port, HTTP and embedded credentials before transmission. Another assertion resolves every writer home fragment to a home section.
- Read-only browser mode switching at 320 px verified file / URL / text / contribution: exactly one relevant input panel visible, hidden fields disabled, and only the applicable source/privacy/consent fields required. No form was submitted.

### Agent

- Found a real accessibility defect: read-only connection textarea had descriptive help but no accessible name. Its disclosure summary now supplies its name through `aria-labelledby`.
- Found a broken clipboard fallback: denied clipboard access told users to select text that could still be hidden inside a collapsed disclosure. Failure now opens that disclosure, focuses the text and selects it for manual copying. URL-copy failure still leaves its source URL visible next to the button.
- Browser-injected clipboard denial reproduced the old live behavior and verified the local fix with the disclosure initially closed. Instructions retain secure-client-only token handling, graph identity checks, SWM-only evidence, no patient identifiers and no clinical writes.

## Measured verification

- **12 page/viewport checks**: deployed and local, home and writer, each at 1440/390/320 px. All had zero horizontal overflow and zero captured JavaScript page errors after opening all disclosures.
- Keyboard: skip controls were first focusable links; Enter activated them. Every home summary accepted focus/Enter and opened its native disclosure. No custom keyboard widget or focus trap introduced.
- Live home had one unnamed textarea; local home has zero. Both home versions have zero input fields; no patient form exists.
- Forced clipboard denial at all three local widths: disclosure opened, textarea focused, complete text selected, manual-copy feedback visible. Live deployment did not focus/select the text, as expected before deployment.
- Local failed-status branch retained unknown totals and explained unavailable statistics without asserting readiness. Existing tests additionally cover malformed/negative totals and successful aggregates; no operational errors or private strings are echoed.
- `node --test test/site.test.mjs`: **18/18 passed**.
- Full `npm test`: **218/218 passed**. `npm run check`: passed. These results include the parent writer changes present in the shared directory at execution time.
- Public home asset versions now use `20261030-review-1` to avoid stale HTML/JavaScript. Parent should use the same version for any shared CSS update in writer HTML.

## Remaining boundaries and follow-up

1. These are local fixes, not deployed behavior. The deployed writer/source validation and textarea defects remain until reviewed public assets are copied by the owner.
2. SWM remains empty. Counters are operational aggregates, never clinical coverage, legal applicability or reimbursement proof. No clinical answer correctness was tested.
3. No live writer authentication, upload, password toggling with a real secret, or source submission was attempted. Synthetic automated tests cover validation, size limits, consent, auth/HTTP failures and preserving source input.
4. No screen-reader session, full WCAG certification, browser-engine matrix, real-device touch test, Lighthouse run or external reference availability audit was performed. External reference URLs were inspected in markup, not treated as verified current clinical evidence.
5. The owner-authenticated deposit is not a public contribution channel. Do not imply that all professionals can submit until an authorized contribution flow exists.
6. Responsible pharmacist identity and verified patient service list remain owner decisions; no clinical intake should be activated before separate organizational/privacy/security authorization. Password rotation and clinical approval remain release blockers outside this UI review.
