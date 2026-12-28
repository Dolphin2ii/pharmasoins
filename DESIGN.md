# Pharmasoins — Design System (`Clinical Precision`)

## Visual Direction
**Clinical Precision (Swiss utility / Linear-grade minimalism adapted for Quebec community healthcare):**
- Calm, high-legibility clinical software — never marketing fluff, never startup gradients, never competing status badges.
- Every screen establishes **one clear primary action** (solid `--ps-blue-600`). Secondary actions stay neutral hairline surfaces or dark-ink secondary CTAs so clinical staff never hesitate under counter pressure.
- Surfaces separate through **crisp `1px` hairlines (`--ps-line`)** and subtle tonal steps (`--ps-canvas` → `--ps-surface` → `--ps-surface-2`) rather than heavy drop shadows, nested boxes, or colored side-tab borders.

## Canonical Design Tokens (`site/tokens.css` & `site/styles.css`)

### Light Mode (`:root`)
| Token | Value | Role |
|---|---|---|
| `--ps-canvas` | `#f8fafc` | Page canvas |
| `--ps-surface` | `#ffffff` | Primary cards, inputs, panels |
| `--ps-surface-2` | `#f1f5f9` | Subtle segmented rails, secondary surfaces |
| `--ps-ink` | `#0f172a` | Primary text & headings |
| `--ps-muted` | `#475569` | Secondary labels & metadata (WCAG AA on `#fff` / `#f8fafc`) |
| `--ps-line` | `#e2e8f0` | Structural `1px` hairlines |
| `--ps-line-strong` | `#cbd5e1` | Emphasized dividers |
| `--ps-control-border` | `#7b8ba1` | Interactive inputs, selects & toggles (WCAG 2.1 AA >= 3:1 non-text contrast) |
| `--ps-blue-600` | `#1d4ed8` | Sole primary interactive action & focus/active underline |
| `--ps-blue-700` | `#1e40af` | Primary hover & tinted-button text |
| `--ps-blue-050` | `#eff6ff` | Calm selected/active tint |
| `--ps-teal-600` | `#0f766e` | Positive / clinical readiness accent |
| `--ps-teal-050` | `#f0fdfa` | Calm positive tint |

### Dark Mode (`:root[data-theme="dark"]` & `prefers-color-scheme: dark` when `data-theme="system"`)
| Token | Value | Role |
|---|---|---|
| `--ps-canvas` | `#0b0f17` | Deep obsidian canvas |
| `--ps-surface` | `#111827` | Elevated panels & cards |
| `--ps-surface-2` | `#192231` | Secondary rails & segmented tracks |
| `--ps-ink` | `#f1f5f9` | Primary text |
| `--ps-muted` | `#94a3b8` | Secondary text (WCAG AA on `#0b0f17` / `#111827`) |
| `--ps-line` | `#233044` | Hairline borders |
| `--ps-line-strong` | `#33455f` | Emphasized dividers |
| `--ps-control-border` | `#647a99` | Interactive control borders (>= 3:1 contrast) |
| `--ps-blue-600` | `#3b82f6` | Primary CTA |
| `--ps-blue-700` | `#93c5fd` | Text/links on dark tinted surfaces (WCAG AA) |
| `--ps-blue-050` | `rgba(59, 130, 246, 0.14)` | Calm dark active tint |
| `--ps-teal-600` | `#14b8a6` | Positive accent |
| `--ps-teal-050` | `rgba(20, 184, 166, 0.14)` | Calm dark positive tint |

## Typography & Intentional CSP Font Choice
- **Stack:** `"Inter", "Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif` (and `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` for codes/RAMQ/reference IDs).
- **Why local/system stack (waiving `overused-font`):** Pharmasoins enforces strict CSP (`style-src 'self'`) with zero third-party requests for Law 25 privacy and instant offline/pharmacy-workstation boot. Local system sans-serif with `-0.02em` / `-0.025em` display tracking and `font-variant-numeric: tabular-nums` on schedules, counts, dates, and donation amounts is deliberate and required.

## Core Layout & Component Standards
- **Headers:** Slim translucent `60px` public header (`styles.css`) and `50px` workspace header (`tableau.css` / `intake.css`), single-row mobile nav at `390px` with zero wrapping or horizontal overflow.
- **Navigation Tabs:** Linear/GitHub-style underline tabs (`border-bottom: 2px solid var(--ps-blue-600)` in light / `#60a5fa` in dark) for `/tableau` primary tabs, `Paramètres` subtabs, and `Autres outils` subtabs — never competing blue pill buttons.
- **Segmented Controls:** Calm `--ps-surface-2` track + crisp white active surface (`Mois | Semaine | Jour | Liste`, `Don mensuel | Don unique`, `/commentaires` role toggle).
- **Collapsible Secondary Controls:** Keep search + status visible on one flush row; tuck secondary dropdowns behind a compact **`Filtres`** button with live active-count badge.
- **Accessibility:** Strict `h1 -> h2 -> h3 -> h4 -> h5` heading hierarchy (no skipped levels), single `<main>` + top-level `<footer>` landmarks, `>= 44px` touch targets on mobile patient flows, and zero Light/Dark WCAG 2.1 AA contrast violations (verified in `test/vault-sync-browser.mjs`).

## Anti-Slop Rules
- **No decorative ALL-CAPS eyebrows or dot-joined pill chips** above headings.
- **No colored left-border side-tabs** (`border-left: 3–5px` or `inset 3px 0 0`) on rounded cards or accordions.
- **No dark-mode colored box-shadow glows** — use neutral `rgba(0, 0, 0, …)` or crisp hairlines.
- **No nested cards inside cards** and no cramped edge-flush containers.
- **No sparkle/AI-hype icons** or customer-facing cryptographic jargon (`AES-256-GCM`) on marketing surfaces — use plain Quebec French (*chiffré localement*).
