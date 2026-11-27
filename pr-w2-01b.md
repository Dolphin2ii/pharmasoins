## W2-01b — public and patient light/dark themes

The same system/light/dark choice now applies to the public and patient surfaces that do not load the clinical stylesheet: index, patient, professionnel, documents, register and intake. The clinical patient flow and staff app keep the W2-01a theme layer.

Head: `pending` · target `main` · branch `w2-01b-public-theme` · from `2218811`.

Fixes #42

### Acceptance claimed (ROADMAP-PR-PLAN W2-01b)

1. All six public pages render both themes at 1440, 390 and 320 with no horizontal overflow.
2. The control is keyboard reachable, labelled in French and reports its state.
3. The choice persists on the same browser in `localStorage` under `pharmasoins:theme`; no server request stores it.
4. Validation, emergency and fee notices keep ≥4.5:1 contrast and visible borders in dark.
5. Print output is unchanged and light.
6. `browser-check` and `relay-intake-browser` pass with both themes.

### What changed

- `site/theme.js`: external synchronous head script; reads `pharmasoins:theme`, validates `system|light|dark`, applies `data-theme` before first paint and wires the select. No inline script, no fetch, no dependency.
- Six pages load the script and add a `<label class="theme-control">` with a hidden « Thème » label and a `select#theme-select` (Système/Clair/Sombre).
- `site/styles.css` / `site/intake.css`: dark tokens plus overrides for the existing light-only colours (bar, flow steps, cards, notices, consent rows, timeline, billing band, file picker); print resets the light palette. The public palette intentionally follows the existing teal/blue identity rather than the staff clinical palette.

### Evidence packet

- **Fields / readers:** no record field. Only `localStorage:pharmasoins:theme`, read by the page script.
- **Data flow / egress:** no network request, no account, no pharmacy storage.
- **CSP / network diff:** no CSP file or header changed; one same-origin `<script src>` per page; no inline script.
- **Roles / clinical data:** no role or clinical path touched; all fixtures remain fictional.
- **Synthetic flags:** `clinicalReady:false`, `realPatientData:false`, `clinicalEnabled:false`, `authorization:'nonclinical-only'` — unchanged.
- **Windows:** `browser-check` **239/239** (131 baseline + 120 theme checks at 1440/390/320 across five script-enabled surfaces (apply, reload persistence, French label, contrast, focus, print) plus documents by OS preference only); `npm run check` exit 0, `build:pages` writes 39 entries.
- **Linux CI:** `test:ci` and `browser` run on this head; `relay-intake-browser` now carries the intake theme matrix.
- **Rollback:** revert this commit; the theme key is ignored by older pages and no record depends on it.

### Non-goals

- New branding, staff/clinical palette changes, account or server-side theme storage, locale parity for the control (W2-05).
