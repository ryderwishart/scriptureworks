import { isTauriDesktop } from './client';
import type { VerseView } from '../types';

export interface FreeBibleTranslationMeta {
  id: string;
  name: string;
  englishName?: string;
  shortName: string;
  language: string;
  languageName?: string;
  languageEnglishName?: string;
  textDirection?: 'ltr' | 'rtl';
  numberOfBooks?: number;
  totalNumberOfChapters?: number;
  licenseUrl?: string;
  website?: string;
}

export interface FreeBibleCommentaryMeta {
  id: string;
  name: string;
  englishName?: string;
  language: string;
  languageName?: string;
  numberOfBooks?: number;
  totalNumberOfChapters?: number;
  licenseUrl?: string;
  website?: string;
}

export interface FreeBibleFootnote {
  noteId: number;
  text: string;
  reference?: { chapter?: number; verse?: number };
}

export interface FreeBibleParsedVerse {
  verse: number;
  text: string;
  footnotes: FreeBibleFootnote[];
}

export interface FreeBibleChapterData {
  translationId: string;
  shortName: string;
  bookUsfm: string;
  chapter: number;
  verses: Record<number, FreeBibleParsedVerse>;
  fromCache: boolean;
}

export interface FreeBibleCommentaryEntry {
  commentaryId: string;
  commentaryName: string;
  bookUsfm: string;
  chapter: number;
  verse: number;
  text: string;
  bookIntroduction?: string;
  fromCache: boolean;
}

export interface PinnedFreeTranslation {
  id: string;
  shortName: string;
  name: string;
  language: string;
  isRtl: boolean;
}

export const RECOMMENDED_FREE_TRANSLATIONS: PinnedFreeTranslation[] = [
  { id: 'eng_leb', shortName: 'LEB', name: 'Lexham English Bible', language: 'eng', isRtl: false },
  { id: 'eng_bre', shortName: 'BRENTON', name: 'Brenton Septuagint Translation (LXX)', language: 'eng', isRtl: false },
  { id: 'eng_jps', shortName: 'JPS1917', name: 'JPS TaNaKH 1917', language: 'eng', isRtl: false },
  { id: 'eng_gnv', shortName: 'GNV', name: 'Geneva Bible 1599', language: 'eng', isRtl: false },
  { id: 'eng_dby', shortName: 'DBY', name: 'Darby Translation', language: 'eng', isRtl: false },
  { id: 'eng_dra', shortName: 'DRA', name: 'Douay-Rheims 1899', language: 'eng', isRtl: false },
  { id: 'eng_emtv', shortName: 'EMTV', name: 'English Majority Text Version', language: 'eng', isRtl: false },
];

export const DEFAULT_COMMENTARY_IDS = [
  'tyndale',
  'keil-delitzsch',
  'john-calvin',
  'catena',
  'lightfoot',
  'spurious',
];

const DB_NAME = 'scriptureworks-freebible-cache-v1';
const STORE_NAME = 'responses';
const PINNED_TR_KEY = 'sw-freebible-pinned-tr-v1';
const PINNED_COM_KEY = 'sw-freebible-pinned-com-v1';
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;

interface CacheRecord {
  key: string;
  payload: unknown;
  cachedAt: number;
  sizeBytes: number;
}

const memoryCache = new Map<string, CacheRecord>();
const inflight = new Map<string, Promise<{ payload: any; fromCache: boolean }>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    dbPromise = Promise.resolve(null);
    return dbPromise;
  }
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function idbGet(key: string): Promise<CacheRecord | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve((req.result as CacheRecord | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(rec: CacheRecord): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getFreeBibleCacheStats(): Promise<{ entries: number; approxKb: number }> {
  const db = await openDb();
  if (!db) {
    let bytes = 0;
    for (const v of memoryCache.values()) bytes += v.sizeBytes;
    return { entries: memoryCache.size, approxKb: Math.round(bytes / 1024) };
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as CacheRecord[]) ?? [];
        const bytes = rows.reduce((acc, r) => acc + (r.sizeBytes || 0), 0);
        resolve({ entries: rows.length, approxKb: Math.round(bytes / 1024) });
      };
      req.onerror = () => resolve({ entries: memoryCache.size, approxKb: 0 });
    } catch {
      resolve({ entries: memoryCache.size, approxKb: 0 });
    }
  });
}

export async function clearFreeBibleCache(): Promise<void> {
  memoryCache.clear();
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function buildApiUrls(apiPath: string): string[] {
  const clean = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const direct = `https://bible.helloao.org/api${clean}`;
  if (
    typeof window !== 'undefined' &&
    !isTauriDesktop() &&
    window.location.protocol === 'https:'
  ) {
    // Prefer our Cloudflare edge-cached proxy on scriptureworks.app, with direct fallback
    return [`/api/freebible${clean}`, direct];
  }
  return [direct];
}

async function fetchJsonCached<T>(
  apiPath: string,
  options?: { ttlMs?: number }
): Promise<{ payload: T; fromCache: boolean }> {
  const key = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const now = Date.now();
  const ttl = options?.ttlMs;

  // 1. Memory cache
  const mem = memoryCache.get(key);
  if (mem && (!ttl || now - mem.cachedAt < ttl)) {
    return { payload: mem.payload as T, fromCache: true };
  }

  // 2. IndexedDB persistent cache
  const disk = await idbGet(key);
  if (disk) {
    memoryCache.set(key, disk);
    if (!ttl || now - disk.cachedAt < ttl) {
      return { payload: disk.payload as T, fromCache: true };
    }
  }

  // 3. Deduplicated network fetch
  const existing = inflight.get(key);
  if (existing) {
    return existing as Promise<{ payload: T; fromCache: boolean }>;
  }

  const reqPromise = (async () => {
    const urls = buildApiUrls(key);
    let lastErr: unknown = null;
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) {
          if (res.status === 404) {
            throw new Error(`NOT_FOUND:${key}`);
          }
          lastErr = new Error(`HTTP ${res.status}`);
          continue;
        }
        const text = await res.text();
        const payload = JSON.parse(text) as T;
        const rec: CacheRecord = {
          key,
          payload,
          cachedAt: Date.now(),
          sizeBytes: text.length,
        };
        memoryCache.set(key, rec);
        void idbPut(rec);
        return { payload, fromCache: false };
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('NOT_FOUND:')) {
          // Cache negative 404 briefly in memory so we don't spam missing books in partial translations/commentaries
          const miss: CacheRecord = { key, payload: null, cachedAt: Date.now(), sizeBytes: 4 };
          memoryCache.set(key, miss);
          return { payload: null as unknown as T, fromCache: false };
        }
        lastErr = err;
      }
    }
    // Offline fallback: return stale disk cache if available
    if (disk) {
      return { payload: disk.payload as T, fromCache: true };
    }
    throw lastErr ?? new Error(`Failed to fetch ${key}`);
  })();

  inflight.set(key, reqPromise);
  try {
    return await reqPromise;
  } finally {
    inflight.delete(key);
  }
}

function flattenContentItems(items: unknown[]): string {
  const parts: string[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      parts.push(item);
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      if (typeof obj.text === 'string') {
        parts.push(obj.text);
      } else if (typeof obj.heading === 'string') {
        parts.push(obj.heading);
      } else if (obj.lineBreak) {
        parts.push('\n');
      }
    }
  }
  return parts
    .join(' ')
    .replace(/\s+\n\s*/g, '\n')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:?!\u201d\u2019])/g, '$1')
    .trim();
}

export async function fetchAvailableTranslations(): Promise<{
  translations: FreeBibleTranslationMeta[];
  fromCache: boolean;
}> {
  const { payload, fromCache } = await fetchJsonCached<{ translations?: FreeBibleTranslationMeta[] }>(
    '/available_translations.json',
    { ttlMs: CATALOG_TTL_MS }
  );
  return { translations: payload?.translations ?? [], fromCache };
}

export async function fetchAvailableCommentaries(): Promise<{
  commentaries: FreeBibleCommentaryMeta[];
  fromCache: boolean;
}> {
  const { payload, fromCache } = await fetchJsonCached<{ commentaries?: FreeBibleCommentaryMeta[] }>(
    '/available_commentaries.json',
    { ttlMs: CATALOG_TTL_MS }
  );
  return { commentaries: payload?.commentaries ?? [], fromCache };
}

export async function fetchTranslationChapter(
  translationId: string,
  shortName: string,
  bookUsfm: string,
  chapter: number
): Promise<FreeBibleChapterData | null> {
  const { payload, fromCache } = await fetchJsonCached<any>(
    `/${encodeURIComponent(translationId)}/${encodeURIComponent(bookUsfm)}/${chapter}.json`
  );
  if (!payload || !payload.chapter) return null;

  const allFootnotes = new Map<number, FreeBibleFootnote>();
  for (const fn of (payload.chapter.footnotes ?? []) as FreeBibleFootnote[]) {
    if (typeof fn?.noteId === 'number') allFootnotes.set(fn.noteId, fn);
  }

  const verses: Record<number, FreeBibleParsedVerse> = {};
  for (const node of (payload.chapter.content ?? []) as any[]) {
    if (node?.type === 'verse' && typeof node.number === 'number') {
      const contentArr = Array.isArray(node.content) ? node.content : [];
      const noteIds: number[] = [];
      for (const piece of contentArr) {
        if (piece && typeof piece === 'object' && typeof piece.noteId === 'number') {
          noteIds.push(piece.noteId);
        }
      }
      verses[node.number] = {
        verse: node.number,
        text: flattenContentItems(contentArr),
        footnotes: noteIds
          .map((id) => allFootnotes.get(id))
          .filter((x): x is FreeBibleFootnote => Boolean(x)),
      };
    }
  }

  return {
    translationId,
    shortName: payload.translation?.shortName || shortName,
    bookUsfm,
    chapter,
    verses,
    fromCache,
  };
}

export async function fetchFreeTranslationParallelVerses(
  pinned: PinnedFreeTranslation[],
  bookUsfm: string,
  bookName: string,
  chapter: number,
  verse: number,
  verseId: number
): Promise<(VerseView & { fromCache: boolean; freeApiId: string; footnotes: FreeBibleFootnote[] })[]> {
  if (pinned.length === 0) return [];
  const results = await Promise.all(
    pinned.map(async (tr) => {
      try {
        const ch = await fetchTranslationChapter(tr.id, tr.shortName, bookUsfm, chapter);
        const v = ch?.verses[verse];
        if (!v || !v.text) return null;
        return {
          pack_code: tr.shortName,
          language: tr.language,
          is_rtl: tr.isRtl,
          has_morphology: false,
          verse_id: verseId,
          reference: `${bookName} ${chapter}:${verse}`,
          tokens: [],
          plain_text: v.text,
          diff_spans: null,
          fromCache: ch.fromCache,
          freeApiId: tr.id,
          footnotes: v.footnotes,
        };
      } catch {
        return null;
      }
    })
  );
  return results.filter((x): x is NonNullable<typeof x> => x !== null);
}

export async function fetchCommentaryChapter(
  commentaryId: string,
  commentaryName: string,
  bookUsfm: string,
  chapter: number
): Promise<{
  entriesByVerse: Record<number, string>;
  bookIntroduction?: string;
  fromCache: boolean;
} | null> {
  const { payload, fromCache } = await fetchJsonCached<any>(
    `/c/${encodeURIComponent(commentaryId)}/${encodeURIComponent(bookUsfm)}/${chapter}.json`
  );
  if (!payload || !payload.chapter) return null;

  const entriesByVerse: Record<number, string> = {};
  for (const node of (payload.chapter.content ?? []) as any[]) {
    if (node?.type === 'verse' && typeof node.number === 'number') {
      const text = flattenContentItems(Array.isArray(node.content) ? node.content : []);
      if (text) {
        entriesByVerse[node.number] = entriesByVerse[node.number]
          ? `${entriesByVerse[node.number]}\n\n${text}`
          : text;
      }
    }
  }
  return {
    entriesByVerse,
    bookIntroduction: typeof payload.book?.introduction === 'string' ? payload.book.introduction : undefined,
    fromCache,
  };
}

export async function fetchVerseCommentaries(
  commentaryIds: string[],
  catalogMap: Map<string, FreeBibleCommentaryMeta>,
  bookUsfm: string,
  chapter: number,
  verse: number
): Promise<FreeBibleCommentaryEntry[]> {
  if (commentaryIds.length === 0) return [];
  const results = await Promise.all(
    commentaryIds.map(async (cid) => {
      const name = catalogMap.get(cid)?.name ?? cid;
      try {
        const ch = await fetchCommentaryChapter(cid, name, bookUsfm, chapter);
        if (!ch) return null;
        const text = ch.entriesByVerse[verse];
        if (!text) return null;
        return {
          commentaryId: cid,
          commentaryName: name,
          bookUsfm,
          chapter,
          verse,
          text,
          bookIntroduction: verse === 1 && chapter === 1 ? ch.bookIntroduction : undefined,
          fromCache: ch.fromCache,
        } as FreeBibleCommentaryEntry;
      } catch {
        return null;
      }
    })
  );
  return results.filter((x): x is FreeBibleCommentaryEntry => x !== null);
}

export async function prefetchBookOffline(
  translation: PinnedFreeTranslation,
  bookUsfm: string,
  totalChapters: number,
  onProgress?: (done: number, total: number) => void
): Promise<number> {
  let done = 0;
  const concurrency = 4;
  const chapters = Array.from({ length: totalChapters }, (_, i) => i + 1);
  let cursor = 0;

  async function worker() {
    while (cursor < chapters.length) {
      const ch = chapters[cursor++];
      try {
        await fetchTranslationChapter(translation.id, translation.shortName, bookUsfm, ch);
      } catch {
        // Ignore single chapter errors
      }
      done += 1;
      onProgress?.(done, totalChapters);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, totalChapters) }, () => worker()));
  return done;
}

export function loadPinnedFreeTranslations(): PinnedFreeTranslation[] {
  try {
    const raw = localStorage.getItem(PINNED_TR_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePinnedFreeTranslations(list: PinnedFreeTranslation[]): void {
  try {
    localStorage.setItem(PINNED_TR_KEY, JSON.stringify(list));
  } catch {}
}

export function loadPinnedCommentaryIds(): string[] {
  try {
    const raw = localStorage.getItem(PINNED_COM_KEY);
    if (!raw) return DEFAULT_COMMENTARY_IDS;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_COMMENTARY_IDS;
  } catch {
    return DEFAULT_COMMENTARY_IDS;
  }
}

export function savePinnedCommentaryIds(ids: string[]): void {
  try {
    localStorage.setItem(PINNED_COM_KEY, JSON.stringify(ids));
  } catch {}
}
