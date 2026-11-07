# Québec PL 67 / Loi 67: source audit

**As-of cutoff: 2026-10-29.** Research and legal-source coverage assessment only. No clinical approvals, patient-specific advice, publication authorization, or assertion of billing eligibility. Only OPQ, Québec legislation/Gazette, INESSS, and RAMQ sources are considered. Search results from other organizations were not used as evidence.

## Executive finding

The relevant measure is **2024, chapter 31**, assented to on **7 November 2024**, not another bill numbered 67. Enactment did **not** immediately activate all pharmacy changes. Section 87 expressly defers specified pharmacy amendments until the first implementing regulation comes into force.

The principal implementing regulation is **already approved and published**, not still merely a consultation draft: **Décret 1340-2026, 19 August 2026**, published in the Gazette on **2 September 2026**, sets **9 December 2026** as its commencement date (s. 19). Consequently, on the requested cutoff the expanded activities are **scheduled, not yet in force under that regulation**. A separate insurance regulation, **Décret 1341-2026**, has the same scheduled commencement date. OPQ confirms this schedule and warns that implementation in individual practice settings will be progressive.

The advanced-pharmacotherapy **attestation** framework must remain a separate unresolved dependency. OPQ describes its regulation as work in progress. A master's degree alone must not be treated as activating the additional prescribing authority.

## 1. Local material read first

- `official-sources.json` (version 1): four source families, all INESSS or RAMQ. **No OPQ or legislation/Gazette source family.** Existing configured sources therefore cannot establish the legal scope, commencement, or attestation status by themselves.
- `docs/review.md`: extracted proposals and prepared candidates remain `human_review`; qualified human review of authority, validity, jurisdiction, recommendations, uncertainty, and privacy is required. A technical gate is not clinical endorsement.
- The source manifest's two INESSS verification strings say **2026-10-30**, which is after this audit's cutoff. Those strings cannot establish verification as of 2026-10-29. This audit does not alter them or assert they are independently validated.
- RAMQ archive/news access failures are already disclosed in the manifest. Direct archive access during this audit also returned **403 Forbidden**.

## 2. Exact official source register and evidence

### S1 — Assented statute: 2024, chapter 31

https://www.publicationsduquebec.gouv.qc.ca/fileadmin/Fichiers_client/lois_et_reglements/LoisAnnuelles/fr/2024/2024C31F.PDF

Retrieved and text-extracted. Relevant printed pages: **17–18** (s. 51 amendments), **24–25** (transitional/commencement provisions; s. 87 on p. 25).

- Section 51 revises the field of practice, physical/mental assessment language, sampling, renewal duration, substitution, administration, tests, and prescribing provisions.
- Section 51(2)(c) removes the statutory renewal-duration ceiling. Section 87 does **not** include that subparagraph in its deferred list. Do not assume every pharmacy amendment shares the December 2026 commencement date; provision-level analysis matters.
- Section 87: “La présente loi entre en vigueur le 7 novembre 2024, à l’exception…” and then enumerates deferred provisions tied to the first regulation under P-10, s. 10(1)(h).
- In particular, the new field-of-practice wording and the broad prescription/substitution/administration changes in the deferred list must not be represented as active merely because the statute was assented to in 2024.

### S2 — Final implementing and insurance regulations (binding published text)

https://www.publicationsduquebec.gouv.qc.ca/fileadmin/gazette/pdf_encrypte/gaz_entiere/2635-F.pdf

Retrieved and text-extracted. Gazette officielle du Québec, Partie 2, **2 September 2026**, no. 35.

**Décret 1340-2026**, printed pp. **5398–5401**: *Règlement sur l’exercice de certaines activités professionnelles visées à l’article 17 de la Loi sur la pharmacie*.

- Approved by government on 19 August 2026. Preamble records a 2025 draft and subsequent examination; these are procedural history, not present draft status.
- Section 18 replaces P-10, r. 3.2 when effective.
- Section 19: “Le présent règlement entre en vigueur le 9 décembre 2026.”
- The preamble also references **2026, chapter 8** amendments. The legal lineage is not limited to the 2024 statute; a production legal graph must track intervening amendments.

**Décret 1341-2026**, printed pp. **5402–5404** (p. 5405 begins Décret 1342 and is excluded): amendments to the application regulation for health insurance and the general prescription-drug insurance regulation.

- Section 8 (printed p. 5404) sets commencement to **9 December 2026**.
- Replaces service-coverage categories in A-29, r. 5, ss. 60 and 60.1, and A-29.01, r. 4, s. 1.1, and amends other provisions.
- Prescribing, administration, initiation, adjustment/cessation, tests, consultation, and medication-management services appear in distinct coverage categories. This does not establish a tariff or payable claim for every possible clinical encounter.
- New s. 60.1(b) expressly excludes the cost of tests performed in pharmacy from the therapy-initiation service. New s. 60(h) similarly excludes those test costs from adjustment/cessation services.
- Vaccination coverage in s. 60.1(a)(i) depends on insured-person status, the Québec immunization program, and its free-vaccine conditions. Treatment/emergency administration in s. 60.1(a)(ii)–(iii) must relate to a listed medication. Other listed-medication linkages differ by service category.

### S3 — OPQ dated implementation statement

https://www.opq.org/presse/soins-et-services-pharm-encore-mieux-adaptes-aux-besoins-de-la-population/

Retrieved. Dated **20 August 2026** in the text.

- Confirms expanded prescribing, renewal, substitution and administration **from 9 December 2026**.
- “Ces changements se mettront en place progressivement à partir de décembre.” Legal permission is not universal local availability.
- Decision to intervene depends on judgment, assessment, available information, regulation and appropriate follow-up.
- For holders of the master's in advanced pharmacotherapy, OPQ is continuing work with the Office des professions toward an attestation regulation: “Ce règlement permettra, une fois en vigueur…” Additional authority is not established simply by degree possession.

### S4 — OPQ implementation guide, explicitly future-effective

Landing page:
https://www.opq.org/materiel-documentation/guide-dexercice-les-activites-professionnelles-des-pharmaciens-pl-67/

PDF:
https://www.opq.org/wp-content/uploads/2026/10/Guide_act_prof_ph_avant_9_dec.pdf

Retrieved both; PDF text-extracted. Landing-page date: **2026/10/14**. PDF is watermarked **“En vigueur à partir du 9 décembre 2026”**. It explains laws/regulations; it is not the enactment itself. Printed table-of-contents references: assessment p. 8; tests p. 11; common problems p. 13; diagnosed chronic disease p. 19; prevention p. 22; collaboration p. 24; future advanced-attestation holders p. 27; adjustment/cessation p. 29; renewal p. 31; substitution p. 32.

The guide explicitly distinguishes future attestation holders, collaborative pathways, and limits including no diagnostic authority in its collaborative/advanced sections. Do not turn illustrative guide scenarios into automatically approved clinical rules or complete lists of conditions.

### S5 — OPQ October preparation notice

https://www.opq.org/nouvelles/preparez-vous-a-lelargissement-de-vos-activites-professionnelles/

Retrieved. Confirms preparation for the expanded activities **from 9 December** and directs professionals to tools/guides. Official search indexing displays **2026/10/16**; extracted article body does not itself display that date. Do not use indexing metadata as a substituted legal effective date.

### S6 — OPQ mandatory continuing-education page: internally stale implementation warning

https://www.opq.org/pratique-professionnelle/formation-continue/formation-continue-obligatoire/pl67-form-obligatoire/

Retrieved. It still says the implementing regulation is not in force **and its date is unknown**. The first part is consistent with the cutoff; the unknown-date assertion conflicts with final regulation S2 and dated OPQ statement S3. Treat this as a stale passage, not evidence that commencement remains unscheduled.

The page separately states that the general expanded-activities course is mandatory for members other than retirees, is **not a prerequisite** to exercising the new activities, and must be passed by **31 March 2028**. This course is not interchangeable with the specific attestation required for advanced prescribing or drug administration. Verify continuing-education details before operational use because the page also contains stale implementation material.

### S7 — RAMQ archive access limitation

https://www.ramq.gouv.qc.ca/fr/professionnels/pharmacien-pharmacienne/infolettres

Direct extraction returned HTTP 403. No PL67-specific payable tariff, billing code, frequency rule, claim instruction, or signed remuneration agreement was independently verified from RAMQ in this audit. Do not infer their absence from this access failure. S2 establishes scheduled insurance-law changes, not complete operational billing eligibility.

### S8 — INESSS source families already configured locally

https://www.inesss.qc.ca/formations-et-outils/outils-cliniques/outils-par-types/guides-dusage-optimal.html

https://www.inesss.qc.ca/publications/repertoire-des-publications.html

These are discovery seeds from the local manifest, not PL67 legal evidence. No condition-specific INESSS recommendation was validated for this audit. A search for PL67-specific INESSS material did not identify a verified implementation authority; that is not proof that no relevant tools exist. INESSS guidance must be attached separately to any later condition/drug-specific candidate, with document/version/page and human review.

## 3. Confirmed scheduled scope, not patient guidance

The following describes **the final regulation scheduled for 9 December 2026**, not general permission on 29 October 2026. Existing powers may overlap; the full pre-commencement regulatory baseline was not reconstructed here.

| Area | Confirmed scope and essential limits | Evidence |
|---|---|---|
| Common-problem prescribing | Schedule-I drug prescribing is criteria-based, not an unrestricted diagnosis or a fixed exhaustive list. All five characteristics matter: high prevalence; typical/easily identifiable and assessable signs or symptoms; favorable evolution with time-limited treatment/follow-up; low short-term deterioration risk; low harm risk considering condition, treatment, health, diseases and socioeconomic/environmental/individual factors. | S2, s. 2(1) |
| Chronic disease | Disease must already be diagnosed by a professional authorized to diagnose and prescribe, with low short-term deterioration risk. | S2, s. 2(2) |
| Prevention | Prescribing to prevent diseases, health conditions, signs or symptoms; not evidence of unrestricted prescribing in every situation. | S2, s. 2(3) |
| Other prescribing pathways | Authorized-prescriber order; consultation request; advanced partnership agreement. Emergency beta-adrenergic agonist is an explicit separate pathway. OTC prescribing has its own definition. | S2, ss. 3–5 |
| Advanced attestation | Section 6 describes broader authority for an attestation holder, but the required attestation must be issued under the appropriate regulation. Future pathway; no assumption of present credential availability. | S2, s. 6; S3; S4 p. 27 |
| Substitution | Same common name and specified reference-biologic/biosimilar exchanges under s. 7; different-drug substitutions under s. 8 have enumerated triggers. Adverse-effect substitution requires clinical necessity and inability to reach the prescriber in time. Other triggers include Québec shortage, administration problem, official withdrawal, unavailability in the treating institution, and insurance noncoverage subject to listed-drug replacement. Notice to patient and chart entry required. | S2, ss. 7–9 |
| Administration | Enumerated routes and purposes: demonstration, vaccination, treatment under an order, emergency. Requires OPQ training attestation and a valid specified resuscitation-training attestation. No blanket permission for every route or practitioner. | S2, ss. 10–11 |
| Sampling | Instrument introduced into the pharynx or beyond the nasal vestibule. Sampling authority alone does not validate any test, diagnosis or downstream prescription. | S2, s. 12 |
| Consultation | Request from an authorized prescriber; written pharmacist response; activities within the consultation require requesting professional's agreement. | S2, ss. 13–14 |
| Advanced partnership | Physician or specialized nurse practitioner; shared patient population and same patient record; written agreement with required content, escalation, communication, review, duration/termination and OPQ reporting/copy obligations. | S2, ss. 15–17 |
| Assessment, tests, adjustment/cessation and renewal | Amended statute and future OPQ guide cover these distinct activities. Renewal-ceiling removal has a different statutory commencement treatment from the deferred changes. No generic unlimited-care permission should be derived from a summary. | S1, ss. 51, 87; S4 |
| Communication | When circumstances justify, inform the professional responsible for clinical follow-up or initial prescriber. More specific notice/record obligations also apply to particular activities. | S2, ss. 1, 9, 13–17 |

## 4. What the clinical-assistance graph must model

These are coverage requirements, not a schema change or approved clinical content:

1. **Separate temporal legal states:** enacted statute; provision-level in-force date; adopted/published regulation; scheduled future commencement; draft/superseded document; attestation framework pending/unverified. Store both valid-time and retrieval-time. Never activate a future rule because its PDF is online.
2. **Exact authority/provenance:** jurisdiction Québec, profession, instrument identifier, provision, URL, quote/page, publication date, effective date, amendment/replacement edges, source hash/version, conflict and uncertainty. Distinguish legal text from OPQ interpretation and INESSS recommendation.
3. **Act and pathway:** assessment, tests, sampling, prescribing, adjustment/cessation, renewal, substitution, administration; autonomous common-problem/chronic/prevention pathway versus order, consultation, partnership, or advanced attestation. One act does not automatically authorize another.
4. **Patient/context eligibility as evaluated facts:** all five common-problem criteria; diagnosed-by whom and when; stability and risk; available information; practitioner competence; follow-up feasibility. Unknown is not true. No automatic diagnostic claim.
5. **Practitioner eligibility:** active professional status and required attestation type/validity, separate from degree and general continuing education. Track site readiness separately from legal scope.
6. **Medication and procedure restrictions:** schedule, prescription status, route, purpose, substitution trigger, prescriber contact, listed-medication linkage where relevant. Provincial permission does not establish compliance with other applicable drug restrictions; those remain unverified here.
7. **Coordination/workflow:** consultation request and agreement, written response, shared record, partnership terms, escalation triggers, patient notification, chart documentation, follow-up responsibility and communication.
8. **Independent reimbursement layer:** service insurance regime, insured-person/program eligibility, service date, medicine-list linkage, covered act versus drug versus on-site test cost, applicable tariff/code/frequency/exclusions and their own effective dates. `legallyPermitted`, `locallyAvailable`, `clinicallyAppropriate` and `reimbursable` must remain different assertions.
9. **Human review gates:** preserve `needsHumanReview` and `reviewStatus: human_review`. Legal-source extraction and matching provenance do not confer clinical approval, payer eligibility or permission to share.

## 5. Coverage gaps and claims to reject or qualify

- **Reject:** “Loi 67 has been fully in force since November 2024.” Section 87 expressly says otherwise.
- **Reject:** “The main implementing regulation is still awaiting adoption / its effective date is unknown.” Final S2 supersedes that status; S6 contains a stale statement.
- **Reject:** “Everything starts on 9 December 2026.” Many deferred changes do; renewal-duration ceiling removal has distinct commencement treatment, and advanced-attestation readiness is separate.
- **Reject:** “Pharmacists can diagnose any common illness / prescribe any drug.” The regulation imposes pathway-specific conditions; no unrestricted diagnostic authority was established.
- **Reject:** “A master's automatically confers section 6 authority.” Required attestation and its regulatory framework are separate.
- **Reject:** “All pharmacies will offer every new service from day one.” OPQ explicitly says progressive deployment.
- **Reject:** “Legal authority means free service / reimbursable test / payable RAMQ claim.” Coverage, costs, eligibility and billing conditions differ; no operational tariff was verified.
- **Unverified:** the complete as-of-cutoff baseline of P-10 and every extant regulation, intervening 2026 amendments, all later amendments/errata after the Gazette issue, and the exhaustive status of the advanced-attestation regulation. The current Légis Québec HTML fetch did not expose readable statutory text in this environment; authoritative annual statute and Gazette PDFs were used instead.
- **Unverified:** condition-specific INESSS guideline versions, red flags, drug choices/doses, test performance, patient exclusions and follow-up intervals. None are approved or inferred by this audit.
- **Collector gaps:** missing OPQ/Gazette/legal sources; no explicit future-effective/stale-page conflict handling evidenced by the manifest; RAMQ 403 prevents reliable operational-payment coverage; future-dated verification metadata cannot support the cutoff. The manifest's INESSS path filters also do not establish complete clinical-topic coverage.

## Disposition

Documentation only. No candidates approved, no clinical graph mutated, no source configuration changed, no receipts signed, and nothing published. Before operational reliance, a qualified human must verify provision-level current law, advanced-attestation status, condition-specific evidence and RAMQ payment instructions against the actual service date.
