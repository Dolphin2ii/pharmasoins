// Store disjoint passages as one bounded RDF literal, never as a fabricated contiguous quotation.
export function parseSourceEvidence(entity) {
  if (!Object.hasOwn(entity, 'sourceEvidence')) return undefined;
  if (typeof entity.sourceEvidence !== 'string' || Buffer.byteLength(entity.sourceEvidence) > 128 * 1024) throw new Error('Invalid sourceEvidence size or type');
  let passages;
  try { passages = JSON.parse(entity.sourceEvidence); }
  catch { throw new Error('Invalid sourceEvidence JSON'); }
  if (!Array.isArray(passages) || passages.length < 1 || passages.length > 10) throw new Error('sourceEvidence requires 1–10 passages');
  // PDF text may retain C1 bullet glyphs; preserve exact source bytes rather than rewriting quotations.
  for (const passage of passages) {
    if (!passage || typeof passage !== 'object' || Array.isArray(passage)
      || Object.keys(passage).length !== 3 || !['sourceDocument', 'sourceQuote', 'pageNumber'].every(key => Object.hasOwn(passage, key))
      || typeof passage.sourceDocument !== 'string' || !passage.sourceDocument.trim() || passage.sourceDocument.length > 2000
      || typeof passage.sourceQuote !== 'string' || !passage.sourceQuote.trim() || passage.sourceQuote.length > 4000
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(passage.sourceQuote)
      || (passage.pageNumber !== null && (!Number.isSafeInteger(passage.pageNumber) || passage.pageNumber < 1))) {
      throw new Error('Invalid sourceEvidence passage');
    }
  }
  const source = typeof entity.sourceDocument === 'string' ? entity.sourceDocument : entity.sourceDocument?.['@id'];
  const rootPage = entity.pageNumber;
  if (rootPage != null && !((Number.isSafeInteger(rootPage) && rootPage > 0) || (typeof rootPage === 'string' && /^[1-9]\d*$/.test(rootPage) && Number.isSafeInteger(Number(rootPage))))) throw new Error('Invalid sourceEvidence primary page');
  const page = rootPage == null ? null : Number(rootPage);
  if (passages[0].sourceDocument !== source || passages[0].sourceQuote !== entity.sourceQuote || passages[0].pageNumber !== page) throw new Error('sourceEvidence first passage differs from primary citation');
  return passages;
}
