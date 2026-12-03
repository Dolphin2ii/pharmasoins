import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { publishSwmAsset } from '../scripts/swm-publish.mjs';
import { formatActiveIngredients, ingestDpdProducts } from '../scripts/ingest-health-canada-dpd.mjs';
import { filterAndSortHealthRecalls, scrapeHealthCanadaRecalls } from '../scripts/scrape-health-canada-recalls.mjs';
import { parseLegisMeta, parsePubmedSummary, scrapeTopics } from '../scripts/scrape-topics.mjs';

test('publishSwmAsset rejects PHI, enforces SWM-only share, and never touches VM', async () => {
  await assert.rejects(
    publishSwmAsset({
      assetName: 'bad-phi',
      entities: [{
        '@id': 'https://aipharmagent.org/healthcanada/recall-1',
        '@type': 'https://aipharmagent.org/onto#SafetyAlert',
        'https://aipharmagent.org/onto#title': 'Patient NAM: ABCD12345678',
      }],
      request: async () => { throw new Error('Should not reach DKG'); },
    }),
    /Patient-identifying/,
  );

  const calls = [];
  const res = await publishSwmAsset({
    assetName: 'test-swm-asset',
    entities: [{
      '@id': 'https://aipharmagent.org/pubmed/pmid-1',
      '@type': 'https://aipharmagent.org/onto#ResearchCitation',
      'https://aipharmagent.org/onto#title': 'Community pharmacist role in Quebec',
    }],
    request: async (method, route, body) => {
      calls.push({ method, route, body });
      assert.ok(!route.includes('/vm/'), 'Must never publish to Verifiable Memory');
      return { ok: true };
    },
  });
  assert.equal(res.layer, 'shared-working-memory');
  assert.equal(calls.length, 3);
  assert.equal(calls[0].route, '/api/knowledge-assets');
  assert.equal(calls[1].route, '/api/knowledge-assets/test-swm-asset/wm/write');
  assert.equal(calls[2].route, '/api/knowledge-assets/test-swm-asset/swm/share');
});

test('filterAndSortHealthRecalls excludes archived and veterinary items and sorts newest first', () => {
  const rows = [
    { NID: '1', Titre: 'Old vet', URL: 'https://recalls-rappels.canada.ca/fr/avis-rappel/vet', Organization: 'Médicaments et produits de santé', Catégorie: 'Médicaments vétérinaires', 'Dernière mise à jour': '2026-11-30', Archivé: '0' },
    { NID: '2', Titre: 'Archived drug', URL: 'https://recalls-rappels.canada.ca/fr/avis-rappel/arch', Organization: 'Médicaments et produits de santé', Catégorie: 'Médicaments', 'Dernière mise à jour': '2026-11-30', Archivé: '1' },
    { NID: '3', Titre: 'Nicotine recall', URL: 'https://recalls-rappels.canada.ca/fr/avis-rappel/nic', Organization: 'Médicaments et produits de santé', Catégorie: 'Médicaments', 'Dernière mise à jour': '2026-11-30', Archivé: '0' },
    { NID: '4', Titre: 'Earlier alert', URL: 'https://recalls-rappels.canada.ca/fr/avis-rappel/early', Organization: 'Médicaments et produits de santé', Catégorie: 'Médicaments', 'Dernière mise à jour': '2026-11-25', Archivé: '0' },
  ];
  const out = filterAndSortHealthRecalls(rows, { limit: 10 });
  assert.equal(out.length, 2);
  assert.equal(out[0].title, 'Nicotine recall');
  assert.equal(out[1].title, 'Earlier alert');
});

test('ingestDpdProducts and scrapeHealthCanadaRecalls emit OGL-Canada v2.0 SWM assets atomically', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aipharm-hc-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  assert.equal(formatActiveIngredients([{ ingredient_name: 'Amoxicilline', strength: '500', strength_unit_name: 'mg' }]), 'Amoxicilline (500 mg)');

  const written = [];
  const dpd = await ingestDpdProducts({
    statePath: path.join(dir, 'dpd-state.json'),
    products: [{ drugCode: 26905, din: '02041685', brandName: 'AMOXIL' }],
    delayMs: 0,
    robotsImpl: async () => true,
    fetchImpl: async (u) => {
      if (String(u).includes('drugproduct')) {
        return new Response(JSON.stringify([{
          drug_code: 26905,
          drug_identification_number: '02041685',
          brand_name: 'AMOXIL',
          class_name: 'Humain',
          company_name: 'Test Pharma',
          last_update_date: '2026-10-01',
        }]), { status: 200 });
      }
      return new Response(JSON.stringify([{ ingredient_name: 'Amoxicilline', strength: '125', strength_unit_name: 'mg' }]), { status: 200 });
    },
    dkgReq: async (_m, route, body) => {
      written.push({ route, body });
      return { ok: true };
    },
  });
  assert.equal(dpd.ok, true);
  assert.equal(dpd.ingested, 1);
  assert.ok(written.some((w) => w.route.endsWith('/wm/write') && JSON.stringify(w.body).includes('Open Government Licence')));

  const rec = await scrapeHealthCanadaRecalls({
    statePath: path.join(dir, 'recalls-state.json'),
    limit: 5,
    robotsImpl: async () => true,
    fetchImpl: async () => new Response(JSON.stringify([{
      NID: '82993',
      Titre: 'Timbres de nicotine',
      URL: 'https://recalls-rappels.canada.ca/fr/avis-rappel/nicotine',
      Organization: 'Médicaments et produits de santé',
      Produit: 'Timbres de nicotine',
      Problème: 'Qualité',
      'Ce que vous devriez faire': 'Consultez votre pharmacien.',
      Catégorie: 'Médicaments',
      'Classe de rappel': 'Type III',
      'Dernière mise à jour': '2026-11-30',
      Archivé: '0',
    }]), { status: 200, headers: { etag: '"v1"' } }),
    dkgReq: async (_m, route) => { written.push({ route }); return { ok: true }; },
  });
  assert.equal(rec.ok, true);
  assert.equal(rec.ingested, 1);

  const rec304 = await scrapeHealthCanadaRecalls({
    statePath: path.join(dir, 'recalls-state.json'),
    limit: 5,
    robotsImpl: async () => true,
    fetchImpl: async () => new Response(null, { status: 304 }),
    dkgReq: async () => assert.fail('Should not write on 304'),
  });
  assert.equal(rec304.notModified, true);
  assert.equal(rec304.ok, true);
});

test('scrapeTopics parses legal metadata, PubMed summaries, handles gated 403 honestly, and sanitizes state', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aipharm-topics-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const legis = parseLegisMeta('<meta name="dc.title" content=" - Loi sur la pharmacie"><meta name="dc.date.created" content="2025-11-03">', 'https://www.legisquebec.gouv.qc.ca/fr/document/lc/P-10');
  assert.equal(legis.code, 'P-10');
  assert.equal(legis.publishedAt, '2025-11-03');

  const pubs = parsePubmedSummary({ result: { uids: ['43107119'], '43107119': { title: 'Quebec pharmacist care', fulljournalname: 'CPJ', pubdate: '2026 Nov', authors: [{ name: 'Tremblay M' }] } } });
  assert.equal(pubs.length, 1);
  assert.match(pubs[0].summary, /PMID: 43107119/);

  const statePath = path.join(dir, 'topic-scrapers-state.json');
  const out = await scrapeTopics({
    statePath,
    itemsStatePath: path.join(dir, 'topic-items-state.json'),
    lockPath: path.join(dir, '.topics.lock'),
    delayMs: 0,
    robotsImpl: async () => true,
    dpdRunner: async () => ({ ok: true, totalSeed: 1, ingested: 1, skippedRecent: 0, unchanged: 0 }),
    recallsRunner: async () => ({ ok: true, discovered: 1, ingested: 1, skippedRecent: 0 }),
    fetchImpl: async (url) => {
      const s = String(url);
      if (s.includes('ramq.gouv.qc.ca') || s.includes('inspq.qc.ca') || s.includes('penuriesdeproduitsdesante')) {
        return new Response('Forbidden', { status: 403 });
      }
      if (s.includes('esearch.fcgi')) {
        return new Response(JSON.stringify({ esearchresult: { idlist: ['43107119'] } }), { status: 200 });
      }
      if (s.includes('esummary.fcgi')) {
        return new Response(JSON.stringify({ result: { uids: ['43107119'], '43107119': { title: 'Quebec pharmacist care', source: 'CPJ', pubdate: '2026 Nov', authors: [{ name: 'Tremblay M' }] } } }), { status: 200 });
      }
      if (s.includes('legisquebec')) {
        return new Response('<meta name="dc.title" content=" - Loi test"><meta name="dc.date.created" content="2026-01-15">', { status: 200 });
      }
      if (s.includes('msss.gouv.qc.ca')) {
        return new Response('<a href="/professionnels/vaccination/piq-principales-modifications/mise-a-jour-du-26-novembre-2026/">Mise à jour nov 2026</a>', { status: 200 });
      }
      return new Response('<a href="/fileadmin/doc/INESSS/Outils/test.pdf">Guide INESSS</a><a href="/wp-content/uploads/guide.pdf">Guide OPQ</a><a href="/actualites/item-1">Actu APES</a><a href="/rushgq-2026">RUSHGQ Colloque</a>', { status: 200 });
    },
    dkgReq: async (_m, route) => {
      assert.ok(!route.includes('/vm/'));
      return { ok: true };
    },
  });

  assert.equal(out.ok, true);
  assert.equal(out.topicCount, 9);
  assert.equal(out.topics['ramq-inspq-status'].status, 'blocked-403-manual-drop');
  assert.equal(out.topics['pubmed-quebec'].ingested, 1);
  assert.equal(out.topics['legis-quebec'].ingested, 5);
});

test('extractSameHostLinks replaces generic Télécharger CTA labels with decoded filename title', async () => {
  const { extractSameHostLinks } = await import('../scripts/scrape-topics.mjs');
  const links = extractSameHostLinks(
    '<a href="/wp-content/uploads/2026/10/Guide_activites_pharmaciens.pdf">Télécharger</a>',
    'https://www.opq.org/documentation/',
    { pathRegex: /\.pdf$/i },
  );
  assert.equal(links.length, 1);
  assert.equal(links[0].title, 'Guide activites pharmaciens');
});
