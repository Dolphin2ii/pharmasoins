import test from "node:test";
import assert from "node:assert/strict";
import { searchEvidence, getEvidence } from "../evidence.mjs";

const id = "https://aipharmagent.com/ka/candidate-123:1:1";
const candidate = (changes = {}) => Object.fromEntries(Object.entries({
  id, type: "https://aipharmagent.com/ontology#ClinicalCandidate", claim: "Monitor warfarin", topic: "Anticoagulation",
  sourceDocument: "https://example.org/guideline", sourceQuote: "Monitor warfarin after dose changes.", reviewStatus: "reviewed", needsHumanReview: "false", ...changes,
}).map(([key, value]) => [key, { type: ["id", "type", "sourceDocument"].includes(key) ? "uri" : "literal", value }]));
const automated = (changes = {}) => candidate({
  reuseEligibilityHash: "d".repeat(64), reusePolicy: "CC-BY-4.0",
  reuseRightsUrl: "https://example.org/rights", reuseRightsQuote: "Synthetic permission quotation retained exactly.",
  reuseRightsLocator: "Rights page, paragraph 1", reuseAttribution: "Synthetic publisher attribution",
  reviewStatus: "automatically-curated", needsHumanReview: "true",
  publicationStatus: "automatically curated; not human verified", humanVerification: "not-human-verified",
  sourceHash: "a".repeat(64), proposalHash: "b".repeat(64), promptVersion: "c".repeat(64),
  sourceDraft: `urn:aipharmagent:source-draft:${"a".repeat(64)}`,
  curatorProposal: `urn:aipharmagent:curator-proposal:${"b".repeat(64)}`,
  sourceEvidence: JSON.stringify([{ sourceDocument: "https://example.org/guideline", sourceQuote: "Monitor warfarin after dose changes.", pageNumber: null }]),
  ...changes,
});
const isWarnings = (sparql) => sparql.includes("SELECT DISTINCT ?id ?warning");
const respond = (...rows) => async (_method, _route, { sparql }) => ({ result: { type: "bindings", bindings: isWarnings(sparql) ? [] : rows } });

test("search uses fixed SWM graph, bounded typed source-backed projection", async () => {
  let calls = 0;
  const rows = await searchEvidence({ term: "warfarin", topic: "Anticoagulation", limit: 2 }, async (method, route, body, options) => {
    calls++;
    if (isWarnings(body.sparql)) return { result: { bindings: [] } };
    assert.equal(method, "POST"); assert.equal(route, "/api/query");
    assert.equal(body.contextGraphId, "aipharmagent"); assert.equal(body.view, "shared-working-memory");
    assert.equal(options.timeoutMs, 20000);
    if (body.sparql.includes("onto:ClinicalClaim")) return { result: { bindings: [] } };
    assert.match(body.sparql, /VALUES \?type \{ pharm:ClinicalCandidate \}/);
    assert.match(body.sparql, /pharm:sourceDocument \?sourceDocument ; pharm:sourceQuote \?sourceQuote/);
    assert.match(body.sparql, /FILTER NOT EXISTS.*pharm:SourceDraft/);
    assert.match(body.sparql, /otherStatus/); assert.match(body.sparql, /otherFlag/);
    assert.match(body.sparql, /LIMIT 2$/); assert.doesNotMatch(body.sparql, /SELECT \*/);
    return { result: { type: "bindings", bindings: [candidate()] } };
  });
  // One query per schema (curated + legacy) and one warnings hydration.
  assert.equal(calls, 3); assert.equal(rows.length, 1); assert.equal(rows[0].needsHumanReview, false);
});

test("hydrates all selected evidence warnings without consuming quote slots", async () => {
  const other = `${id}other`;
  let calls = 0;
  const items = await searchEvidence({ term: "warfarin", limit: 2 }, async (_method, _route, body, options) => {
    calls++;
    assert.equal(body.contextGraphId, "aipharmagent");
    assert.equal(body.view, "shared-working-memory");
    assert.equal(options.timeoutMs, 20000);
    if (body.sparql.includes("onto:ClinicalClaim")) return { result: { bindings: [] } };
    if (!isWarnings(body.sparql)) return { result: { bindings: [candidate(), candidate({ id: other, sourceQuote: "Monitor warfarin carefully." })] } };
    assert.ok(body.sparql.includes(`<${id}> <${other}>`));
    assert.match(body.sparql, /LIMIT 401$/);
    assert.doesNotMatch(body.sparql, /OPTIONAL|FILTER/);
    return { result: { bindings: [
      { id, warning: JSON.stringify("First caveat\nSecond line") },
      { id, warning: { value: "Another caveat" } },
      { id: other, warning: { value: "Other quote caveat" } },
      { id, warning: { value: "Another caveat" } },
    ] } };
  });
  assert.equal(calls, 3);
  assert.deepEqual(items.map((item) => item.curatorWarnings), [["First caveat\nSecond line", "Another caveat"], ["Other quote caveat"]]);
  const item = await getEvidence({ id }, respond(candidate()));
  assert.deepEqual(item.curatorWarnings, []);
});

test("warning hydration fails closed on malformed, unsafe, excessive or failed responses", async () => {
  const run = (response) => getEvidence({ id }, async (_method, _route, { sparql }) => {
    if (!isWarnings(sparql)) return { result: { bindings: [candidate()] } };
    if (response instanceof Error) throw response;
    return response;
  });
  await assert.rejects(run({}), /Invalid evidence warnings response/);
  await assert.rejects(run(new Error("warning query unavailable")), /unavailable/);
  for (const row of [null, {}, { id, warning: '"bad' }, { id: `${id}unknown`, warning: "Caveat" }, ...["", " ", "x".repeat(2001), "bad\u0000text", "NAM: ABCD12345678"].map((warning) => ({ id, warning: { value: warning } }))]) {
    await assert.rejects(run({ result: { bindings: [row] } }), /Invalid evidence warning/);
  }
  await assert.rejects(run({ result: { bindings: Array.from({ length: 21 }, (_, i) => ({ id, warning: { value: `Caveat ${i}` } })) } }), /per-item limit/);
  await assert.rejects(run({ result: { bindings: Array.from({ length: 401 }, () => ({ id, warning: { value: "Caveat" } })) } }), /result limit/);
  const twenty = Array.from({ length: 20 }, (_, i) => ({ id, warning: { value: `Caveat ${i}` } }));
  assert.equal((await run({ result: { results: { bindings: twenty } } })).curatorWarnings.length, 20);
});

test("optional provenance survives retrieval and invalid present values reject the item", async () => {
  const sourceHash = "a".repeat(64), proposalHash = "b".repeat(64), promptVersion = "c".repeat(64);
  const provenance = { sourceHash, proposalHash, promptVersion, sourceDraft: `urn:aipharmagent:source-draft:${sourceHash}`, curatorProposal: `urn:aipharmagent:curator-proposal:${proposalHash}` };
  const item = await getEvidence({ id }, async (_method, _route, { sparql }) => {
    if (isWarnings(sparql)) return { result: { bindings: [] } };
    for (const field of Object.keys(provenance)) assert.ok(sparql.includes(`OPTIONAL { ?id pharm:${field} ?${field} }`));
    return { result: { bindings: [candidate(provenance)] } };
  });
  for (const [key, expected] of Object.entries(provenance)) assert.equal(item[key], expected);
  for (const key of Object.keys(provenance)) {
    for (const bad of ["bad", "x".repeat(200), undefined]) assert.equal(await getEvidence({ id }, respond(candidate({ ...provenance, [key]: bad }))), null);
  }
  assert.equal(await getEvidence({ id }, respond(candidate({ ...provenance, sourceDraft: `urn:aipharmagent:source-draft:${proposalHash}` }))), null);
});

test("automated SWM evidence retains complete provenance, citations and explicit use-time warning", async () => {
  const item = await getEvidence({ id }, respond(automated()));
  assert.equal(item.reviewStatus, "automatically-curated");
  assert.equal(item.needsHumanReview, true);
  assert.equal(item.publicationStatus, "automatically curated; not human verified");
  assert.equal(item.humanVerification, "not-human-verified");
  assert.equal(item.sourceEvidence.length, 1);
  assert.match(item.useTimeWarning, /pharmacist.*at use time/);
  assert.deepEqual(item.curatorWarnings, []);
  const legacy = await getEvidence({ id }, respond(candidate()));
  assert.equal(legacy.reviewStatus, "reviewed");
  assert.equal(legacy.humanVerification, undefined);
});

test("automated readers reject missing fingerprints, inconsistent labels and review flags", async () => {
  for (const key of ["sourceHash", "proposalHash", "promptVersion", "sourceDraft", "curatorProposal", "sourceEvidence", "publicationStatus", "humanVerification", "reuseEligibilityHash", "reusePolicy", "reuseRightsUrl", "reuseRightsQuote", "reuseRightsLocator", "reuseAttribution"]) {
    const row = automated(); delete row[key];
    assert.equal(await getEvidence({ id }, respond(row)), null, key);
  }
  for (const changes of [{ needsHumanReview: "false" }, { reviewStatus: "reviewed" }, { humanVerification: "human-verified" }, { publicationStatus: "human reviewed" }, { sourceEvidence: "[]" }, { sourceHash: "bad" }]) {
    assert.equal(await getEvidence({ id }, respond(automated(changes))), null);
  }
  for (const changes of [{ publicationStatus: "automatically curated; not human verified" }, { humanVerification: "not-human-verified" }]) {
    assert.equal(await getEvidence({ id }, respond(candidate(changes))), null);
  }
});

test("reader preserves rights provenance and rejects unsafe or unsupported automatic rights bases", async () => {
  for (const reusePolicy of ["OPQ-partial-reproduction", "CC-BY-4.0", "CC0-1.0"]) {
    const item = await getEvidence({ id }, respond(automated({ reusePolicy })));
    assert.equal(item.reusePolicy, reusePolicy);
    for (const key of ["reuseEligibilityHash", "reuseRightsUrl", "reuseRightsQuote", "reuseRightsLocator", "reuseAttribution"]) assert.equal(item[key], automated()[key].value);
    assert.equal(item.sourceDocument, "https://example.org/guideline");
  }
  for (const changes of [
    { reuseEligibilityHash: "bad" }, { reusePolicy: "custom" },
    ...["http://example.org/rights", "file:///private/rights", "https://127.0.0.1/rights", "https://user:secret@example.org/rights", "urn:private:rights"].map(reuseRightsUrl => ({ reuseRightsUrl })),
    ...["reuseRightsQuote", "reuseRightsLocator", "reuseAttribution"].flatMap(key => ["", "NAM: ABCD12345678", "bad\u0000text"].map(value => ({ [key]: value }))),
    { reuseRightsQuote: "x".repeat(12001) }, { reuseRightsLocator: "x".repeat(501) }, { reuseAttribution: "x".repeat(2001) },
  ]) assert.equal(await getEvidence({ id }, respond(automated(changes))), null);
});

test("query excludes conflicting statuses and flags and requires automated provenance in SWM", async () => {
  await getEvidence({ id }, async (_method, _route, body) => {
    assert.equal(body.view, "shared-working-memory");
    assert.match(body.sparql, /otherStatus\) != STR\(\?reviewStatus/);
    assert.match(body.sparql, /otherFlag\) != STR\(\?needsHumanReview/);
    assert.match(body.sparql, /otherPublication/);
    assert.match(body.sparql, /otherVerification/);
    assert.ok(body.sparql.indexOf('OPTIONAL { ?id pharm:publicationStatus') < body.sparql.indexOf('FILTER NOT EXISTS { ?id pharm:publicationStatus'));
    for (const key of ['reuseEligibilityHash', 'reusePolicy', 'reuseRightsUrl', 'reuseRightsQuote', 'reuseRightsLocator', 'reuseAttribution']) assert.ok(body.sparql.includes(`OPTIONAL { ?id pharm:${key} ?${key} }`));
    assert.ok(body.sparql.includes('isIRI(?reuseRightsUrl)'));
    for (const key of ["sourceHash", "proposalHash", "promptVersion", "sourceDraft", "curatorProposal", "sourceEvidence"]) assert.ok(body.sparql.includes(`BOUND(?${key})`));
    assert.match(body.sparql, /FILTER NOT EXISTS.*pharm:SourceDraft/);
    return { result: { bindings: [] } };
  });
});

test("malicious literals remain escaped inside generated filters", async () => {
  const term = 'xx") } UNION { ?s ?p ?o } #\\';
  await searchEvidence({ term, topic: term }, async (_method, _route, { sparql }) => {
    assert.ok(sparql.includes(JSON.stringify(term.toLowerCase())));
    return { result: { bindings: [] } };
  });
});

test("rejects invalid input before any daemon access", async () => {
  const request = async () => assert.fail("must not call daemon");
  for (const term of [null, 2, "a", " ", "x".repeat(121), "ab\ncd", "ab\u0000", "ab\u007f", "ab\u0085"]) await assert.rejects(searchEvidence({ term }, request), /Invalid term/);
  for (const limit of [0, 21, 1.5, "2", null]) await assert.rejects(searchEvidence({ term: "ab", limit }, request), /Invalid limit/);
  await assert.rejects(searchEvidence({ term: "ab", topic: "x\nxx" }, request), /Invalid topic/);
  for (const bad of ["urn:test:1", "https://evil.example/ka/a", "https://aipharmagent.com/ka/x> } UNION {", "https://aipharmagent.com/ka/", "https://aipharmagent.com/ka/x\n"]) await assert.rejects(getEvidence({ id: bad }, request), /Invalid evidence id/);
});

test("filters unreviewed, missing evidence, wrong type and oversized rows", async () => {
  for (const changes of [{ reviewStatus: "draft" }, { reviewStatus: "pass" }, { reviewStatus: "human_review" }, { needsHumanReview: "true" }, { sourceQuote: "" }, { sourceDocument: "" }, { sourceDocument: "not-an-iri" }, { claim: "" }, { type: "https://aipharmagent.com/ontology#SourceDraft" }, { id: "https://elsewhere.example/a" }, { sourceQuote: "x".repeat(12001) }]) {
    assert.deepEqual(await searchEvidence({ term: "warfarin" }, respond(candidate(changes))), []);
  }
  const missing = candidate(); delete missing.sourceQuote;
  assert.deepEqual(await searchEvidence({ term: "warfarin" }, respond(missing)), []);
});

test("get returns matching evidence only and uses safely validated ID", async () => {
  const result = await getEvidence({ id }, async (_method, _route, { sparql }) => {
    if (isWarnings(sparql)) return { result: { bindings: [] } };
    assert.ok(sparql.includes(`VALUES ?id { <${id}> }`)); assert.match(sparql, /LIMIT 1$/);
    return { result: { bindings: [candidate()] } };
  });
  assert.equal(result.id, id);
  assert.equal(await getEvidence({ id }, respond(candidate({ id: `${id}other` }))), null);
  assert.equal(await getEvidence({ id }, respond()), null);
});

test("empty SWM is honest; malformed, oversized and failed responses do not fall back", async () => {
  let calls = 0;
  assert.deepEqual(await searchEvidence({ term: "warfarin" }, async () => { calls++; return { result: { bindings: [] } }; }), []);
  assert.equal(calls, 2);
  await assert.rejects(searchEvidence({ term: "warfarin" }, async () => ({})), /Invalid evidence query response/);
  await assert.rejects(searchEvidence({ term: "warfarin", limit: 1 }, respond(candidate(), candidate())), /exceeded result limit/);
  await assert.rejects(searchEvidence({ term: "warfarin" }, async () => { throw new Error("unavailable"); }), /unavailable/);
  assert.equal((await searchEvidence({ term: "warfarin" }, async (_method, _route, { sparql }) => ({ results: { bindings: isWarnings(sparql) ? [] : [candidate()] } }))).length, 1);
  assert.deepEqual(await searchEvidence({ term: "not found" }, respond(candidate())), []);
});

test("scheduled legal evidence remains visible with date-only applicability and retained metadata", async () => {
  const metadata = { legalStatus: "scheduled", effectiveDate: "2026-12-09", endDate: "2027-12-31" };
  const [item] = await searchEvidence({ term: "warfarin", asOf: "2026-10-29" }, async (_method, _route, { sparql }) => {
    if (isWarnings(sparql)) return { result: { bindings: [] } };
    if (sparql.includes("onto:ClinicalClaim")) return { result: { bindings: [] } };
    for (const field of ["legalStatus", "effectiveDate", "endDate"]) assert.ok(sparql.includes(`OPTIONAL { ?id pharm:${field} ?${field}`));
    return { result: { bindings: [candidate(metadata)] } };
  });
  for (const [key, value] of Object.entries(metadata)) assert.equal(item[key], value);
  assert.equal(item.applicability.status, "future");
  assert.equal(item.applicability.asOf, "2026-10-29");
  assert.equal(item.applicability.authority, false);
  assert.match(item.applicability.label, /enacted law does not establish.*in force/);
  assert.match(item.applicability.label, /No clinical authorization or billing eligibility/);
});

test("date boundaries are inclusive and never establish authorization", async () => {
  for (const [asOf, status] of [["2026-12-08", "future"], ["2026-12-09", "current-date-only"], ["2026-12-31", "current-date-only"], ["2027-01-01", "expired"]]) {
    const item = await getEvidence({ id, asOf }, respond(candidate({ legalStatus: "scheduled", effectiveDate: "2026-12-09", endDate: "2026-12-31" })));
    assert.equal(item.applicability.status, status);
    assert.equal(item.applicability.asOf, asOf);
    assert.equal(item.applicability.authority, false);
    assert.equal(item.authorized, undefined);
    assert.equal(item.billable, undefined);
  }
});

test("missing, invalid, and contradictory dates are unknown even for enacted laws", async () => {
  for (const dates of [{}, { endDate: "2020-01-01" }, { effectiveDate: "2026-02-29" }, { effectiveDate: "2026-04-31" }, { effectiveDate: "2026-12-09T00:00:00Z" }, { effectiveDate: "0000-01-01" }, { effectiveDate: "2026-1-01" }, { effectiveDate: "2020-01-01", endDate: "bad" }, { effectiveDate: "2027-01-01", endDate: "2026-01-01" }]) {
    const item = await getEvidence({ id, asOf: "2026-10-29" }, respond(candidate({ legalStatus: "enacted", ...dates })));
    assert.equal(item.applicability.status, "unknown");
    assert.equal(item.applicability.authority, false);
    assert.equal(item.legalStatus, "enacted");
    for (const [key, value] of Object.entries(dates)) assert.equal(item[key], value);
  }
  const leapDay = await getEvidence({ id, asOf: "2024-02-29" }, respond(candidate({ effectiveDate: "2024-02-29" })));
  assert.equal(leapDay.applicability.status, "current-date-only");
});

test("asOf defaults to UTC today and rejects invalid dates before retrieval", async () => {
  const before = new Date().toISOString().slice(0, 10);
  const item = await getEvidence({ id }, respond(candidate()));
  const after = new Date().toISOString().slice(0, 10);
  assert.ok([before, after].includes(item.applicability.asOf));
  assert.equal(item.applicability.status, "unknown");
  const request = async () => assert.fail("must not call daemon");
  for (const asOf of [null, 20261029, "2026-02-29", "2026-13-01", "2026-10-29T00:00:00Z", "2026-10-29\n", "0000-01-01"]) {
    await assert.rejects(getEvidence({ id, asOf }, request), /Invalid asOf/);
    await assert.rejects(searchEvidence({ term: "warfarin", asOf }, request), /Invalid asOf/);
  }
});

test('decodes actual local daemon N-Triples-style literal strings', async () => {
  const standard = candidate();
  const local = Object.fromEntries(Object.entries(standard).map(([key, cell]) => [key, cell.type === 'literal' ? JSON.stringify(cell.value) : cell.value]));
  const result = await searchEvidence({ term: 'warfarin' }, respond(local));
  assert.equal(result.length, 1);
  assert.equal(result[0].reviewStatus, 'reviewed');
  assert.equal(result[0].claim, 'Monitor warfarin');
  assert.equal(result[0].needsHumanReview, false);
});

test('whitespace-padded effective dates remain unknown', async () => {
  const results = await searchEvidence({ term: 'warfarin', asOf: '2026-10-29' }, respond(candidate({ effectiveDate: '2026-12-09 ' })));
  assert.equal(results[0].applicability.status, 'unknown');
  await assert.rejects(searchEvidence({ term: 'warfarin', asOf: '2026-10-29 ' }), /Invalid asOf/);
});

test('known patient identifiers are rejected before reference search reaches the daemon', async () => {
  let calls = 0;
  for (const term of ['NAM: ABCD12345678', 'Date de naissance: 1980-03-12']) {
    await assert.rejects(searchEvidence({ term }, async () => { calls++; return {}; }), /Patient-identifying/);
  }
  assert.equal(calls, 0);
});

test("retrieves complete separate passages as one logical result without extra queries", async () => {
  const passages = [
    { sourceDocument: "https://example.org/guideline", sourceQuote: "Monitor warfarin after dose changes.", pageNumber: 2 },
    { sourceDocument: "https://example.org/appendix", sourceQuote: "Additional monitoring requires pharmacist review.", pageNumber: 7 },
  ];
  let calls = 0;
  const request = async (_method, _route, { sparql, view, contextGraphId }) => {
    calls++;
    assert.equal(view, "shared-working-memory");
    assert.equal(contextGraphId, "aipharmagent");
    if (isWarnings(sparql)) return { result: { bindings: [{ id, warning: "Applies to the entire claim." }] } };
    if (sparql.includes("onto:ClinicalClaim")) return { result: { bindings: [] } };
    assert.match(sparql, /OPTIONAL \{ \?id pharm:sourceEvidence \?sourceEvidence \}/);
    return { result: { bindings: [candidate({ pageNumber: "2", sourceEvidence: JSON.stringify(passages) })] } };
  };
  const [item] = await searchEvidence({ term: "pharmacist", limit: 1 }, request);
  assert.equal(calls, 3);
  assert.deepEqual(item.sourceEvidence, passages);
  assert.equal(item.sourceQuote, passages[0].sourceQuote);
  assert.deepEqual(item.curatorWarnings, ["Applies to the entire claim."]);
  assert.deepEqual((await getEvidence({ id }, request)).sourceEvidence, passages);
  const legacy = await getEvidence({ id }, respond(candidate()));
  assert.equal(Object.hasOwn(legacy, "sourceEvidence"), false);
});

test("malformed, mismatched, unsafe or incomplete passage lists never expose a partial claim", async () => {
  const first = { sourceDocument: "https://example.org/guideline", sourceQuote: "Monitor warfarin after dose changes.", pageNumber: null };
  const second = { sourceDocument: "https://example.org/appendix", sourceQuote: "Additional source passage for synthetic testing.", pageNumber: 7 };
  const lists = [
    [], Array(11).fill(first), [{ ...first, sourceQuote: "Different first quotation." }],
    [{ ...first, pageNumber: 1 }], [{ ...first, sourceDocument: "https://example.org/other" }],
    [first, { ...second, sourceQuote: "NAM: ABCD12345678" }],
    [first, { ...second, sourceQuote: "Broken\u0000quotation." }],
    [first, { ...second, pageNumber: 0 }], [first, { ...second, extra: true }],
    [first, { ...second, sourceDocument: "file:///private/source.pdf" }],
    [first, { ...second, sourceDocument: "https://user:secret@example.org/source" }],
    [first, { ...second, sourceDocument: "http://example.org/source" }],
    [first, { ...second, sourceDocument: "https://127.0.0.1/source" }],
    [first, { ...second, sourceDocument: "urn:aipharmagent:contribution:synthetic" }],
    [first, { ...second, sourceDocument: "urn:aipharmagent:aqpp-msss-2025:slide" }],
    [first, { ...second, sourceDocument: "urn:private:patient:synthetic" }],
  ];
  for (const sourceEvidence of ["bad JSON", "null", "{}", undefined, ...lists.map(JSON.stringify)]) {
    assert.equal(await getEvidence({ id }, respond(candidate({ sourceEvidence }))), null);
  }
  const escaped = JSON.stringify([first, { ...second, sourceQuote: "NAM: ABCD12345678" }]).replace("ABCD", "\\u0041BCD");
  assert.equal(await getEvidence({ id }, respond(candidate({ sourceEvidence: escaped }))), null);
});

test('SWM readers retain exact INESSS attribution/noncommercial policies', async () => {
  for (const reusePolicy of ['INESSS-attribution', 'INESSS-noncommercial-attribution']) {
    const item = await getEvidence({ id }, respond(automated({ reusePolicy })));
    assert.equal(item.reusePolicy, reusePolicy);
    assert.equal(item.reuseAttribution, 'Synthetic publisher attribution');
    assert.equal(item.publicationStatus, 'automatically curated; not human verified');
  }
});

// ---- Slice R3: legacy `https://aipharmagent.org/onto#ClinicalClaim` SWM retrieval ----
const legacyId = "https://aipharmagent.org/claim/pl67-2024-c31-presentation/c08";
const legacyRow = (changes = {}) => ({
  id: legacyId, type: "https://aipharmagent.org/onto#ClinicalClaim",
  claim: '"Le projet de loi 67 ajoute le paragraphe 11° à l’article 17 de la Loi sur la pharmacie."@fr',
  sourceQuote: '"« 11° prescrire un médicament. »;"@fr',
  sourceDocument: "https://aipharmagent.org/doc/pl67-2024-c31-presentation",
  topic: "https://aipharmagent.org/topic/prescription",
  appliesTo: "https://aipharmagent.org/concept/prescription",
  pageNumber: '"15"',
  documentTitle: '"Projet de loi no 67 — Loi modifiant le Code des professions — Présentation"@fr',
  ...changes,
});
const isLegacy = (sparql) => sparql.includes("onto:ClinicalClaim");

test("legacy SWM claims are returned scraper-extracted, never reviewed or human verified", async () => {
  const rows = await searchEvidence({ term: "Loi 67", limit: 3 }, async (_method, _route, { sparql }) => {
    if (isWarnings(sparql)) return { result: { bindings: [] } };
    if (!isLegacy(sparql)) return { result: { bindings: [] } };
    assert.match(sparql, /onto:statement/);
    assert.match(sparql, /prov:wasDerivedFrom/);
    assert.match(sparql, /a onto:ClinicalClaim/);
    assert.doesNotMatch(sparql, /SourceDraft/);
    return { result: { bindings: [legacyRow(), legacyRow({ appliesTo: "https://aipharmagent.org/concept/activites-reservees" })] } };
  });
  assert.equal(rows.length, 1, "appliesTo rows collapse into one claim");
  const [item] = rows;
  assert.equal(item.type, "https://aipharmagent.org/onto#ClinicalClaim");
  assert.equal(item.reviewStatus, "scraper-extracted");
  assert.equal(item.needsHumanReview, true);
  assert.equal(item.publicationStatus, "scraper-extracted; not human verified");
  assert.equal(item.humanVerification, "not-human-verified");
  assert.notEqual(item.reviewStatus, "reviewed");
  assert.equal(item.claim, "Le projet de loi 67 ajoute le paragraphe 11° à l’article 17 de la Loi sur la pharmacie.");
  assert.equal(item.sourceQuote, "« 11° prescrire un médicament. »;");
  assert.equal(item.topic, "prescription");
  assert.deepEqual(item.appliesTo, ["activites-reservees", "prescription"]);
  assert.equal(item.pageNumber, "15");
  assert.equal(item.documentTitle, "Projet de loi no 67 — Loi modifiant le Code des professions — Présentation");
  assert.equal(item.sourceDocument, "https://aipharmagent.org/doc/pl67-2024-c31-presentation");
  assert.match(item.useTimeWarning, /pharmacist must verify/i);
  assert.equal(item.applicability.authority, false);
});

test("filenames and document titles are searchable, including compacted variants", async () => {
  const sparqls = [];
  const rows = await searchEvidence({ term: "PL 67", limit: 2 }, async (_method, _route, { sparql }) => {
    sparqls.push(sparql);
    if (isWarnings(sparql)) return { result: { bindings: [] } };
    if (!isLegacy(sparql)) return { result: { bindings: [] } };
    return { result: { bindings: [legacyRow({ claim: '"Autre énoncé."@fr', documentTitle: '"Projet de loi no 67"@fr' })] } };
  });
  const legacy = sparqls.find(isLegacy);
  // `PL 67` alone never appears in the stored text; the compacted `pl67` matches the document IRI.
  assert.match(legacy, /"pl67"/);
  assert.match(legacy, /STR\(\?sourceDocument\)/);
  assert.match(legacy, /STR\(\?documentTitle\)/);
  assert.match(legacy, /STR\(\?appliesTo\)/);
  assert.equal(rows.length, 1);
});

test("legacy claims carrying patient identifiers are withheld, and an unknown urn id is honest", async () => {
  const rows = await searchEvidence({ term: "prescrire", limit: 2 }, async (_method, _route, { sparql }) => {
    if (isWarnings(sparql)) return { result: { bindings: [] } };
    if (!isLegacy(sparql)) return { result: { bindings: [] } };
    return { result: { bindings: [legacyRow({ claim: '"Patient: Jean Tremblay — 11° prescrire un médicament."@fr' })] } };
  });
  assert.deepEqual(rows, []);
  assert.equal(await getEvidence({ id: legacyId }, async (_method, _route, { sparql }) => {
    if (isWarnings(sparql)) return { result: { bindings: [] } };
    return { result: { bindings: [legacyRow()] } };
  }).then((item) => item?.id), legacyId);
  assert.equal(await getEvidence({ id: "urn:pharmagent:ains-risque-gi-eleve" }, respond()), null);
  await assert.rejects(getEvidence({ id: "https://example.org/claim/1" }, respond()), /Invalid evidence id/);
});

test("a legacy claim keeps every appliesTo concept despite the claim limit", async () => {
  const concepts = ["ains-non-selectif", "coxib", "aas"];
  const sparqls = [];
  const rows = await searchEvidence({ term: "AINS", limit: 1 }, async (_method, _route, { sparql }) => {
    sparqls.push(sparql);
    if (isWarnings(sparql)) return { result: { bindings: [] } };
    if (!isLegacy(sparql)) return { result: { bindings: [] } };
    return { result: { bindings: concepts.map((concept) => legacyRow({ appliesTo: `https://aipharmagent.org/concept/${concept}` })) } };
  });
  const legacy = sparqls.find(isLegacy);
  // The row cap must exceed the claim limit or appliesTo fans out past it.
  assert.match(legacy, /LIMIT 100$/);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].appliesTo, [...concepts].sort());
  const one = await getEvidence({ id: legacyId }, async (_method, _route, { sparql }) => {
    if (isWarnings(sparql)) return { result: { bindings: [] } };
    return { result: { bindings: concepts.map((concept) => legacyRow({ appliesTo: `https://aipharmagent.org/concept/${concept}` })) } };
  });
  assert.deepEqual(one.appliesTo, [...concepts].sort());
  // A sourceDocument that is not a public identifier is rejected even when every other field parses.
  const bad = await searchEvidence({ term: "Loi 67", limit: 1 }, async (_method, _route, { sparql }) => {
    if (isWarnings(sparql)) return { result: { bindings: [] } };
    if (!isLegacy(sparql)) return { result: { bindings: [] } };
    return { result: { bindings: [legacyRow({ sourceDocument: "https://localhost/doc/1" })] } };
  });
  assert.deepEqual(bad, []);
});
