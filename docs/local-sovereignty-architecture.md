# PharmaSoins Local-First Sovereignty & Open-Audit Architecture

PharmaSoins exists as an open-source, free-forever alternative to closed commercial pharmacy SaaS platforms. Every architectural boundary in this repository is designed to be **publicly auditable** and **forkable with zero vendor lock-in**.

---

## Three Strict Trust Boundaries

| Tier | Where it runs | What is stored / transferred | What is **never** stored or done |
|---|---|---|---|
| **1. Public Website & Directory** (`pharmasoins.ca`) | Cloudflare Pages + Workers (or any fork's static host + Worker) | **Public pharmacy directory metadata only:** pharmacy name, address, city, postal code, phone, fax, opening hours, timezone, public settings, plus ephemeral E2EE envelopes deleted on delivery. | **Never** stores plaintext patient files, names, RAMQ numbers, clinical notes, lab results, or photos permanently; never sells data or trains AI models. |
| **2. Pharmacy Work Computer (Local App / LAN Vault)** | Pharmacy browser + optional local Node server / Shared Folder (`PharmacyVault`) | **All patient clinical records** (encrypted client-side with AES-GCM keys controlled exclusively by the pharmacy) plus local backups and print generation. | **Zero** outbound patient data synchronization to PharmaSoins servers, telemetry trackers, or vendor clouds. |
| **3. Public PharmaSoins Context Graph via MCP** (`/mcp`) | Public read-only Streamable HTTP MCP server (`server.mjs`, graph ID `aipharmagent`) | Public, traceable Québec pharmacy reference evidence (INESSS, OPQ, RAMQ, Santé Canada DPD) with `sourceQuote`, `sourceDocument`, and verification status. | **Never** accepts patient identifiers on read tools; never acts as an opaque black box or clinical authority. |

---

## How Pharmacies Use Any AI Harness Safely

Because the patient record lives locally on the pharmacy's work computer and the reference knowledge lives separately in the public `/mcp` **PharmaSoins context graph**:

1. **Deterministic first ($0, 100% auditable):** Clinical calculators (CrCl, CKD-EPI 2021, FRS, unit conversions) and structured intake triage run directly inside the browser with no external AI calls.
2. **Zero-PII AI preparation:** Pharmacists can strip identifying fields locally (`Copier pour IA`) or query their preferred local/external AI harness (Claude, OpenCode, OpenChamber, Cursor, local Ollama, etc.) connected to `https://pharmasoins.ca/mcp` using **general, non-identifying clinical queries** only.
3. **Full traceability:** Every answer retrieved through `/mcp` links back to verifiable official citations and states whether an excerpt is `automatically curated; not human verified` or human-verified.

---

## Forking & Running Independently

- Any developer or pharmacy banner can fork this repository under **Apache License 2.0**, inspect every Worker route and cryptographic primitive (`clinical/shared/envelope.mjs`), and self-host both the static frontend and their own `/mcp` instance.
- Automated privacy boundary documentation lives in [docs/privacy-data-boundary.md](privacy-data-boundary.md) and machine-readable setup contracts live in [site/llms.txt](../site/llms.txt).
