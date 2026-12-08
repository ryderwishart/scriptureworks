import {
  packVerseId,
  unpackVerseId,
  type EntityEntry,
  type HgPlace,
  type HistoryGlobeDataPack,
  type TokenView,
} from '../types';

export const OSIS_TO_BOOK_ID: Record<string, number> = {
  Gen: 1, Exod: 2, Lev: 3, Num: 4, Deut: 5, Josh: 6, Judg: 7, Ruth: 8,
  '1Sam': 9, '2Sam': 10, '1Kgs': 11, '2Kgs': 12, '1Chr': 13, '2Chr': 14,
  Ezra: 15, Neh: 16, Esth: 17, Job: 18, Ps: 19, Prov: 20, Eccl: 21, Song: 22,
  Isa: 23, Jer: 24, Lam: 25, Ezek: 26, Dan: 27, Hos: 28, Joel: 29, Amos: 30,
  Obad: 31, Jonah: 32, Mic: 33, Nah: 34, Hab: 35, Zeph: 36, Hag: 37, Zech: 38, Mal: 39,
  Matt: 40, Mark: 41, Luke: 42, John: 43, Acts: 44, Rom: 45, '1Cor': 46, '2Cor': 47,
  Gal: 48, Eph: 49, Phil: 50, Col: 51, '1Thess': 52, '2Thess': 53, '1Tim': 54, '2Tim': 55,
  Titus: 56, Phlm: 57, Heb: 58, Jas: 59, '1Pet': 60, '2Pet': 61, '1John': 62, '2John': 63,
  '3John': 64, Jude: 65, Rev: 66,
};

export const BOOK_ID_TO_OSIS: Record<number, string> = Object.fromEntries(
  Object.entries(OSIS_TO_BOOK_ID).map(([k, v]) => [v, k])
);

export const POLITY_COLORS = [
  'hsla(210, 55%, 52%, 0.22)',
  'hsla(35, 65%, 52%, 0.22)',
  'hsla(150, 45%, 45%, 0.22)',
  'hsla(280, 45%, 55%, 0.20)',
  'hsla(350, 55%, 55%, 0.20)',
  'hsla(185, 55%, 45%, 0.22)',
  'hsla(55, 65%, 48%, 0.20)',
  'hsla(245, 50%, 58%, 0.20)',
];

export function formatAstroYear(y: number, approx = false): string {
  const prefix = approx ? 'c. ' : '';
  if (y <= 0) return `${prefix}${Math.abs(y) + 1} BC`;
  return `${prefix}AD ${y}`;
}

export function parseOsisRef(osis: string): number | null {
  if (!osis) return null;
  const first = osis.split('-')[0].trim();
  const parts = first.split('.');
  if (parts.length < 2) return null;
  const book = OSIS_TO_BOOK_ID[parts[0]];
  if (!book) return null;
  const ch = Number.parseInt(parts[1], 10);
  const vs = parts.length >= 3 ? Number.parseInt(parts[2], 10) : 1;
  if (!Number.isFinite(ch) || !Number.isFinite(vs) || ch <= 0 || vs <= 0) return null;
  return packVerseId(book, ch, vs);
}

export function formatOsisDisplay(osis: string): string {
  return osis.replace(/\.(\d+)\.(\d+)/g, ' $1:$2').replace('-', '–');
}

export function ringCentroid(ring: [number, number][]): [number, number] {
  if (ring.length === 0) return [0, 0];
  let sx = 0;
  let sy = 0;
  for (const [x, y] of ring) {
    sx += x;
    sy += y;
  }
  return [sx / ring.length, sy / ring.length];
}

export interface ChapterPlaceRef {
  placeId: string;
  verseIds: number[];
}

export interface HgIndexes {
  placeById: Map<string, HgPlace>;
  versesByPlace: Map<string, number[]>;
  chapterPlaces: Map<string, ChapterPlaceRef[]>;
}

export function buildHgIndexes(data: HistoryGlobeDataPack): HgIndexes {
  const placeById = new Map<string, HgPlace>();
  for (const p of data.places) {
    placeById.set(p.id, p);
  }

  const versesByPlace = new Map<string, number[]>();
  const chapterAccum = new Map<string, Map<string, Set<number>>>();

  for (const [vidStr, pids] of Object.entries(data.versePlaces)) {
    const vid = Number(vidStr);
    const { book, chapter } = unpackVerseId(vid);
    const chKey = `${book}:${chapter}`;
    let chMap = chapterAccum.get(chKey);
    if (!chMap) {
      chMap = new Map();
      chapterAccum.set(chKey, chMap);
    }

    for (const pid of pids) {
      let arr = versesByPlace.get(pid);
      if (!arr) {
        arr = [];
        versesByPlace.set(pid, arr);
      }
      arr.push(vid);

      let vSet = chMap.get(pid);
      if (!vSet) {
        vSet = new Set();
        chMap.set(pid, vSet);
      }
      vSet.add(vid);
    }
  }

  for (const arr of versesByPlace.values()) {
    arr.sort((a, b) => a - b);
  }

  const chapterPlaces = new Map<string, ChapterPlaceRef[]>();
  for (const [chKey, pidMap] of chapterAccum.entries()) {
    const refs: ChapterPlaceRef[] = [];
    for (const [placeId, vSet] of pidMap.entries()) {
      const verseIds = Array.from(vSet).sort((a, b) => a - b);
      refs.push({ placeId, verseIds });
    }
    refs.sort((a, b) => (a.verseIds[0] ?? 0) - (b.verseIds[0] ?? 0));
    chapterPlaces.set(chKey, refs);
  }

  return { placeById, versesByPlace, chapterPlaces };
}

export function inferChapterYear(data: HistoryGlobeDataPack, book: number, chapter: number): number {
  const spans = data.chapterYears[String(book)];
  if (spans) {
    for (const [c0, c1, y] of spans) {
      if (chapter >= c0 && chapter <= c1) return y;
    }
  }
  return book >= 40 ? 50 : -950;
}

const PLACE_STOP_WORDS = new Set([
  'of', 'the', 'in', 'at', 'by', 'to', 'on', 'for', 'from', 'and', 'or',
  'mount', 'mt', 'sea', 'river', 'valley', 'plain', 'wilderness', 'desert',
  'land', 'city', 'town', 'brook', 'well', 'pool', 'gate', 'hill', 'waters',
  'upper', 'lower', 'new', 'old', 'great', 'little', 'east', 'west', 'north', 'south',
  'region', 'country', 'island', 'coast', 'cape', 'harbor', 'gulf',
]);

function normalizePlaceWord(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[’']s\b/g, '')
    .replace(/^[^a-z]+|[^a-z]+$/g, '');
}

function extractPlaceKeywords(name: string): string[] {
  const words = name
    .split(/[\s\-/,()]+/)
    .map(normalizePlaceWord)
    .filter((w) => w.length >= 3 && !PLACE_STOP_WORDS.has(w));
  return words;
}

function tipnrBaseName(tipnr?: string): string {
  if (!tipnr) return '';
  const atIdx = tipnr.indexOf('@');
  return (atIdx >= 0 ? tipnr.slice(0, atIdx) : tipnr).replace(/_/g, ' ');
}

/**
 * Match displayed verse tokens (Greek, Hebrew, or English) to History Globe places
 * tagged for that verse. Uses Strong's IDs when TIPNR entities are available and
 * falls back to normalized proper-noun surface/gloss matching for that verse's tagged places.
 */
export function matchVerseTokensToPlaces(
  verseId: number,
  tokens: TokenView[],
  data: HistoryGlobeDataPack,
  placeById: Map<string, HgPlace>,
  tipnrEntities?: EntityEntry[]
): Map<number, string> {
  const result = new Map<number, string>();
  const pids = data.versePlaces[String(verseId)];
  if (!pids || pids.length === 0 || tokens.length === 0) return result;

  const strongToPlace = new Map<string, string>();
  const wordToPlace = new Map<string, string>();

  const candidates: HgPlace[] = [];
  for (const pid of pids) {
    const p = placeById.get(pid);
    if (p) candidates.push(p);
  }
  if (candidates.length === 0) return result;

  // Map TIPNR Place Strong's numbers to the verse's History Globe place IDs
  if (tipnrEntities && tipnrEntities.length > 0) {
    for (const ent of tipnrEntities) {
      if (ent.kind !== 'Place' || !ent.strong) continue;
      const entNorm = ent.name.toLowerCase();
      const matched = candidates.find((p) => {
        const pNorm = p.name.toLowerCase();
        const tNorm = tipnrBaseName(p.tipnr).toLowerCase();
        return pNorm === entNorm || tNorm === entNorm || entNorm.includes(pNorm) || pNorm.includes(entNorm);
      });
      if (matched) {
        strongToPlace.set(ent.strong.toUpperCase(), matched.id);
      }
    }
  }

  for (const p of candidates) {
    for (const kw of extractPlaceKeywords(p.name)) {
      if (!wordToPlace.has(kw)) wordToPlace.set(kw, p.id);
    }
    const tName = tipnrBaseName(p.tipnr);
    if (tName) {
      for (const kw of extractPlaceKeywords(tName)) {
        if (!wordToPlace.has(kw)) wordToPlace.set(kw, p.id);
      }
    }
    if (p.where) {
      for (const kw of extractPlaceKeywords(p.where)) {
        if (!wordToPlace.has(kw)) wordToPlace.set(kw, p.id);
      }
    }
  }

  for (const tok of tokens) {
    if (tok.strong) {
      const byStrong = strongToPlace.get(tok.strong.toUpperCase());
      if (byStrong) {
        result.set(tok.token_id, byStrong);
        continue;
      }
    }

    // Check English surface token (require capitalized initial when available to avoid common-noun noise)
    const cleanSurf = normalizePlaceWord(tok.surface);
    if (cleanSurf && /^[A-Z]/.test(tok.surface.replace(/^[^A-Za-z]+/, ''))) {
      const bySurf = wordToPlace.get(cleanSurf);
      if (bySurf) {
        result.set(tok.token_id, bySurf);
        continue;
      }
    }

    // Check gloss words (handles Greek N1904/LXX/SRGNT & Hebrew WLC where gloss carries the place name)
    if (tok.gloss) {
      const glossParts = tok.gloss.split(/[\s\-/,;()]+/);
      for (const gp of glossParts) {
        const normGp = normalizePlaceWord(gp);
        if (!normGp) continue;
        // Require capitalized gloss word OR exact multi-char match when surface is non-ASCII (Greek/Hebrew)
        const isOrigScript = /[^\u0000-\u007F]/.test(tok.surface);
        if (/^[A-Z]/.test(gp.replace(/^[^A-Za-z]+/, '')) || isOrigScript) {
          const byGloss = wordToPlace.get(normGp);
          if (byGloss) {
            result.set(tok.token_id, byGloss);
            break;
          }
        }
      }
    }
  }

  return result;
}
