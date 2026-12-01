import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('.', import.meta.url));

const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;
const timestamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value)) && Date.parse(value) <= Date.now() ? new Date(value).toISOString() : null;
async function optionalJSON(file) {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) return null;
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch { return null; } // Optional operational files must not disable the public inventory.
}

export async function publicStatus({ root = ROOT, inbox = process.env.AIPHARM_INBOX || path.join(root, 'inbox') } = {}) {
  const coverage = JSON.parse(await fs.readFile(path.join(root, 'coverage.json'), 'utf8'));
  const config = JSON.parse(await fs.readFile(path.join(root, 'official-sources.json'), 'utf8'));
  const result = { updatedAt: new Date().toISOString(), officialDocuments: 0, sourceSegments: 0, candidateCount: 0, proposals: 0, sharedClinicalReady: false,
    sources: config.sources.map(({ id }) => ({ id, status: 'not-verified' })),
    coverage: coverage.topics.map(({ id, label }) => ({ id, label, status: 'review-required', reviewedCount: 0 })),
  };
  result.sourceVersion = count(coverage.version) ? coverage.version : null;
  const requirements = coverage.topics.flatMap(topic => topic.requirements || []);
  result.pipeline = { status: 'unavailable', lastCompletedAt: null, criticalStages: null, degradedStages: null, totalStages: null };
  result.reviewedCoverage = { status: 'unavailable', total: requirements.length, unknown: requirements.length, reviewed: 0 };
  result.publicationInventory = { status: 'unavailable', automaticallyCuratedCount: 0, automaticallyCuratedRequirements: 0, humanReviewedCount: 0,
    humanVerification: 'not-human-verified', clinicalReady: false, remoteReadbackVerified: false };
  result.independentSourceNeeds = null;
  let entries = [];
  try { entries = await fs.readdir(inbox, { withFileTypes: true }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  // Only aggregate known official documents; never expose owner uploads, filenames, quotes, or reviewer identities.
  for (const entry of entries.filter(e => e.isDirectory() && (e.name.startsWith('official-') || e.name.startsWith('pl67-'))).slice(0, 1000)) {
    const dir = path.join(inbox, entry.name);
    try {
      const receipt = await optionalJSON(path.join(dir, 'intake.receipt.json'));
      if (receipt?.contextGraphId !== 'aipharmagent' || receipt.shared !== false) continue;
      const payload = await optionalJSON(path.join(dir, `${entry.name}.jsonld`));
      if (!Array.isArray(payload?.['@graph']) || payload['@graph'].length > 100000) continue;
      result.officialDocuments++;
      result.sourceSegments += payload['@graph'].length;
      for (const file of (await fs.readdir(dir)).filter(f => /^curator-[a-f0-9]{64}\.proposal\.json$/.test(f)).slice(0, 10)) {
        const proposal = await optionalJSON(path.join(dir, file));
        if (proposal?.status !== 'review-needed' || proposal.needsHumanReview !== true || !Array.isArray(proposal.result?.candidates)) continue;
        result.proposals++;
        result.candidateCount += proposal.result.candidates.length;
      }
    } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error; }
  }
  const state = await optionalJSON(path.join(root, 'data/collector/state.json'));
  if (state?.documents && typeof state.documents === 'object' && !Array.isArray(state.documents)) {
    const docs = Object.values(state.documents).slice(0, 10000);
    for (const source of result.sources) {
      const dates = docs.filter(d => d?.sourceId === source.id).map(d => timestamp(d.checkedAt)).filter(Boolean).sort();
      if (dates.length) { source.status = 'ingested'; source.lastSuccessfulCheck = dates.at(-1); }
    }
  }
  const collection = await optionalJSON(path.join(root, 'data/collector/last-run.json'));
  if (collection && Array.isArray(collection.errors) && collection.errors.length <= 10000) {
    for (const source of result.sources) {
      const seed = config.sources.find(s => s.id === source.id)?.seed;
      if (source.status !== 'ingested' && collection.errors.some(error => error?.url === seed)) source.status = 'unavailable';
      const checkedAt = timestamp(collection.checkedAt);
      if (checkedAt) source.lastAttemptAt = checkedAt;
    }
  }
  const loop = await optionalJSON(path.join(root, 'data/discovery/last-loop.json'));
  // The 8 MiB optionalJSON read bound is the hard data limit; no arbitrary stage-count cap.
  // Critical stages are the ones that made the loop exit 1 (!ok without an expected degraded mark).
  if (loop?.dryRun === false && timestamp(loop.finishedAt) && Array.isArray(loop.stages) && loop.stages.length > 0
    && loop.stages.every(stage => stage && typeof stage.ok === 'boolean')) {
    const critical = loop.stages.filter(stage => !stage.ok && stage.degraded !== true).length;
    const degraded = loop.stages.filter(stage => stage.degraded === true).length;
    result.pipeline = { status: critical ? 'failed' : degraded ? 'degraded' : 'completed', lastCompletedAt: timestamp(loop.finishedAt),
      criticalStages: critical, degradedStages: degraded, totalStages: loop.stages.length };
  }
  const report = await optionalJSON(path.join(root, 'data/discovery/report.json'));
  if (report?.version === 1 && report.layer === 'working-memory' && report.shared === false && report.clinicalApproval === false) {
    const summary = report.coverage;
    const items = summary?.requirements;
    // Trust only the local report schema with totals reconciled to the configured checklist; never remote/model approval counts.
    if (summary?.version === coverage.version && summary.jurisdiction === coverage.jurisdiction
      && Array.isArray(items) && items.length === requirements.length && items.length <= 1000
      && new Set(items.map(item => item?.id)).size === requirements.length
      && items.every(item => requirements.some(req => req.id === item?.id) && ['covered', 'unknown'].includes(item.status) && count(item.evidenceCount)
        && (item.status === 'covered' ? item.evidenceCount > 0 : item.evidenceCount === 0))
      && count(summary.total) && count(summary.covered) && count(summary.missing)
      && summary.total === items.length && summary.covered === items.filter(item => item.status === 'covered').length && summary.missing === summary.total - summary.covered) {
      result.reviewedCoverage = { status: 'reported', total: summary.total, unknown: summary.missing, reviewed: summary.covered };
      if (count(summary.automaticallyCuratedCount) && count(summary.automaticallyCuratedRequirements) && count(summary.humanReviewedCount)
        && items.every(item => count(item.automaticallyCuratedCount) && item.humanReviewedCount === item.evidenceCount)
        && summary.automaticallyCuratedRequirements === items.filter(item => item.automaticallyCuratedCount > 0).length
        && summary.automaticallyCuratedCount >= items.reduce((sum, item) => sum + item.automaticallyCuratedCount, 0)
        && summary.humanReviewedCount >= items.reduce((sum, item) => sum + item.humanReviewedCount, 0)) {
        result.publicationInventory = { ...result.publicationInventory, status: 'reported', automaticallyCuratedCount: summary.automaticallyCuratedCount,
          automaticallyCuratedRequirements: summary.automaticallyCuratedRequirements, humanReviewedCount: summary.humanReviewedCount };
      }
    }
    if (Array.isArray(report.contributionSignals) && report.contributionSignals.length <= 10
      && report.contributionSignals.every(signal => signal?.status === 'needs-independent-source' && signal.clinicalApproval === false)) {
      result.independentSourceNeeds = report.contributionSignals.length;
    }
  }
  const scraperState = await optionalJSON(path.join(root, 'data/collector/topic-scrapers-state.json'));
  if (scraperState?.version === 1 && scraperState.topics && typeof scraperState.topics === 'object' && !Array.isArray(scraperState.topics)) {
    const SAFE_TOPIC_STATUS = new Set(['ok', 'blocked-403-manual-drop', 'login-required', 'degraded', 'failed', 'skipped']);
    const SAFE_ID = /^[a-z0-9-]{2,40}$/;
    const SAFE_MODE = /^[a-z0-9-]{2,64}$/;
    const topics = [];
    for (const [id, item] of Object.entries(scraperState.topics).slice(0, 40)) {
      if (!SAFE_ID.test(id) || !item || typeof item !== 'object') continue;
      if (!SAFE_TOPIC_STATUS.has(item.status) || !SAFE_MODE.test(String(item.accessMode || ''))) continue;
      const checkedAt = timestamp(item.checkedAt || item.lastRunAt);
      const ingested = count(item.ingested) ? item.ingested : 0;
      const publishedCount = count(item.publishedCount) ? item.publishedCount : ingested;
      topics.push({ id, status: item.status, accessMode: item.accessMode, ingested, publishedCount, ...(checkedAt ? { checkedAt } : {}) });
    }
    if (topics.length) {
      result.topicScrapers = {
        lastRunAt: timestamp(scraperState.lastRunAt || scraperState.updatedAt),
        ok: scraperState.ok === true,
        topicCount: topics.length,
        topics,
      };
    }
  }
  // No clinical readiness is inferred from inventory, report coverage or AI-generated candidates.
  return result;
}
