import { createEngineWorker } from './webWorkerFactory';
import type {
  AncientPassageView,
  AutocompleteResponse,
  BookMeta,
  ChapterView,
  CollationWitnessView,
  CommandAction,
  CorpusLexicalProfile,
  DisplayOptions,
  DistributionalNeighbors,
  EntityEntry,
  GlauxDistPack,
  GsePreset,
  GseQuery,
  HistoryGlobeArticlesPack,
  HistoryGlobeDataPack,
  IiifManuscriptIndex,
  ItfAnalysis,
  ItfQuery,
  LemmaMetaInfo,
  LexiconSearchHit,
  NlPlan,
  PackIndexEntry,
  PackManifest,
  PerfMetric,
  SearchResult,
  SemanticNeighborhoodGraph,
  SubgraphQuery,
  SubgraphSearchResult,
  SynopsisColumnView,
  SynopsisPericope,
  ThematicFormationGraph,
  ThematicScope,
  TokenAnalysis,
  VaultNoteSummary,
  VerseHubData,
  VerseSyntax,
  VerseView,
  WordListFilter,
  WordListItem,
} from '../types';

export interface LoadProgress {
  tier: 'core' | 'background';
  loaded: number;
  total: number;
  code: string;
  title: string;
  ms?: number;
}

export interface PackReadyEvent {
  code: string;
  kind: PackManifest['kind'];
  title: string;
  ms: number;
  textPacks: PackManifest[];
  lexiconPacks: PackManifest[];
  allManifests: PackManifest[];
}

export interface InitPayload {
  textPacks: PackManifest[];
  lexiconPacks: PackManifest[];
  allManifests: PackManifest[];
  books: BookMeta[];
  gsePresets: GsePreset[];
  synopsisCatalog: SynopsisPericope[];
  bootMs: number;
  bgTotal: number;
}

interface TimedResult<T> {
  data: T;
  ms: number;
}

interface InspectNativePayload {
  data: TokenAnalysis | null;
  ms: number;
  stale: boolean;
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function isTauriMacOS(): boolean {
  if (!isTauriDesktop()) return false;
  const ua = navigator.userAgent || '';
  const plat = navigator.platform || '';
  return /Mac|Darwin/i.test(plat) || /Macintosh|Mac OS X/i.test(ua);
}

export async function subscribeMenuEvents(
  handler: (action: string) => void
): Promise<() => void> {
  if (!isTauriDesktop()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<string>('sw://menu', (ev) => {
    handler(ev.payload);
  });
  return unlisten;
}

export async function subscribeVerseSync(
  handler: (verseId: number) => void
): Promise<() => void> {
  if (!isTauriDesktop()) return () => {};
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<number>('sw://sync-verse', (ev) => {
    if (typeof ev.payload === 'number' && ev.payload > 0) {
      handler(ev.payload);
    }
  });
  return unlisten;
}

class EngineClient {
  private worker: Worker | null = null;
  private reqId = 1;
  private hoverGen = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  private onProgressCb: ((p: LoadProgress) => void) | null = null;
  private onPackReadyCb: ((ev: PackReadyEvent) => void) | null = null;
  private onAllReadyCb: (() => void) | null = null;
  private onPerfCb: ((m: PerfMetric) => void) | null = null;
  private tauriCorePromise: Promise<typeof import('@tauri-apps/api/core')> | null = null;
  private tauriListenersAttached = false;

  constructor() {
    if (!isTauriDesktop()) {
      const worker = createEngineWorker();
      if (worker) {
        this.worker = worker;
        this.worker.onmessage = (ev: MessageEvent) => {
          const msg = ev.data;
          if (msg.type === 'progress') {
            this.onProgressCb?.(msg.payload as LoadProgress);
            return;
          }
          if (msg.type === 'pack_ready') {
            this.onPackReadyCb?.(msg.payload as PackReadyEvent);
            return;
          }
          if (msg.type === 'all_packs_ready') {
            this.onAllReadyCb?.();
            return;
          }
          if (msg.perf && this.onPerfCb) {
            this.onPerfCb({ op: msg.perf.op, ms: msg.perf.ms, at: Date.now() });
          }
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          if (msg.ok) {
            p.resolve(msg.result);
          } else {
            p.reject(new Error(msg.error ?? 'Worker error'));
          }
        };
      }
    }
  }

  private async tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    if (!this.tauriCorePromise) {
      this.tauriCorePromise = import('@tauri-apps/api/core');
    }
    const { invoke } = await this.tauriCorePromise;
    return invoke<T>(cmd, args);
  }

  private emitPerf(op: string, ms: number) {
    this.onPerfCb?.({ op, ms, at: Date.now() });
  }

  private call<T>(type: string, payload?: unknown): Promise<T> {
    if (!this.worker) {
      return Promise.reject(new Error('Web worker unavailable'));
    }
    const id = this.reqId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage({ id, type, payload });
    });
  }

  async init(handlers: {
    onProgress?: (p: LoadProgress) => void;
    onPackReady?: (ev: PackReadyEvent) => void;
    onAllReady?: () => void;
    onPerf?: (m: PerfMetric) => void;
  }): Promise<InitPayload> {
    this.onProgressCb = handlers.onProgress ?? null;
    this.onPackReadyCb = handlers.onPackReady ?? null;
    this.onAllReadyCb = handlers.onAllReady ?? null;
    this.onPerfCb = handlers.onPerf ?? null;

    if (isTauriDesktop()) {
      if (!this.tauriListenersAttached) {
        this.tauriListenersAttached = true;
        const { listen } = await import('@tauri-apps/api/event');
        await Promise.all([
          listen<LoadProgress>('sw://progress', (ev) => this.onProgressCb?.(ev.payload)),
          listen<PackReadyEvent>('sw://pack_ready', (ev) => this.onPackReadyCb?.(ev.payload)),
          listen('sw://all_packs_ready', () => this.onAllReadyCb?.()),
        ]);
      }
      return this.tauriInvoke<InitPayload>('engine_init');
    }

    return this.call<InitPayload>('init');
  }

  parseCommand(input: string): Promise<CommandAction> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<CommandAction>('engine_parse_command', { input });
    }
    return this.call<CommandAction>('parse_command', { input });
  }

  expandNaturalLanguage(input: string, activeVersion: string): Promise<NlPlan | null> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<NlPlan | null>('engine_expand_nl', { input, activeVersion });
    }
    return this.call<NlPlan | null>('expand_nl', { input, activeVersion });
  }

  async autocomplete(query: string, activeVersion: string): Promise<AutocompleteResponse> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<AutocompleteResponse>>('engine_autocomplete', {
        query,
        activeVersion,
      });
      res.data.elapsedMs = res.ms;
      return res.data;
    }
    return this.call<AutocompleteResponse>('autocomplete', { query, activeVersion });
  }

  async search(
    versionCode: string,
    query: string,
    limitBooks: number[] | null,
    maxResults = 400
  ): Promise<SearchResult> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<SearchResult>>('engine_search', {
        versionCode,
        query,
        limitBooks,
        maxResults,
      });
      res.data.elapsedMs = res.ms;
      this.emitPerf(`search(${versionCode})`, res.ms);
      return res.data;
    }
    return this.call<SearchResult>('search', { versionCode, query, limitBooks, maxResults });
  }

  async runGse(query: GseQuery, maxResults = 400): Promise<SearchResult> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<SearchResult>>('engine_run_gse', {
        query,
        maxResults,
      });
      res.data.elapsedMs = res.ms;
      this.emitPerf(`gse(${query.version_code})`, res.ms);
      return res.data;
    }
    return this.call<SearchResult>('run_gse', { query, maxResults });
  }

  async extractWordList(versionCode: string, filter: WordListFilter): Promise<WordListItem[]> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<WordListItem[]>>('engine_extract_word_list', {
        versionCode,
        filter,
      });
      this.emitPerf(`wlm(${versionCode})`, res.ms);
      return res.data;
    }
    return this.call<WordListItem[]>('extract_word_list', { versionCode, filter });
  }

  combineWordLists(
    a: WordListItem[],
    b: WordListItem[],
    op: 'union' | 'intersection' | 'difference'
  ): Promise<WordListItem[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<WordListItem[]>('engine_combine_word_lists', { a, b, op });
    }
    return this.call<WordListItem[]>('combine_word_lists', { a, b, op });
  }

  combineVerseLists(
    a: number[],
    b: number[],
    op: 'union' | 'intersection' | 'difference'
  ): Promise<number[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<number[]>('engine_combine_verse_lists', { a, b, op });
    }
    return this.call<number[]>('combine_verse_lists', { a, b, op });
  }

  getChapter(
    versionCode: string,
    bookId: number,
    chapter: number,
    opts: DisplayOptions
  ): Promise<ChapterView | null> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<ChapterView | null>('engine_get_chapter', {
        versionCode,
        bookId,
        chapter,
        opts,
      });
    }
    return this.call<ChapterView | null>('get_chapter', { versionCode, bookId, chapter, opts });
  }

  getParallelVerse(
    versionCodes: string[],
    verseId: number,
    opts: DisplayOptions
  ): Promise<VerseView[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<VerseView[]>('engine_get_parallel_verse', {
        versionCodes,
        verseId,
        opts,
      });
    }
    return this.call<VerseView[]>('get_parallel_verse', { versionCodes, verseId, opts });
  }

  async getVerseHub(
    versionCode: string,
    verseId: number,
    previewVersion = 'BSB',
    authorFilter?: string
  ): Promise<VerseHubData> {
    if (isTauriDesktop()) {
      const hub = await this.tauriInvoke<VerseHubData>('engine_get_verse_hub', {
        versionCode,
        verseId,
        previewVersion,
        authorFilter: authorFilter ?? null,
      });
      this.emitPerf('verse_hub', hub.elapsedMs);
      return hub;
    }
    return this.call<VerseHubData>('get_verse_hub', {
      versionCode,
      verseId,
      previewVersion,
      authorFilter,
    });
  }

  getSyntax(verseId: number): Promise<VerseSyntax | null> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<VerseSyntax | null>('engine_get_syntax', { verseId });
    }
    return this.call<VerseSyntax | null>('get_syntax', { verseId });
  }

  getCollation(verseId: number): Promise<CollationWitnessView[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<CollationWitnessView[]>('engine_get_collation', { verseId });
    }
    return this.call<CollationWitnessView[]>('get_collation', { verseId });
  }

  vaultGetDir(): Promise<string> {
    if (!isTauriDesktop()) return Promise.resolve('');
    return this.tauriInvoke<string>('vault_get_dir');
  }

  vaultSetDir(dir: string): Promise<string> {
    if (!isTauriDesktop()) return Promise.resolve('');
    return this.tauriInvoke<string>('vault_set_dir', { dir });
  }

  vaultReadNote(verseId: number): Promise<string> {
    if (!isTauriDesktop()) return Promise.resolve('');
    return this.tauriInvoke<string>('vault_read_note', { verseId });
  }

  vaultWriteNote(verseId: number, reference: string, content: string, highlight?: string | null): Promise<string> {
    if (!isTauriDesktop()) return Promise.resolve('');
    return this.tauriInvoke<string>('vault_write_note', {
      verseId,
      reference,
      content,
      highlight: highlight ?? null,
    });
  }

  vaultListNotes(): Promise<VaultNoteSummary[]> {
    if (!isTauriDesktop()) return Promise.resolve([]);
    return this.tauriInvoke<VaultNoteSummary[]>('vault_list_notes');
  }

  vaultReadTranslation(): Promise<string> {
    if (!isTauriDesktop()) return Promise.resolve('');
    return this.tauriInvoke<string>('vault_read_translation');
  }

  vaultWriteTranslation(json: string, markdown: string): Promise<string> {
    if (!isTauriDesktop()) return Promise.resolve('');
    return this.tauriInvoke<string>('vault_write_translation', { json, markdown });
  }

  openDetachedWindow(kind: 'manuscripts' | 'syntax' | 'synopsis' | 'atlas', verseId: number): Promise<void> {
    if (!isTauriDesktop()) return Promise.resolve();
    return this.tauriInvoke<void>('open_detached_window', { kind, verseId });
  }

  broadcastActiveVerse(verseId: number): Promise<void> {
    if (!isTauriDesktop()) return Promise.resolve();
    return this.tauriInvoke<void>('broadcast_active_verse', { verseId });
  }

  private iiifCache: Promise<IiifManuscriptIndex> | null = null;
  getIiifIndex(): Promise<IiifManuscriptIndex> {
    if (!this.iiifCache) {
      this.iiifCache = isTauriDesktop()
        ? this.tauriInvoke<IiifManuscriptIndex>('engine_get_iiif_index')
        : fetch('/packs/iiif-manuscripts.json').then((r) => r.json());
    }
    return this.iiifCache;
  }

  private glauxDistCache: Promise<GlauxDistPack | null> | null = null;
  getGlauxDist(): Promise<GlauxDistPack | null> {
    if (!this.glauxDistCache) {
      const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
      this.glauxDistCache = isTauriDesktop()
        ? this.tauriInvoke<GlauxDistPack>('engine_get_glaux_dist').catch(() => null)
        : fetch('/packs/glaux-dist.json')
            .then((r) =>
              r.ok
                ? r.json()
                : fetch(`${base}packs/glaux-dist.json`).then((r2) => (r2.ok ? r2.json() : null))
            )
            .catch(() => null);
    }
    return this.glauxDistCache;
  }

  private hgDataCache: Promise<HistoryGlobeDataPack | null> | null = null;
  getHistoryGlobeData(): Promise<HistoryGlobeDataPack | null> {
    if (!this.hgDataCache) {
      const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
      this.hgDataCache = isTauriDesktop()
        ? this.tauriInvoke<HistoryGlobeDataPack>('engine_get_history_globe_data').catch(() => null)
        : fetch('/packs/history-globe-data.json')
            .then((r) =>
              r.ok
                ? r.json()
                : fetch(`${base}packs/history-globe-data.json`).then((r2) => (r2.ok ? r2.json() : null))
            )
            .catch(() => null);
    }
    return this.hgDataCache;
  }

  private hgArticlesCache: Promise<HistoryGlobeArticlesPack | null> | null = null;
  getHistoryGlobeArticles(): Promise<HistoryGlobeArticlesPack | null> {
    if (!this.hgArticlesCache) {
      const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/');
      this.hgArticlesCache = isTauriDesktop()
        ? this.tauriInvoke<HistoryGlobeArticlesPack>('engine_get_history_globe_articles').catch(() => null)
        : fetch('/packs/history-globe-articles.json')
            .then((r) =>
              r.ok
                ? r.json()
                : fetch(`${base}packs/history-globe-articles.json`).then((r2) =>
                    r2.ok ? r2.json() : null
                  )
            )
            .catch(() => null);
    }
    return this.hgArticlesCache;
  }

  searchLexicons(query: string, limit = 30): Promise<LexiconSearchHit[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<LexiconSearchHit[]>('engine_search_lexicons', { query, limit });
    }
    return this.call<LexiconSearchHit[]>('search_lexicons', { query, limit });
  }

  lookupSemanticDomain(domain: string, limit = 60): Promise<LexiconSearchHit[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<LexiconSearchHit[]>('engine_lookup_semantic_domain', {
        domain,
        limit,
      });
    }
    return this.call<LexiconSearchHit[]>('lookup_semantic_domain', { domain, limit });
  }

  searchEntities(query: string, limit = 30): Promise<EntityEntry[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<EntityEntry[]>('engine_search_entities', { query, limit });
    }
    return this.call<EntityEntry[]>('search_entities', { query, limit });
  }

  getSynopsis(
    pericopeId: string,
    englishVersion: string,
    opts: DisplayOptions
  ): Promise<SynopsisColumnView[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<SynopsisColumnView[]>('engine_get_synopsis', {
        pericopeId,
        englishVersion,
        opts,
      });
    }
    return this.call<SynopsisColumnView[]>('get_synopsis', { pericopeId, englishVersion, opts });
  }

  async generateReport(verseId: number, opts: DisplayOptions): Promise<string> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<string>>('engine_generate_report', {
        verseId,
        opts,
      });
      this.emitPerf('report_gen', res.ms);
      return res.data;
    }
    return this.call<string>('generate_report', { verseId, opts });
  }

  async inspect(
    versionCode: string,
    tokenId: number,
    maxOccurrences = 60
  ): Promise<TokenAnalysis | null> {
    const gen = ++this.hoverGen;
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<InspectNativePayload>('engine_inspect', {
        versionCode,
        tokenId,
        maxOccurrences,
        gen,
      });
      if (!res.stale) {
        this.emitPerf(`hover(${versionCode})`, res.ms);
      }
      return res.data;
    }
    return this.call<TokenAnalysis | null>('inspect', {
      versionCode,
      tokenId,
      maxOccurrences,
      gen,
    });
  }

  async getLexicalProfile(
    versionCode: string,
    tokenId: number
  ): Promise<CorpusLexicalProfile | null> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<CorpusLexicalProfile | null>>(
        'engine_lexical_profile',
        { versionCode, tokenId }
      );
      this.emitPerf(`sfl_profile(${versionCode})`, res.ms);
      return res.data;
    }
    return this.call<CorpusLexicalProfile | null>('lexical_profile', {
      versionCode,
      tokenId,
    });
  }

  async getDistributionalNeighbors(
    versionCode: string,
    tokenId: number,
    limit = 14
  ): Promise<DistributionalNeighbors | null> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<DistributionalNeighbors | null>>(
        'engine_distributional_neighbors',
        { versionCode, tokenId, limit }
      );
      this.emitPerf(`dist_sim(${versionCode})`, res.ms);
      return res.data;
    }
    return this.call<DistributionalNeighbors | null>('distributional_neighbors', {
      versionCode,
      tokenId,
      limit,
    });
  }

  async getThematicGraph(
    versionCode: string,
    scope: ThematicScope,
    anchorVerseId: number,
    explicitVerseIds?: number[],
    maxNodes = 28,
    includeFunctionWords = false
  ): Promise<ThematicFormationGraph | null> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<ThematicFormationGraph | null>>(
        'engine_thematic_graph',
        {
          versionCode,
          scope,
          anchorVerseId,
          explicitVerseIds: explicitVerseIds ?? null,
          maxNodes,
          includeFunctionWords,
        }
      );
      this.emitPerf(`thematic_graph(${scope})`, res.ms);
      return res.data;
    }
    return this.call<ThematicFormationGraph | null>('thematic_graph', {
      versionCode,
      scope,
      anchorVerseId,
      explicitVerseIds,
      maxNodes,
      includeFunctionWords,
    });
  }

  async searchThematicSubgraph(
    query: SubgraphQuery
  ): Promise<SubgraphSearchResult | null> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<SubgraphSearchResult | null>>(
        'engine_search_thematic_subgraph',
        { query }
      );
      this.emitPerf('subgraph_search', res.ms);
      return res.data;
    }
    return this.call<SubgraphSearchResult | null>('search_thematic_subgraph', {
      query,
    });
  }

  async analyzeItf(query: ItfQuery): Promise<ItfAnalysis | null> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<ItfAnalysis | null>>(
        'engine_analyze_itf',
        { query }
      );
      this.emitPerf('itf_analysis', res.ms);
      return res.data;
    }
    return this.call<ItfAnalysis | null>('analyze_itf', { query });
  }

  async getOptionalPacks(): Promise<PackIndexEntry[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<PackIndexEntry[]>('engine_list_optional_packs');
    }
    return this.call<PackIndexEntry[]>('list_optional_packs');
  }

  async listAncientPacks(): Promise<PackManifest[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<PackManifest[]>('engine_list_ancient_packs');
    }
    return this.call<PackManifest[]>('list_ancient_packs');
  }

  async loadOptionalPack(codeOrFile: string): Promise<PackManifest[]> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<PackManifest[]>('engine_load_optional_pack', { codeOrFile });
    }
    return this.call<PackManifest[]>('load_optional_pack', { codeOrFile });
  }

  async getAncientPassage(corpusCode: string, passageId: number): Promise<AncientPassageView | null> {
    if (isTauriDesktop()) {
      return this.tauriInvoke<AncientPassageView | null>('engine_get_ancient_passage', {
        corpusCode,
        passageId,
      });
    }
    return this.call<AncientPassageView | null>('get_ancient_passage', {
      corpusCode,
      passageId,
    });
  }

  async getSemanticNeighborhood(
    versionCode: string,
    normLemma: string,
    limit = 24
  ): Promise<SemanticNeighborhoodGraph | null> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<SemanticNeighborhoodGraph | null>>(
        'engine_semantic_neighborhood',
        {
          versionCode,
          normLemma,
          limit,
        }
      );
      this.emitPerf(`semantic_neighborhood(${versionCode})`, res.ms);
      return res.data;
    }
    return this.call<SemanticNeighborhoodGraph | null>('semantic_neighborhood', {
      versionCode,
      normLemma,
      limit,
    });
  }

  async lookupLemmaMetaBatch(
    versionCode: string,
    normLemmas: string[]
  ): Promise<Record<string, LemmaMetaInfo>> {
    if (isTauriDesktop()) {
      const res = await this.tauriInvoke<TimedResult<Record<string, LemmaMetaInfo>>>(
        'engine_lemma_gloss_batch',
        {
          versionCode,
          normLemmas,
        }
      );
      this.emitPerf(`lemma_gloss_batch(${normLemmas.length})`, res.ms);
      return res.data;
    }
    return this.call<Record<string, LemmaMetaInfo>>('lemma_gloss_batch', {
      versionCode,
      normLemmas,
    });
  }
}

export const engineClient = new EngineClient();
