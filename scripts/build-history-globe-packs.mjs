#!/usr/bin/env node
/**
 * Fetch and compile ArVaViT/history-globe open data and verbatim articles into
 * two license-separated offline packs under `apps/web/public/packs/`:
 *
 *   1. `history-globe-data.json`     (CC BY 4.0 data + Natural Earth Public Domain land)
 *   2. `history-globe-articles.json` (CC BY-NC-ND 4.0 verbatim English articles & Q&As)
 *
 * Zero AGPL-3.0 code is copied from History Globe.
 *
 * Usage:
 *   node scripts/build-history-globe-packs.mjs
 *   node scripts/build-history-globe-packs.mjs --refresh
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const rawDir = path.join(rootDir, 'data-raw', 'history-globe');
const outDir = path.join(rootDir, 'apps', 'web', 'public', 'packs');

const HG_BASE = 'https://historyglobe.app';
const NE_LAND_URL =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_land.geojson';

const refresh = process.argv.includes('--refresh');

// Canonical 66-book mapping matching crates/core/src/canon.rs (1..=66)
const OSIS_TO_BOOK_ID = {
  Gen: 1,
  Exod: 2,
  Lev: 3,
  Num: 4,
  Deut: 5,
  Josh: 6,
  Judg: 7,
  Ruth: 8,
  '1Sam': 9,
  '2Sam': 10,
  '1Kgs': 11,
  '2Kgs': 12,
  '1Chr': 13,
  '2Chr': 14,
  Ezra: 15,
  Neh: 16,
  Esth: 17,
  Job: 18,
  Ps: 19,
  Prov: 20,
  Eccl: 21,
  Song: 22,
  Isa: 23,
  Jer: 24,
  Lam: 25,
  Ezek: 26,
  Dan: 27,
  Hos: 28,
  Joel: 29,
  Amos: 30,
  Obad: 31,
  Jonah: 32,
  Mic: 33,
  Nah: 34,
  Hab: 35,
  Zeph: 36,
  Hag: 37,
  Zech: 38,
  Mal: 39,
  Matt: 40,
  Mark: 41,
  Luke: 42,
  John: 43,
  Acts: 44,
  Rom: 45,
  '1Cor': 46,
  '2Cor': 47,
  Gal: 48,
  Eph: 49,
  Phil: 50,
  Col: 51,
  '1Thess': 52,
  '2Thess': 53,
  '1Tim': 54,
  '2Tim': 55,
  Titus: 56,
  Phlm: 57,
  Heb: 58,
  Jas: 59,
  '1Pet': 60,
  '2Pet': 61,
  '1John': 62,
  '2John': 63,
  '3John': 64,
  Jude: 65,
  Rev: 66,
};

function packVerseId(book, chapter, verse) {
  return (((book & 0x7f) << 25) | ((chapter & 0x1ff) << 16) | ((verse & 0x1ff) << 7)) >>> 0;
}

function parseOsisFirstVerse(ref) {
  if (!ref || typeof ref !== 'string') return null;
  const first = ref.split('-')[0].trim();
  const parts = first.split('.');
  if (parts.length < 2) return null;
  const book = OSIS_TO_BOOK_ID[parts[0]];
  if (!book) return null;
  const chapter = Number.parseInt(parts[1], 10);
  const verse = parts.length >= 3 ? Number.parseInt(parts[2], 10) : 1;
  if (!Number.isFinite(chapter) || !Number.isFinite(verse) || chapter <= 0 || verse <= 0) {
    return null;
  }
  return packVerseId(book, chapter, verse);
}

function enText(val) {
  if (val == null) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && typeof val.en === 'string') return val.en;
  return '';
}

function enArray(val) {
  if (Array.isArray(val)) return val;
  if (val && typeof val === 'object' && Array.isArray(val.en)) return val.en;
  return [];
}

async function fetchCachedJson(url, relPath) {
  const dest = path.join(rawDir, relPath);
  if (!refresh && fs.existsSync(dest)) {
    return JSON.parse(fs.readFileSync(dest, 'utf8'));
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const res = await fetch(url, {
    headers: { 'User-Agent': 'ScriptureWorks-HistoryGlobePackBuilder/1.0 (+https://scriptureworks.app)' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const text = await res.text();
  fs.writeFileSync(`${dest}.tmp`, text, 'utf8');
  fs.renameSync(`${dest}.tmp`, dest);
  return JSON.parse(text);
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => next()));
  return results;
}

// =============================================================================
// Geometry simplification for offline SVG rendering ([-10, 18] to [62, 48])
// =============================================================================
const BBOX = { minLon: -10, maxLon: 62, minLat: 18, maxLat: 48 };

function round2(n) {
  return Math.round(n * 100) / 100;
}

function ringIntersectsBbox(coords) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of coords) {
    const x = pt[0];
    const y = pt[1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return maxX >= BBOX.minLon && minX <= BBOX.maxLon && maxY >= BBOX.minLat && minY <= BBOX.maxLat;
}

function perpDistSq(p, a, b) {
  let x = a[0];
  let y = a[1];
  let dx = b[0] - x;
  let dy = b[1] - y;
  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }
  dx = p[0] - x;
  dy = p[1] - y;
  return dx * dx + dy * dy;
}

function douglasPeucker(points, sqTol) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let maxSq = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const d = perpDistSq(points[i], points[first], points[last]);
      if (d > maxSq) {
        maxSq = d;
        index = i;
      }
    }
    if (maxSq > sqTol && index !== -1) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

function simplifyLine(coords, tol, minPts) {
  if (!Array.isArray(coords) || coords.length < minPts) return null;
  if (!ringIntersectsBbox(coords)) return null;
  const simplified = douglasPeucker(coords, tol * tol);
  const rounded = [];
  for (const pt of simplified) {
    const x = round2(pt[0]);
    const y = round2(pt[1]);
    const prev = rounded[rounded.length - 1];
    if (!prev || prev[0] !== x || prev[1] !== y) {
      rounded.push([x, y]);
    }
  }
  if (rounded.length < minPts) return null;
  return rounded;
}

function extractPolygonRings(geometry, tol) {
  const rings = [];
  if (!geometry) return rings;
  if (geometry.type === 'Polygon') {
    const outer = simplifyLine(geometry.coordinates?.[0], tol, 3);
    if (outer) rings.push(outer);
  } else if (geometry.type === 'MultiPolygon') {
    for (const poly of geometry.coordinates || []) {
      const outer = simplifyLine(poly?.[0], tol, 3);
      if (outer) rings.push(outer);
    }
  }
  return rings;
}

function extractLines(geometry, tol) {
  const lines = [];
  if (!geometry) return lines;
  if (geometry.type === 'LineString') {
    const l = simplifyLine(geometry.coordinates, tol, 2);
    if (l) lines.push(l);
  } else if (geometry.type === 'MultiLineString') {
    for (const seg of geometry.coordinates || []) {
      const l = simplifyLine(seg, tol, 2);
      if (l) lines.push(l);
    }
  }
  return lines;
}

async function main() {
  fs.mkdirSync(rawDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  console.log('Fetching History Globe open API & layers...');
  const [
    indexJson,
    placesJson,
    toursJson,
    eventsJson,
    battlesJson,
    ancientJson,
    questionsJson,
    contentJson,
    articlesEnJson,
    politiesGeo,
    riversGeo,
    roadsMajorGeo,
    neLandGeo,
  ] = await Promise.all([
    fetchCachedJson(`${HG_BASE}/api/v1/index.json`, 'api/v1/index.json'),
    fetchCachedJson(`${HG_BASE}/api/v1/places.json`, 'api/v1/places.json'),
    fetchCachedJson(`${HG_BASE}/api/v1/tours.json`, 'api/v1/tours.json'),
    fetchCachedJson(`${HG_BASE}/api/v1/events.json`, 'api/v1/events.json'),
    fetchCachedJson(`${HG_BASE}/api/v1/battles.json`, 'api/v1/battles.json'),
    fetchCachedJson(`${HG_BASE}/api/v1/ancient.json`, 'api/v1/ancient.json'),
    fetchCachedJson(`${HG_BASE}/api/v1/questions.json`, 'api/v1/questions.json'),
    fetchCachedJson(`${HG_BASE}/data/content.json`, 'data/content.json'),
    fetchCachedJson(`${HG_BASE}/data/articles/en.json`, 'data/articles/en.json'),
    fetchCachedJson(`${HG_BASE}/data/polities.geojson`, 'data/polities.geojson'),
    fetchCachedJson(`${HG_BASE}/data/rivers.geojson`, 'data/rivers.geojson'),
    fetchCachedJson(`${HG_BASE}/data/roads-major.geojson`, 'data/roads-major.geojson'),
    fetchCachedJson(NE_LAND_URL, 'natural-earth/ne_50m_land.geojson'),
  ]);

  const books = Array.isArray(indexJson.books) ? indexJson.books : Object.keys(OSIS_TO_BOOK_ID);
  console.log(`Fetching verse-place maps for ${books.length} books...`);
  const verseBookPayloads = await mapLimit(books, 8, async (bookOsis) => {
    const data = await fetchCachedJson(
      `${HG_BASE}/api/v1/verses/${bookOsis}.json`,
      `api/v1/verses/${bookOsis}.json`
    );
    return { bookOsis, data };
  });

  // 1. Build versePlaces: stringified packed verseId -> string[] placeIds
  const versePlaces = {};
  let mappedVerseCount = 0;
  for (const { data } of verseBookPayloads) {
    for (const [osisRef, placeIds] of Object.entries(data)) {
      const vid = parseOsisFirstVerse(osisRef);
      if (!vid || !Array.isArray(placeIds) || placeIds.length === 0) continue;
      versePlaces[String(vid)] = placeIds;
      mappedVerseCount++;
    }
  }

  // 2. Build chapterYears: stringified bookId -> [[startCh, endCh, year], ...]
  const chapterYears = {};
  if (contentJson.chapter_years && typeof contentJson.chapter_years === 'object') {
    for (const [osisBook, spans] of Object.entries(contentJson.chapter_years)) {
      const bid = OSIS_TO_BOOK_ID[osisBook];
      if (!bid || !Array.isArray(spans)) continue;
      chapterYears[String(bid)] = spans;
    }
  }

  // 3. Build places (merging contentJson.where_en, contentJson.life, contentJson.pleiades)
  const whereEn = contentJson.where_en || {};
  const lifeMap = contentJson.life || {};
  const pleiadesMap = contentJson.pleiades || {};

  const places = placesJson.map((p) => {
    const life = lifeMap[p.id];
    const pl = pleiadesMap[p.id];
    const entry = {
      id: p.id,
      name: p.name,
      kind: p.kind || 'settlement',
      lon: p.lon,
      lat: p.lat,
      certainty: p.certainty || (p.disputed ? 'disputed' : 'settled'),
      confidence: typeof p.confidence === 'number' ? p.confidence : 0,
      verses: typeof p.verses === 'number' ? p.verses : 0,
    };
    if (p.wikidata) entry.wikidata = p.wikidata;
    if (p.pleiades) entry.pleiades = p.pleiades;
    if (p.tipnr) entry.tipnr = p.tipnr;
    if (p.page?.en) entry.slug = p.page.en;
    if (whereEn[p.id]) entry.where = whereEn[p.id];

    const fromYear = life?.from?.year ?? pl?.from;
    const toYear = life?.until?.year ?? pl?.to;
    if (typeof fromYear === 'number') entry.fromYear = fromYear;
    if (typeof toYear === 'number') entry.toYear = toYear;
    const lifeNote = enText(life?.note);
    if (lifeNote) entry.lifeNote = lifeNote;
    if (Array.isArray(life?.sources) && life.sources.length > 0) {
      entry.lifeSources = life.sources;
    }

    if (Array.isArray(p.sites) && p.sites.length > 0) {
      entry.sites = p.sites.map((s) => ({
        name: s.name,
        lon: s.lon,
        lat: s.lat,
        share: s.share,
      }));
    }
    return entry;
  });

  // 4. Build tours (English)
  const tours = toursJson.map((t) => ({
    id: t.id,
    year: t.year,
    approx: Boolean(t.approximate),
    title: enText(t.title),
    stops: (t.stops || []).map((st) => {
      const stop = {};
      if (st.place) stop.place = st.place;
      if (st.site) {
        stop.site = {
          id: st.site.id,
          name: enText(st.site.name),
          lon: st.site.lon,
          lat: st.site.lat,
        };
      }
      if (st.ref) {
        stop.ref = st.ref;
        const vid = parseOsisFirstVerse(st.ref);
        if (vid) stop.verseId = vid;
      }
      const note = enText(st.note);
      if (note) stop.note = note;
      if (st.by === 'sea' || st.sailed) stop.sea = true;
      const days = st.sailed?.days ?? st.took?.days;
      if (typeof days === 'number') stop.days = days;
      if (Array.isArray(st.via) && st.via.length > 0) stop.via = st.via;
      return stop;
    }),
  }));

  // 5. Build events & battles (English)
  const events = eventsJson.map((ev) => {
    const out = {
      id: ev.id,
      year: ev.year,
      approx: Boolean(ev.approximate),
      title: enText(ev.title),
    };
    if (ev.ref) {
      out.ref = ev.ref;
      const vid = parseOsisFirstVerse(ev.ref);
      if (vid) out.verseId = vid;
    }
    if (ev.place) out.place = ev.place;
    if (ev.site) {
      out.site = {
        name: enText(ev.site.name),
        lon: ev.site.lon,
        lat: ev.site.lat,
      };
    }
    if (Array.isArray(ev.sources) && ev.sources.length > 0) out.sources = ev.sources;
    return out;
  });

  const battles = battlesJson.map((b) => {
    const out = {
      id: b.id,
      year: b.year,
      approx: Boolean(b.approximate),
      title: enText(b.title),
    };
    if (b.place) out.place = b.place;
    if (b.site) {
      out.site = {
        name: enText(b.site.name),
        lon: b.site.lon,
        lat: b.site.lat,
      };
    }
    if (b.ref) {
      out.ref = b.ref;
      const vid = parseOsisFirstVerse(b.ref);
      if (vid) out.verseId = vid;
    }
    const sides = enText(b.sides);
    if (sides) out.sides = sides;
    const outcome = enText(b.outcome);
    if (outcome) out.outcome = outcome;
    if (Array.isArray(b.sources) && b.sources.length > 0) out.sources = b.sources;
    return out;
  });

  // 6. Build ancient author notes (English)
  const ancient = {};
  let ancientCount = 0;
  for (const [placeId, notes] of Object.entries(ancientJson)) {
    if (!Array.isArray(notes) || notes.length === 0) continue;
    ancient[placeId] = notes.map((n) => {
      ancientCount++;
      const item = {
        author: enText(n.author),
        work: enText(n.work),
        note: enText(n.note),
      };
      if (n.passage) item.passage = n.passage;
      if (n.url) item.url = n.url;
      return item;
    });
  }

  // 7. Simplify vector layers for fast offline SVG rendering
  const land = [];
  for (const feat of neLandGeo.features || []) {
    const rings = extractPolygonRings(feat.geometry, 0.06);
    for (const r of rings) land.push(r);
  }

  const polities = [];
  for (const feat of politiesGeo.features || []) {
    const rings = extractPolygonRings(feat.geometry, 0.08);
    if (rings.length === 0) continue;
    const props = feat.properties || {};
    polities.push({
      name: props.name || 'Polity',
      y0: props.y0,
      y1: props.y1,
      c: typeof props.c === 'number' ? props.c : 0,
      rings,
    });
  }

  const rivers = [];
  for (const feat of riversGeo.features || []) {
    const lines = extractLines(feat.geometry, 0.03);
    if (lines.length === 0) continue;
    rivers.push({
      rank: feat.properties?.rank ?? 5,
      lines,
    });
  }

  const roads = [];
  for (const feat of roadsMajorGeo.features || []) {
    const lines = extractLines(feat.geometry, 0.04);
    if (lines.length === 0) continue;
    const item = { lines };
    if (feat.properties?.name) item.name = feat.properties.name;
    if (feat.properties?.cert) item.cert = feat.properties.cert;
    roads.push(item);
  }

  const dataPack = {
    schema_version: 1,
    built_at: indexJson.built_at || new Date().toISOString(),
    license_meta: {
      license: 'CC BY 4.0',
      license_url: 'https://creativecommons.org/licenses/by/4.0/',
      attribution: 'History Globe by Vadym Arnaut (https://historyglobe.app), CC BY 4.0',
      source_url: 'https://historyglobe.app/api/v1/',
      credits: [
        'History Globe by Vadym Arnaut (https://historyglobe.app) — CC BY 4.0',
        'Places, verse tags & coordinates: OpenBible.info Bible Geocoding Data — CC BY 4.0 (modified)',
        'People & entity links: STEPBible TIPNR (Tyndale House, Cambridge) — CC BY 4.0 (modified)',
        'Historical polity borders: Cliopatria (Seshat Global History Databank) — CC BY 4.0 (modified)',
        'Roman roads: Itiner-e v1.3 (de Soto, Pažout, Brughmans, Vahlstrup et al., 2025) — CC BY 4.0',
        'Ancient rivers: RiverATLAS (Linke, Lehner, Ouellet Dallaire et al., 2019) — CC BY 4.0',
        'Ancient period spans & IDs: Pleiades Gazetteer (AWMC / ISAW NYU) — CC BY 3.0 US',
        'Additional coordinates & metadata: Wikidata — CC0 1.0',
        'Base landmass coastlines: Natural Earth 50m (naturalearthdata.com) — Public Domain',
      ],
    },
    places,
    versePlaces,
    chapterYears,
    tours,
    events,
    battles,
    ancient,
    layers: {
      land,
      polities,
      rivers,
      roads,
    },
  };

  // 8. Build strictly separate CC BY-NC-ND 4.0 verbatim English articles & Q&A pack
  // IMPORTANT: Preserve every paragraph and title 100% verbatim and unchanged.
  const articles = {};
  for (const [placeId, rawArt] of Object.entries(articlesEnJson)) {
    const title = enText(rawArt.title);
    const body = enArray(rawArt.body);
    if (!title || body.length === 0) continue;
    articles[placeId] = {
      id: rawArt.id,
      place: rawArt.place || placeId,
      title,
      body,
      sources: Array.isArray(rawArt.sources) ? rawArt.sources : [],
      status: rawArt.status || 'checked',
      reviews: Array.isArray(rawArt.reviews) ? rawArt.reviews : [],
      scripture: Array.isArray(rawArt.scripture) ? rawArt.scripture : [],
      url: `${HG_BASE}/en/place/${rawArt.id}/`,
      license: 'CC BY-NC-ND 4.0',
      license_url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/',
    };
  }

  const questions = questionsJson.map((q) => ({
    id: q.id,
    question: enText(q.question),
    answer: enArray(q.answer),
    scripture: Array.isArray(q.scripture) ? q.scripture : [],
    sources: Array.isArray(q.sources) ? q.sources : [],
    map: q.map || {},
    url: q.page?.en ? `${HG_BASE}${q.page.en}` : `${HG_BASE}/en/q/${q.id}/`,
    license: 'CC BY-NC-ND 4.0',
    license_url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/',
  }));

  const articlesPack = {
    schema_version: 1,
    built_at: indexJson.built_at || new Date().toISOString(),
    license_meta: {
      license: 'CC BY-NC-ND 4.0',
      license_url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/',
      credit: 'History Globe (Vadym Arnaut), CC BY-NC-ND 4.0',
      terms:
        'Unchanged verbatim copy for non-commercial use only. No derivatives or translations. Text and data mining reserved by the copyright holder (EU Directive 2019/790 Art. 4(3)).',
      source_url: HG_BASE,
    },
    articles,
    questions,
  };

  const dataOutPath = path.join(outDir, 'history-globe-data.json');
  const articlesOutPath = path.join(outDir, 'history-globe-articles.json');

  fs.writeFileSync(dataOutPath, JSON.stringify(dataPack), 'utf8');
  fs.writeFileSync(articlesOutPath, JSON.stringify(articlesPack), 'utf8');

  const dataMb = (fs.statSync(dataOutPath).size / 1024 / 1024).toFixed(2);
  const artMb = (fs.statSync(articlesOutPath).size / 1024 / 1024).toFixed(2);

  console.log('');
  console.log(`[ok] Wrote ${path.relative(rootDir, dataOutPath)} (${dataMb} MB) [CC BY 4.0 + PD]`);
  console.log(
    `     places=${places.length}, verseLinks=${mappedVerseCount}, tours=${tours.length}, events=${events.length}, battles=${battles.length}, ancientPlaces=${Object.keys(ancient).length} (${ancientCount} notes)`
  );
  console.log(
    `     layers: land=${land.length} rings, polities=${polities.length}, rivers=${rivers.length}, roads=${roads.length}`
  );
  console.log(`[ok] Wrote ${path.relative(rootDir, articlesOutPath)} (${artMb} MB) [CC BY-NC-ND 4.0 Verbatim]`);
  console.log(`     articles=${Object.keys(articles).length}, questions=${questions.length}`);
}

main().catch((err) => {
  console.error('[error]', err);
  process.exit(1);
});
