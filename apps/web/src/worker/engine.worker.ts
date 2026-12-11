import init, { WasmEngine } from '../wasm/scriptureworks_wasm.js';
import type { DisplayOptions, PackIndexEntry } from '../types';

let engine: WasmEngine | null = null;
let latestHoverGen = 0;

async function readOpfsCache(filename: string, expectedSize: number): Promise<Uint8Array | null> {
  try {
    if (!('storage' in navigator) || !navigator.storage.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('scriptureworks-packs-v2', { create: true });
    const fh = await dir.getFileHandle(filename);
    const file = await fh.getFile();
    if (file.size !== expectedSize) return null;
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

async function writeOpfsCache(filename: string, bytes: Uint8Array): Promise<void> {
  try {
    if (!('storage' in navigator) || !navigator.storage.getDirectory) return;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle('scriptureworks-packs-v2', { create: true });
    const fh = await dir.getFileHandle(filename, { create: true });
    const writable = await fh.createWritable();
    await writable.write(bytes as Uint8Array<ArrayBuffer>);
    await writable.close();
  } catch {
    // Non-fatal in private browsing
  }
}

async function fetchPackBytes(entry: PackIndexEntry): Promise<Uint8Array> {
  const cached = await readOpfsCache(entry.file, entry.size);
  if (cached) return cached;
  let resp = await fetch(`/packs/${entry.file}`);
  if (!resp.ok && entry.fallback_url) {
    resp = await fetch(entry.fallback_url);
  }
  if (!resp.ok) throw new Error(`Failed to fetch /packs/${entry.file}: ${resp.status}`);
  const bytes = new Uint8Array(await resp.arrayBuffer());
  void writeOpfsCache(entry.file, bytes);
  return bytes;
}

let cachedIndexEntries: PackIndexEntry[] = [];

async function loadTier(entries: PackIndexEntry[], tier: 'core' | 'background') {
  let loaded = 0;
  await Promise.all(
    entries.map(async (entry) => {
      const t0 = performance.now();
      const bytes = await fetchPackBytes(entry);
      engine!.load_pack(bytes);
      loaded += 1;
      const ms = Math.round((performance.now() - t0) * 100) / 100;
      self.postMessage({
        type: 'progress',
        payload: {
          tier,
          loaded,
          total: entries.length,
          code: entry.manifest.code,
          title: entry.manifest.title,
          ms,
        },
      });
    })
  );
}

self.onmessage = async (ev: MessageEvent) => {
  const { id, type, payload } = ev.data;

  try {
    if (type === 'init') {
      const bootStart = performance.now();
      await init();
      engine = new WasmEngine();

      const idxResp = await fetch('/packs/index.json');
      if (!idxResp.ok) throw new Error('Missing /packs/index.json');
      const index: PackIndexEntry[] = await idxResp.json();
      cachedIndexEntries = index;

      const corePacks = index.filter((e) => (e.tier ?? 'core') === 'core');
      const bgPacks = index.filter((e) => e.tier === 'background');

      // Load Tier 1 (core) so the UI becomes interactive immediately
      await loadTier(corePacks, 'core');

      const rawBooks: [number, string, string, boolean][] = engine.list_books();
      const books = rawBooks.map(([bid, usfm, name, isNt]) => ({
        id: bid,
        usfm,
        name,
        isNt,
      }));

      const bootMs = Math.round((performance.now() - bootStart) * 100) / 100;
      self.postMessage({
        id,
        ok: true,
        result: {
          textPacks: engine.list_text_packs(),
          lexiconPacks: engine.list_lexicon_packs(),
          allManifests: engine.list_all_manifests(),
          books,
          gsePresets: engine.gse_presets(),
          synopsisCatalog: engine.synopsis_catalog(),
          bootMs,
          bgTotal: bgPacks.length,
        },
      });

      // Stream Tier 2 (LXX, SRGNT, ASV, YLT, Abbott-Smith, X-Refs, Church Fathers, TIPNR) in the background!
      if (bgPacks.length > 0) {
        void (async () => {
          for (const entry of bgPacks) {
            try {
              const t0 = performance.now();
              const bytes = await fetchPackBytes(entry);
              engine!.load_pack(bytes);
              const ms = Math.round((performance.now() - t0) * 100) / 100;
              self.postMessage({
                type: 'pack_ready',
                payload: {
                  code: entry.manifest.code,
                  kind: entry.manifest.kind,
                  title: entry.manifest.title,
                  ms,
                  textPacks: engine!.list_text_packs(),
                  lexiconPacks: engine!.list_lexicon_packs(),
                  allManifests: engine!.list_all_manifests(),
                },
              });
            } catch (e) {
              self.postMessage({
                type: 'pack_error',
                payload: { code: entry.manifest.code, error: String(e) },
              });
            }
          }
          self.postMessage({ type: 'all_packs_ready' });
        })();
      }
      return;
    }

    if (!engine) throw new Error('Engine not initialized');

    const t0 = performance.now();
    switch (type) {
      case 'parse_command': {
        const res = engine.parse_command(payload.input);
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'expand_nl': {
        const res = engine.expand_natural_language(payload.input, payload.activeVersion);
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'autocomplete': {
        const res = engine.autocomplete(payload.query, payload.activeVersion);
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        res.elapsedMs = ms;
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'search': {
        const res = engine.search(
          payload.versionCode,
          payload.query,
          payload.limitBooks ? new Uint8Array(payload.limitBooks) : undefined,
          payload.maxResults ?? 400
        );
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        res.elapsedMs = ms;
        self.postMessage({ id, ok: true, result: res, perf: { op: `search(${payload.versionCode})`, ms } });
        break;
      }
      case 'run_gse': {
        const res = engine.run_gse(payload.query, payload.maxResults ?? 400);
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        res.elapsedMs = ms;
        self.postMessage({ id, ok: true, result: res, perf: { op: `gse(${payload.query.version_code})`, ms } });
        break;
      }
      case 'extract_word_list': {
        const res = engine.extract_word_list(payload.versionCode, payload.filter);
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({ id, ok: true, result: res, perf: { op: `wlm(${payload.versionCode})`, ms } });
        break;
      }
      case 'combine_word_lists': {
        const res = engine.combine_word_lists(payload.a, payload.b, payload.op);
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'combine_verse_lists': {
        const res = engine.combine_verse_lists(
          new Uint32Array(payload.a),
          new Uint32Array(payload.b),
          payload.op
        );
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'get_chapter': {
        const res = engine.get_chapter(
          payload.versionCode,
          payload.bookId,
          payload.chapter,
          payload.opts as DisplayOptions
        );
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'get_parallel_verse': {
        const res = engine.get_parallel_verse(
          payload.versionCodes,
          payload.verseId,
          payload.opts as DisplayOptions
        );
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'get_verse_hub': {
        const vid: number = payload.verseId;
        const ver: string = payload.versionCode;
        const previewVer: string = payload.previewVersion ?? 'BSB';
        const crossRefs = engine.get_cross_refs(vid, previewVer, 25);
        const commentaries = engine.get_commentaries(vid, payload.authorFilter ?? undefined);
        const entities = engine.get_entities_for_verse(vid);
        const related = engine.get_related_verses(ver, vid, 20);
        const variants = engine.get_variants(vid);
        const elapsedMs = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({
          id,
          ok: true,
          result: { crossRefs, commentaries, entities, related, variants, elapsedMs },
          perf: { op: 'verse_hub', ms: elapsedMs },
        });
        break;
      }
      case 'get_syntax': {
        const res = engine.get_syntax(payload.verseId);
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({ id, ok: true, result: res, perf: { op: 'syntax_tree', ms } });
        break;
      }
      case 'get_collation': {
        const res = engine.get_collation(payload.verseId);
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({ id, ok: true, result: res, perf: { op: 'collation', ms } });
        break;
      }
      case 'search_lexicons': {
        const res = engine.search_lexicons(payload.query, payload.limit ?? 30);
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'lookup_semantic_domain': {
        const res = engine.lookup_semantic_domain(payload.domain, payload.limit ?? 60);
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'search_entities': {
        const res = engine.search_entities(payload.query, payload.limit ?? 30);
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'get_synopsis': {
        const res = engine.get_synopsis_pericope(
          payload.pericopeId,
          payload.englishVersion ?? 'BSB',
          payload.opts as DisplayOptions
        );
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'generate_report': {
        const res = engine.generate_verse_report(payload.verseId, payload.opts as DisplayOptions);
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({ id, ok: true, result: res, perf: { op: 'report_gen', ms } });
        break;
      }
      case 'inspect': {
        const gen: number = payload.gen ?? 0;
        if (gen < latestHoverGen) {
          self.postMessage({ id, ok: true, result: null, stale: true });
          return;
        }
        latestHoverGen = gen;
        const res = engine.inspect(
          payload.versionCode,
          payload.tokenId,
          payload.maxOccurrences ?? 60
        );
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({
          id,
          ok: true,
          result: res,
          gen,
          perf: { op: `hover(${payload.versionCode})`, ms },
        });
        break;
      }
      case 'lexical_profile': {
        const res = engine.lexical_profile(payload.versionCode, payload.tokenId);
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({
          id,
          ok: true,
          result: res,
          perf: { op: `sfl_profile(${payload.versionCode})`, ms },
        });
        break;
      }
      case 'distributional_neighbors': {
        const res = engine.distributional_neighbors(
          payload.versionCode,
          payload.tokenId,
          payload.limit ?? 14
        );
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({
          id,
          ok: true,
          result: res,
          perf: { op: `dist_sim(${payload.versionCode})`, ms },
        });
        break;
      }
      case 'thematic_graph': {
        const res = engine.thematic_graph(
          payload.versionCode,
          payload.scope,
          payload.anchorVerseId,
          payload.explicitVerseIds ? new Uint32Array(payload.explicitVerseIds) : undefined,
          payload.maxNodes ?? 28,
          payload.includeFunctionWords ?? false
        );
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({
          id,
          ok: true,
          result: res,
          perf: { op: `thematic_graph(${payload.scope})`, ms },
        });
        break;
      }
      case 'search_thematic_subgraph': {
        const res = engine.search_thematic_subgraph(payload.query);
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({
          id,
          ok: true,
          result: res,
          perf: { op: 'subgraph_search', ms },
        });
        break;
      }
      case 'analyze_itf': {
        const res = engine.analyze_itf(payload.query);
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({
          id,
          ok: true,
          result: res,
          perf: { op: 'itf_analysis', ms },
        });
        break;
      }
      case 'list_optional_packs': {
        if (cachedIndexEntries.length === 0) {
          const idxResp = await fetch('/packs/index.json');
          if (idxResp.ok) cachedIndexEntries = await idxResp.json();
        }
        const opt = cachedIndexEntries.filter((e) => e.tier === 'optional');
        self.postMessage({ id, ok: true, result: opt });
        break;
      }
      case 'list_ancient_packs': {
        const res = engine.list_ancient_packs();
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'load_optional_pack': {
        if (cachedIndexEntries.length === 0) {
          const idxResp = await fetch('/packs/index.json');
          if (idxResp.ok) cachedIndexEntries = await idxResp.json();
        }
        const target = String(payload.codeOrFile || '').toLowerCase();
        const entry = cachedIndexEntries.find(
          (e) => e.file.toLowerCase() === target || e.manifest.code.toLowerCase() === target
        );
        if (!entry) throw new Error(`Optional pack not found: ${payload.codeOrFile}`);
        const bytes = await fetchPackBytes(entry);
        engine.load_pack(bytes);
        const ancient = engine.list_ancient_packs();
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({
          id,
          ok: true,
          result: ancient,
          perf: { op: `load_ancient(${entry.manifest.code})`, ms },
        });
        break;
      }
      case 'get_ancient_passage': {
        const res = engine.get_ancient_passage(payload.corpusCode, payload.passageId);
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      case 'semantic_neighborhood': {
        const res = engine.semantic_neighborhood(
          payload.versionCode,
          payload.normLemma,
          payload.limit ?? 24
        );
        const ms = Math.round((performance.now() - t0) * 100) / 100;
        self.postMessage({
          id,
          ok: true,
          result: res,
          perf: { op: `neighborhood(${payload.normLemma})`, ms },
        });
        break;
      }
      case 'lemma_gloss_batch': {
        const res = engine.lemma_gloss_batch(payload.versionCode, payload.normLemmas ?? []);
        self.postMessage({ id, ok: true, result: res });
        break;
      }
      default:
        throw new Error(`Unknown worker action: ${type}`);
    }
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
