# Patient conversation and callback workflow

2026-10-30. Engineering implementation boundary, not clinical evidence. Operator details supplied by owner: Familiprix Florence Le Inc., 2500 Rue Jean-Talon E, Montréal, QC H2A 1T7, phone 514-727-8967, fax 514-727-8965. Responsible pharmacist still needs explicit confirmation.

## Intended service

A short conversational intake asks one question at a time, gathers patient-reported facts, distinguishes unknown/refused answers, allows correction, and requests explicit consent for delivery and callback. A pharmacist receives the structured report and a factual summary, with any evidence-backed suggestions clearly separated for professional validation. It never promises a diagnosis, prescription, payment eligibility or treatment before pharmacist assessment.

The owner wants no patient-facing platform fee. Public wording must distinguish that commitment from RAMQ eligibility, the cost of products/medicines and any covered professional act. Do not invent an approved list of reimbursable services.

## Consultation relevance and orientation requirement

Owner clarification, 2026-10-30: a central job of the interview is to assess whether pharmacist consultation is potentially relevant under current Québec scope (including changes associated with Lois 31, 41 and 67), rather than funnel every request into a booking. This is a future implementation requirement; the current fictional demo does not establish a validated triage or scope decision.

- Check the actual requested service against current consolidated provisions, effective dates, applicable regulations, pharmacist qualifications and the pharmacy's offered services. Historical bill labels alone cannot establish present authority. Payment eligibility remains a separate question.
- Distinguish potentially appropriate pharmacist review, insufficient information/uncertain scope, another resource required and reported emergency concern. Never turn missing evidence into a confident authorization or refusal of care.
- Uncertainty must not silently generate a routine appointment or delay appropriate care. Provide a clear alternative and explain the limits; do not claim the questionnaire has ruled out urgency. Referral prompts and urgency rules need qualified pharmacist validation before patient deployment.
- Québec routing verified against the official page on 2026-10-30: **811 option 1 is Info-Santé**, **811 option 2 is Info-Social**, **811 option 3 is the Guichet d’accès à la première ligne (GAP), for people without a family doctor**, subject to current eligibility. Do not label option 3 Info-Santé or use it as a universal substitute. Emergency: **911**, without waiting for questionnaire completion or pharmacist callback.
- For nonurgent health uncertainty, direct to 811 option 1; mention option 3 only with the appropriate GAP context. No automatic calls or confirmed referrals are implemented.

Official reference: https://www.quebec.ca/sante/trouver-une-ressource/info-sante-811 (accessed 2026-10-30). This operational routing check is not clinical graph evidence or a promotion approval. Relevant scope evidence in SWM is still missing; no clinical appropriateness classification can currently be certified.

## Honest privacy wording

The production objective is encrypted transfer and storage, no use of patient information for model training, and clinical access restricted to the responsible pharmacist. Those are launch requirements, not facts established by a demo:

- HTTPS protects transfer only; clinical storage, backups, keys, rotation, recovery and authenticated pharmacist access require separate verification.
- No training claim requires an approved processing environment and applicable provider/account retention and training terms. An ordinary development-agent subscription does not establish clinical authorization.
- Necessary infrastructure/AI processors and exceptional technical access must be disclosed accurately. Do not promise that only one person can technically see the data unless enforceable and verified.
- Never put patient records in graph tools, source intake, OpenCode/OpenChamber prompts/tasks, logs, development notes or conversation exports. These workspaces are development tools, not an authorized clinical record system.

## Questioning reference

Code-only inspection of Réclamacie collecte clinique (`outils/collecte-clinique/index.html`, `app.js`) found a clinician form, not an existing interview agent. Useful concepts: encounter reason; allergies and medications/recent changes; current concerns and nonprescription products; explicit yes/no/undocumented answers; conditional details after positive answers; factual summary separated from pharmacist interpretation and separate completion/validation. It does not establish a patient consent, emergency or callback protocol. Adapt concepts with original wording; add unknown/declined answers rather than treating missing information as no. Do not copy clinical reminder rules as validated recommendations or require RAMQ identity merely to demonstrate a conversation.

## State and confirmation rules

1. **Collecting:** no submission or booking yet. Allow back/edit, unknown/refused answers and withdrawal. Emergency information is visible before collection; a questionnaire is not emergency triage.
2. **Patient review:** show reported facts and callback contact; require explicit submission and callback permission, no preselected consent.
3. **Saving:** persist the intake and chosen appointment together in the isolated clinical system. Validate configured pharmacist availability, future slot, callback consent, unique request identity and duplicate/conflict handling.
4. **Received / scheduled:** report this only after durable success. A failed/conflicting booking must not leave a false receipt. A local inbox is not proof the pharmacist has read the request, and a local reservation is not proof an external calendar was updated.
5. **Pharmacist review:** visible inbox, patient contact, patient statements, missing facts, audit/status and appointment details. Clinical recommendation section must say unavailable if reviewed applicable evidence is absent. No automatic prescribing or billing.
6. **Follow-up:** requires owner-configured schedule/duration/time zone, authorized notification/calendar connection and patient agreement. Rescheduling/cancellation, failed notifications and overdue/unread requests need explicit handling before production release.

## Current build scope

Synthetic data only. The public demo uses predefined fictional choices and an optional bounded fictional narrative; never enter real names, identifiers or health information. Answers remain in page memory, without storage, transmission or model processing, and handoff/appointment are explicitly simulated. The separate workflow core is not exposed by the production HTTP service. It tests encrypted local persistence, atomic inbox/reservation, duplicate/conflict handling and encrypted restore with synthetic fixtures. It does not establish clinical hosting authorization, real delivery, provider training policy or an external-calendar connection.

Project-local questioning and scheduling agent definitions, if supported by the installed OpenCode/OpenChamber, are synthetic development assistants only. Their visibility does not make them persistent workers, authorize patient processing or book real appointments. Do not export patient details into their activity list.

## Implemented and checked

- `site/patient-demo.html`, `.js`, `.css`: French fictional interview expanded with optional narrative (1,500 characters), onset/evolution, symptom/intensity/impact, separate medications and allergies, other products/adherence, attempted measures and expectations. Unknown/refused answers, review/edit and unchecked confirmations remain distinct. The pharmacist preview separates reported facts, missing details, undetermined consultation relevance, unavailable treatment recommendations and billing checks. It is a deterministic presentation, not an AI clinical assessment. No clinical API, persistent storage or external AI call; CSP disables connections/form submission. Fictional text must stay in browser memory; no patient records belong in this prototype. Current verification/deployment is recorded in `dev-memory.md`. Browser static requests do not establish a clinical no-training/privacy policy.
- `clinical/workflow.mjs`: offline synthetic-only AES-256-GCM state and backups bound to pharmacy; explicit external 32-byte key; atomic inbox/reservation transaction, configured future slots, duplicate/conflict protection, exclusive lock and validated merge restore. Seven tests cover encryption, validation, consent, concurrency, duplicates, conflicts and corrupt/wrong-tenant/wrong-key backup refusal. No production route, authentication, notifications, real calendar, deletion or retention implemented. Preserve the key; stale locks require confirmed stopped writers before manual recovery.
- `.opencode/agents/aipharmagent-patient-questioning.md` and `aipharmagent-appointment-manager.md`: project-scoped visible synthetic subagents with denied tools. Installed OpenCode v2.2.1 / OpenChamber 2.5.3 supports these definitions. Actual directory-scoped `/api/agent` discovery returned both `mode:subagent`, `hidden:false` profiles with deny-all rules after inherited allows. Both ran fictional rehearsals as child sessions. OpenChamber visual list display not independently browser-verified. These are profiles/rehearsals, not clinical automation services.
- `npm test`: **233/233 passed**; `npm run check` passed. No real patient records, calendar writes, clinical approvals or graph writes used.

## Required owner decisions before real launch

- Legal controller/privacy officer, LRSSS/P-39.1 applicability opinion, EFVP, processor terms and the implemented subset of the privacy/legal checklist. See [patient-launch-checklist.md](patient-launch-checklist.md).
- Responsible pharmacist and validated service offering/free-service terms.
- Organization-authorized clinical hosting, authentication and access policy; encryption key custody, retention/deletion, audit, consent/privacy notice and recovery responsibilities.
- If using a clinical language model: authorized provider/account or local infrastructure, permitted data processing, training/retention terms and contract/privacy assessment.
- Callback calendar/inbox owner, available days/hours, appointment lengths, America/Toronto time zone confirmation, booking/reschedule/cancel rules, contact/notification channel and handling of unread/failed requests.

Use synthetic fixtures for all development. Human clinical/privacy/security review and recovery verification remain launch gates.
