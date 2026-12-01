import { GRAPH_ID, chunk, dkgRequest, triplesForEntity } from './dkg.mjs';
import { INTAKE_PHI, assertPublicIds } from './curate.mjs';

export const ONTO = 'https://aipharmagent.org/onto#';
export const PHARM = 'https://aipharmagent.com/ontology#';
const ASSET_NAME = /^[a-z0-9][a-z0-9._-]{1,120}$/i;
const IRI = /^https?:\/\/[^\s<>"{}|^`\\\u0000-\u001f\u007f]+$/u;
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;

function scanValue(val, label, seen = new Set()) {
  if (val === null || val === undefined) return;
  if (typeof val === 'string') {
    if (CONTROL_CHARS.test(val)) throw new Error(`Control character refused in ${label}`);
    if (INTAKE_PHI.test(val)) throw new Error(`Patient-identifying information is not accepted in ${label}`);
    return;
  }
  if (typeof val !== 'object') return;
  if (seen.has(val)) return;
  seen.add(val);
  for (const [k, v] of Array.isArray(val) ? val.map((x, i) => [String(i), x]) : Object.entries(val)) {
    scanValue(k, `${label}.key`, seen);
    scanValue(v, label, seen);
  }
}

export function validateQuad(quad) {
  if (!quad || typeof quad !== 'object') throw new Error('Invalid quad object');
  const { subject, predicate, object } = quad;
  if (typeof subject !== 'string' || !IRI.test(subject)) throw new Error(`Invalid quad subject IRI: ${subject}`);
  if (typeof predicate !== 'string' || !IRI.test(predicate)) throw new Error(`Invalid quad predicate IRI: ${predicate}`);
  if (typeof object !== 'string' || !object.length) throw new Error('Invalid quad object');
  if (INTAKE_PHI.test(subject) || INTAKE_PHI.test(predicate) || INTAKE_PHI.test(object)) {
    throw new Error('Patient-identifying information is not accepted in SWM quad');
  }
  if (CONTROL_CHARS.test(object)) {
    throw new Error('Control character refused in SWM quad object');
  }
  if (!IRI.test(object) && !object.startsWith('"')) {
    throw new Error('Literal quad object must be N-Triples quoted');
  }
  return { subject, predicate, object };
}

/**
 * Publishes validated public-only entities directly into DKG Working Memory
 * and promotes them strictly to Shared Working Memory (never VM).
 */
export async function publishSwmAsset({
  assetName,
  entities = [],
  extraQuads = [],
  request = dkgRequest,
} = {}) {
  if (typeof assetName !== 'string' || !ASSET_NAME.test(assetName)) {
    throw new Error('Valid SWM assetName is required');
  }
  if (typeof request !== 'function') {
    throw new Error('Explicit DKG request transport is required');
  }

  const quads = [];
  for (const entity of entities) {
    scanValue(entity, 'swmEntity');
    assertPublicIds(entity, 'swmEntity');
    for (const q of triplesForEntity(entity)) {
      quads.push(validateQuad(q));
    }
  }
  for (const q of extraQuads) {
    quads.push(validateQuad(q));
  }
  if (!quads.length) {
    throw new Error('At least one quad is required to publish an SWM asset');
  }

  try {
    await request('POST', '/api/knowledge-assets', { contextGraphId: GRAPH_ID, name: assetName });
  } catch (error) {
    if (!/409/.test(String(error?.message || '')) || !/already exists|duplicate|exists/i.test(String(error?.message || ''))) {
      throw error;
    }
  }

  for (const part of chunk(quads, 400)) {
    await request('POST', `/api/knowledge-assets/${encodeURIComponent(assetName)}/wm/write`, {
      contextGraphId: GRAPH_ID,
      quads: part,
    });
  }

  await request('POST', `/api/knowledge-assets/${encodeURIComponent(assetName)}/swm/share`, {
    contextGraphId: GRAPH_ID,
    entities: 'all',
    skipSeal: false,
  });

  return {
    contextGraphId: GRAPH_ID,
    layer: 'shared-working-memory',
    assetName,
    quadCount: quads.length,
    shared: true,
  };
}

export function ontoEntity({ id, type, ...fields }) {
  if (!id || !type) throw new Error('ontoEntity requires id and type');
  const out = {
    '@id': id,
    '@type': type.startsWith('http') ? type : `${ONTO}${type}`,
  };
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    const pred = k.includes(':') || k.startsWith('http') ? k : `${ONTO}${k}`;
    out[pred] = v;
  }
  return out;
}
