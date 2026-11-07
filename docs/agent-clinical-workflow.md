# Agent-first clinical workflow

## Two separate data environments

**Clinical environment:** the pharmacist's organization-authorized agent/client receives case files directly, if its configured model supports PDF/image attachments and OCR. Medication lists, laboratory results, prescriptions, screenshots and notes remain in that clinical environment. Its hosting, confidentiality, consent, access controls, retention, logging and external-model terms must be assessed before identifiable information is supplied. A read-only MCP connection is not a privacy certification for the client.

**Knowledge environment:** AI PharmAgent provides shared, reviewed, nonidentifying source evidence. The agent sends only minimal general search terms to `search_evidence`, then uses `get_evidence` for citations. No case files, identifiable patient details, clinical notes, screenshots or conversation histories are uploaded to this server. The manual writer accepts professional reference sources, not patient documents.

## Practical case workflow

1. Configure an approved client that actually supports the necessary attachments. Connect the reader MCP endpoint using a privately stored token and verify `graph_info.contextGraphId` equals `aipharmagent`.
2. Upload clinical files directly to that approved client, not the website writer. Ask the client to confirm which documents/pages/images it can actually read; list unreadable content and missing dates/units. Do not infer OCR success or silently fill gaps.
3. Reconcile information with its original document, date and units. Distinguish current vs historical medication/Rx and pending vs final results. Ask for clarification where records conflict. Model summaries do not replace the source record.
4. Use general, nonidentifying knowledge queries for relevant guidance, interactions, monitoring, follow-up, professional authority and payment conditions. Shared evidence remains incomplete. If needed and browsing is authorized, consult original official web sources with the same data-minimization boundary. Identify graph vs web provenance and source applicability.
5. Draft an assessment, options, missing information, follow-up plan and note. Mark uncertainty and facts requiring confirmation. The pharmacist validates the source interpretation and clinical plan before acting or documenting it in the patient record. No generated treatment plan is automatically approved.
6. For appointments, use a separately configured, authorized scheduling connector. Confirm patient/recipient, time zone, date, duration and purpose before creating/changing an appointment. The AI PharmAgent reader has no calendar or appointment tools.
7. For record writing, use a separately authorized clinical record connector. Show the draft and obtain explicit confirmation before saving or sending it. Do not write clinical notes into shared graph memory.
8. For claims, distinguish: professional permission; coverage and payment conditions on the date of service; documented delivery of the service; actual claim submission/adjudication/payment. The graph can supply reviewed reference rules only. Only the authorized billing system or verified receipt can establish whether a claim was submitted, rejected or paid. Never infer claim status from a guideline or agreement.

## Reusable instruction for an approved clinical agent

> Analyze only attachments I deliberately provide in this approved clinical environment. Identify what you can and cannot read. Keep my case documents and clinical notes out of AI PharmAgent and all external searches. Search its reviewed context graph with minimal general terms only. Separate case facts from reference evidence and state the sources and dates. If reviewed evidence is missing, disclose the gap and use official web sources only when browsing is available and authorized. Draft a plan and follow-up note for my review; do not execute treatment, record-writing, scheduling or billing actions without explicit confirmation and a separately authorized connector. Do not claim that a service was billed or paid without verifying the billing system. My clinical judgment remains decisive.

## Current implementation boundary

Available here: read-only knowledge MCP, professional-source writer (50 MiB file limit), private reference intake, curator proposals and human-approved evidence promotion. External clients supply attachment analysis and browser tools. Appointment management, patient record storage, clinical-note writes and billing-system access are **not implemented by this MCP server**. No public clinical upload endpoint has been added.
