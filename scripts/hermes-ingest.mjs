#!/usr/bin/env node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ingest, readSource, segmentText, extractDocumentText, screenRawSource } from './intake.mjs';
import { convertDocument, convertPolicy } from './hermes-convert.mjs';
import { assertReservation, budgetPath, reserveDocument, settleDocument } from './hermes-budget.mjs';

// The single ingestion boundary for every source-driven foundation caller (collect, vault, PL 67
// extraction, Réclamacie staging). One implementation, so no caller can quietly keep the previous
// non-Hermes path while another is gated. When the gate is contained, new ingestion is deferred with
// a typed refusal: nothing is staged by the old path and no claim of a Hermes conversion is made.
const GATE_MEDIA = { '.pdf': 'application/pdf', '.html': 'text/html', '.md': 'text/markdown', '.txt': 'text/markdown', '.csv': 'text/markdown' };
const hash = (value) => createHash('sha256').update(value).digest('hex');

export class HermesGateRefusal extends Error {
  constructor(reason, category) {
    super(`Hermes ingestion ${reason}`);
    this.name = 'HermesGateRefusal';
    this.reason = reason;
    this.category = category;
  }
}

// Model work is bounded per collection CYCLE, across every caller process, and a DOCUMENT slot must
// be reserved before any acquisition/model work (scripts/hermes-budget.mjs). A caller that already
// reserved passes `reservation`; the boundary then settles it exactly once and never spends again.
export async function ingestThroughGate(input, ingestOptions = {}, {
  policy = convertPolicy(),
  budget = budgetPath(),
  stage = process.env.AIPHARM_HERMES_STAGE || null,
  convert = convertDocument,
  ingestImpl = ingest,
  reserve = reserveDocument,
  settle = settleDocument,
  reservation = null,
} = {}) {
  if (ingestOptions.dryRun === true) {
    // Validation only: dry runs stage nothing, so no model work and no gate claim is made.
    return ingestImpl(input, ingestOptions);
  }
  if (!policy.enabled) throw new HermesGateRefusal('gate is off; new ingestion deferred', 'hermes-containment-deferred');
  let held = reservation;
  if (held) {
    // A token that was already settled (or belongs to another cycle) must be refused before any
    // model work, so one reservation can never be replayed onto a second asset.
    try {
      await assertReservation({ file: budget, id: held.id });
    } catch (error) {
      throw new HermesGateRefusal(`cycle budget refused (${error.reason || 'reservation-invalid'})`, 'hermes-conversion-budget');
    }
  } else {
    try {
      held = await reserve({ file: budget, stage });
    } catch (error) {
      throw new HermesGateRefusal(`cycle budget refused (${error.reason || 'budget-unavailable'})`, 'hermes-conversion-budget');
    }
  }
  // Count the actual model invocations: a reused record makes none and may release the slot, while a
  // failed/timed-out turn still counts and keeps it spent (never refunded).
  let modelAttempts = 0;
  try {
    const raw = await readSource(input);
    screenRawSource(raw.bytes, raw.ext);
    const { text } = await extractDocumentText(raw.bytes, raw.ext);
    const mediaType = GATE_MEDIA[raw.ext];
    if (!mediaType) throw new HermesGateRefusal(`unsupported source type ${raw.ext}; only PDF, HTML and text are converted`, 'hermes-unsupported-source');
    const sha256 = hash(raw.bytes);

    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'aipharm-gate-'));
    let converted;
    try {
      const file = path.join(temp, `source${raw.ext}`);
      await fs.writeFile(file, raw.bytes, { mode: 0o600, flag: 'wx' });
      converted = await convert({
        file, mediaType, sha256, segments: segmentText(text), policy,
        trackAttempts: () => { modelAttempts += 1; },
      });
    } finally { await fs.rm(temp, { recursive: true, force: true }); }
    if (!converted.ok) {
      // A wall-clock refusal is a deliberate pause, not a source or conversion failure: the caller
      // reports it deferred and leaves the source unpenalized.
      if (converted.reason === 'cycle-deadline') throw new HermesGateRefusal('cycle deadline reached; conversion deferred', 'hermes-stage-deadline');
      const reason = converted.reason === 'privacy-blocked' ? 'privacy' : 'conversion';
      throw new HermesGateRefusal(`refused: ${converted.reason}`, reason === 'privacy' ? 'hermes-privacy-block' : 'hermes-convert-failed');
    }
    // Intake still owns the validated draft, receipt and checkpoint; it reuses the text already
    // extracted for the conversion instead of paying for a second OCR pass.
    const receipt = await ingestImpl(input, { ...ingestOptions, extractedText: text });
    return { ...receipt, hermes: { converted: !converted.reused, reused: Boolean(converted.reused), durationMs: converted.durationMs ?? null } };
  } finally {
    // Settle exactly once even on refusal/throw: the boundary owns a reservation it created, and a
    // handed-in reservation is consumed here so one token can never drive two ingestions.
    await settle({ file: budget, id: held?.id, modelAttempts }).catch(() => {});
  }
}

export { readSource };
