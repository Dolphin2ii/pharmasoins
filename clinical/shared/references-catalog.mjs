// Search, validation, and pharmacy-local merge helpers for the PharmaSoins
// Boite a outils / References pratiques catalog. Zero external imports.

export const REFERENCES_SCHEMA_VERSION = 'pharmasoins-references-v1';

export const REFERENCE_CATEGORIES = new Set([
  'algorithmes',
  'info-medicaments',
  'lignes-directrices',
  'outils-cliniques',
  'populations-particulieres',
  'pratique-qc',
  'references-rapides',
]);

const ACCESS_TYPES = new Set(['public', 'free-account-required']);
const LANGUAGES = new Set(['fr', 'en', 'bilingual']);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HTTPS_URL_RE = /^https:\/\/[^\s]+$/;
const OBJECT_STORAGE_MIRROR_RE = /\/storage\/v1\/object\/public\//i;

const RAMQ_PII_RE = /\b[A-Z]{4}\d{8}\b/;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /\b(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]\d{4}\b/;

function isObj(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function foldText(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function slugifyId(str) {
  return foldText(str)
    .replace(/^local-+/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'item';
}

function isValidHttpsUrl(url) {
  if (typeof url !== 'string' || !HTTPS_URL_RE.test(url.trim())) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function checkPii(value, path, errors) {
  if (typeof value === 'string') {
    if (RAMQ_PII_RE.test(value)) errors.push(`${path}: possible RAMQ identifier pattern detected`);
    if (EMAIL_RE.test(value)) errors.push(`${path}: email address not allowed in public catalog`);
    if (PHONE_RE.test(value)) errors.push(`${path}: phone number not allowed in public catalog`);
    return;
  }
  if (Array.isArray(value)) value.forEach((v, i) => checkPii(v, `${path}[${i}]`, errors));
  else if (isObj(value)) Object.entries(value).forEach(([k, v]) => checkPii(v, `${path}.${k}`, errors));
}

/**
 * Validate a pharmacy-local bookmark entry before rendering or merging.
 * Enforces strict https:// URL (preventing javascript:/http: injection) and PII guards.
 */
export function validateLocalReferenceEntry(entry) {
  const errors = [];
  if (!isObj(entry)) return { ok: false, errors: ['local reference entry must be an object'] };

  if (typeof entry.title !== 'string' || entry.title.trim().length < 2 || entry.title.trim().length > 260) {
    errors.push('title: must be 2..260 chars');
  }
  if (!isValidHttpsUrl(entry.url)) {
    errors.push('url: must be a valid https:// URL');
  } else if (OBJECT_STORAGE_MIRROR_RE.test(entry.url)) {
    errors.push('url: third-party object-storage mirror URLs are not allowed');
  }
  if (entry.accessType !== undefined && !ACCESS_TYPES.has(entry.accessType)) {
    errors.push('accessType: invalid value');
  }
  if (entry.category !== undefined && !REFERENCE_CATEGORIES.has(entry.category)) {
    errors.push('category: invalid value');
  }

  checkPii(
    {
      title: entry.title,
      authority: entry.authority,
      url: entry.url,
      tags: entry.tags,
    },
    'localEntry',
    errors,
  );
  return { ok: errors.length === 0, errors };
}

/**
 * Validate the public Boite a outils references catalog structure, URLs, and PII boundaries.
 */
export function validateReferencesCatalog(catalog) {
  const errors = [];
  if (!isObj(catalog)) return { ok: false, errors: ['catalog must be an object'] };

  if (catalog.schemaVersion !== REFERENCES_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${REFERENCES_SCHEMA_VERSION}`);
  }
  if (typeof catalog.updatedAt !== 'string' || !DATE_RE.test(catalog.updatedAt)) {
    errors.push('updatedAt: must match YYYY-MM-DD');
  }

  if (!Array.isArray(catalog.categories) || catalog.categories.length < REFERENCE_CATEGORIES.size) {
    errors.push('categories: all 7 standard categories must be defined');
  } else {
    const catSeen = new Set();
    catalog.categories.forEach((cat, idx) => {
      if (!isObj(cat) || !REFERENCE_CATEGORIES.has(cat.id)) {
        errors.push(`categories[${idx}].id: invalid category`);
      } else if (catSeen.has(cat.id)) {
        errors.push(`categories[${idx}].id: duplicate category "${cat.id}"`);
      } else {
        catSeen.add(cat.id);
      }
      if (!isObj(cat?.label) || typeof cat.label.fr !== 'string' || typeof cat.label.en !== 'string') {
        errors.push(`categories[${idx}].label: fr/en strings required`);
      }
    });
  }

  if (!Array.isArray(catalog.references) || catalog.references.length === 0) {
    errors.push('references: non-empty array required');
  } else {
    const seenIds = new Set();
    const seenUrls = new Set();
    catalog.references.forEach((ref, idx) => {
      const p = `references[${idx}]`;
      if (!isObj(ref)) {
        errors.push(`${p}: must be an object`);
        return;
      }
      if (typeof ref.id !== 'string' || !SLUG_RE.test(ref.id)) {
        errors.push(`${p}.id: must be kebab-case`);
      } else if (seenIds.has(ref.id)) {
        errors.push(`${p}.id: duplicate id "${ref.id}"`);
      } else {
        seenIds.add(ref.id);
      }

      if (typeof ref.title !== 'string' || ref.title.trim().length < 2) errors.push(`${p}.title: required`);
      if (!REFERENCE_CATEGORIES.has(ref.category)) errors.push(`${p}.category: invalid category`);
      if (typeof ref.authority !== 'string' || ref.authority.trim().length < 2) errors.push(`${p}.authority: required`);

      if (!isValidHttpsUrl(ref.url)) {
        errors.push(`${p}.url: must be a valid https:// URL`);
      } else if (OBJECT_STORAGE_MIRROR_RE.test(ref.url)) {
        errors.push(`${p}.url: third-party object-storage mirror URLs are not allowed for curated references`);
      } else if (seenUrls.has(ref.url)) {
        errors.push(`${p}.url: duplicate URL "${ref.url}"`);
      } else {
        seenUrls.add(ref.url);
      }

      if (typeof ref.isPdf !== 'boolean') errors.push(`${p}.isPdf: boolean required`);
      if (!ACCESS_TYPES.has(ref.accessType)) errors.push(`${p}.accessType: invalid value`);
      if (!LANGUAGES.has(ref.language)) errors.push(`${p}.language: invalid value`);
      if (!Array.isArray(ref.tags) || ref.tags.length === 0) errors.push(`${p}.tags: non-empty array required`);
    });
  }

  checkPii(catalog, 'referencesCatalog', errors);
  return { ok: errors.length === 0, errors };
}

/**
 * Search catalog references using accent-insensitive matching, optional filters,
 * and title-first relevance ranking.
 */
export function searchReferences(catalog, { query = '', category = null, tag = null, accessType = null } = {}) {
  const refs = Array.isArray(catalog?.references) ? catalog.references : [];
  const qFold = foldText(query);
  const tagFold = tag ? foldText(tag) : '';

  const filtered = refs.filter((ref) => {
    if (category && ref.category !== category) return false;
    if (accessType && ref.accessType !== accessType) return false;
    if (tagFold) {
      const hasTag = (ref.tags || []).some((t) => foldText(t).includes(tagFold));
      if (!hasTag) return false;
    }
    if (!qFold) return true;
    const haystack = foldText([ref.title, ref.authority, ref.category, ...(ref.tags || [])].join(' '));
    return haystack.includes(qFold);
  });

  if (!qFold) return filtered;

  return filtered
    .map((ref, idx) => ({
      ref,
      idx,
      rank: foldText(ref.title).includes(qFold) ? 0 : 1,
    }))
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .map((item) => item.ref);
}

/**
 * Validate and merge pharmacy-local custom bookmarks without mutating the public catalog
 * or permitting unsafe URLs, PII, or ID collisions.
 */
export function mergeLocalReferences(publicCatalog, localEntries = []) {
  const baseRefs = Array.isArray(publicCatalog?.references) ? publicCatalog.references : [];
  const usedLocalIds = new Set();
  const cleanLocal = [];

  for (const entry of Array.isArray(localEntries) ? localEntries : []) {
    if (!validateLocalReferenceEntry(entry).ok) continue;

    const cleanUrl = entry.url.trim();
    const baseSlug = `local-${slugifyId(entry.id || entry.title)}`;
    let localId = baseSlug;
    let suffix = 2;
    while (usedLocalIds.has(localId)) {
      localId = `${baseSlug}-${suffix++}`;
    }
    usedLocalIds.add(localId);

    const cleanTags = Array.isArray(entry.tags)
      ? entry.tags.map((t) => String(t).trim()).filter(Boolean)
      : [];

    cleanLocal.push({
      id: localId,
      title: entry.title.trim(),
      category: REFERENCE_CATEGORIES.has(entry.category) ? entry.category : 'references-rapides',
      authority: typeof entry.authority === 'string' && entry.authority.trim() ? entry.authority.trim() : 'Pharmacie locale',
      url: cleanUrl,
      isPdf: Boolean(entry.isPdf || /\.pdf($|\?)/i.test(cleanUrl)),
      accessType: ACCESS_TYPES.has(entry.accessType) ? entry.accessType : 'public',
      tags: cleanTags.length ? cleanTags : ['local'],
      language: LANGUAGES.has(entry.language) ? entry.language : 'fr',
      sourceScope: 'local',
    });
  }

  return [
    ...baseRefs.map((r) => ({ ...r, sourceScope: 'public' })),
    ...cleanLocal,
  ];
}
