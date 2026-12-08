import { For, Show, createEffect, createSignal } from 'solid-js';
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Layers,
  MapPin,
  Network,
  ScrollText,
  Sparkles,
} from 'lucide-solid';
import { ManuscriptViewer } from './ManuscriptViewer';
import { SyntaxViewer } from './SyntaxViewer';
import { AttentionDot, Badge, EmptyState, SegmentTabs, StatTile } from './ui';
import { engineClient, isTauriDesktop } from '../worker/client';
import {
  fetchAvailableCommentaries,
  fetchVerseCommentaries,
  type FreeBibleCommentaryEntry,
  type FreeBibleCommentaryMeta,
  type FreeBibleFootnote,
} from '../worker/freeBibleApi';
import {
  unpackVerseId,
  type AnalysisTab,
  type BookMeta,
  type CollationWitnessView,
  type CorpusLexicalProfile,
  type DistributionalNeighbors,
  type GlauxDistPack,
  type LexiconSearchHit,
  type SearchResult,
  type TokenAnalysis,
  type VaultNoteSummary,
  type VerseHubData,
  type VerseSyntax,
  type VerseView,
} from '../types';

interface AnalysisPaneProps {
  paneTitle: string;
  activeTab: AnalysisTab;
  onTabChange: (tab: AnalysisTab) => void;
  analysis: TokenAnalysis | null;
  activeVerseId: number;
  parallelVerses: VerseView[];
  freeParallelVerses?: (VerseView & { fromCache: boolean; freeApiId: string; footnotes: FreeBibleFootnote[] })[];
  pinnedCommentaryIds?: string[];
  verseHub: VerseHubData | null;
  verseSyntax: VerseSyntax | null;
  verseCollation?: CollationWitnessView[];
  activeHighlight?: string | null;
  searchResult: SearchResult | null;
  books: BookMeta[];
  frozen: boolean;
  externalAuthorFilter?: string | null;
  onJumpVerse: (verseId: number) => void;
  onRunCommand: (cmd: string, targetVersion?: string) => void;
  onOpenReport: () => void;
  onOpenManuscripts?: () => void;
  onOpenPhrasing?: () => void;
  onOpenThematics?: (opts?: { view?: 'formations' | 'neighborhood'; seedLemma?: string }) => void;
  onOpenLibrary?: () => void;
  onOpenAtlas?: (placeName?: string) => void;
}

const PRIMARY_TABS: { id: AnalysisTab; label: string }[] = [
  { id: 'analysis', label: 'Analysis' },
  { id: 'profile', label: 'SFL' },
  { id: 'syntax', label: 'Syntax' },
  { id: 'use', label: 'Use' },
  { id: 'xrefs', label: 'X-Refs' },
  { id: 'fathers', label: 'Fathers' },
  { id: 'mss', label: 'MSS' },
];

const SECONDARY_TABS: { id: AnalysisTab; label: string; desc: string }[] = [
  { id: 'forms', label: 'Forms', desc: 'Inflected morphology breakdown' },
  { id: 'word', label: 'Word', desc: '11 offline lexicons (UBS, LSJ, Thayer, BDB, STEP, Abbott, Dodson)' },
  { id: 'versions', label: 'Versions', desc: 'Local .spack + 1,518 Free Bible API texts' },
  { id: 'stats', label: 'Stats', desc: 'Book-by-book distribution chart' },
  { id: 'notes', label: 'Notes', desc: 'Markdown notes vault & study journal' },
];

export function AnalysisPane(props: AnalysisPaneProps) {
  const [useScope, setUseScope] = createSignal<'book' | 'corpus'>('book');
  const [useMatch, setUseMatch] = createSignal<'lemma' | 'form'>('lemma');
  const [statsSource, setStatsSource] = createSignal<'word' | 'search'>('word');
  const [xrefMode, setXrefMode] = createSignal<'tsk' | 'related'>('tsk');
  const [fatherFilter, setFatherFilter] = createSignal<string>('ALL');
  const [commentarySource, setCommentarySource] = createSignal<'fathers' | 'freeapi'>('fathers');
  const [freeCommentaries, setFreeCommentaries] = createSignal<FreeBibleCommentaryEntry[]>([]);
  const [freeComLoading, setFreeComLoading] = createSignal(false);
  const [freeComCatalog, setFreeComCatalog] = createSignal<Map<string, FreeBibleCommentaryMeta>>(new Map());
  const [sflProfile, setSflProfile] = createSignal<CorpusLexicalProfile | null>(null);
  const [sflLoading, setSflLoading] = createSignal(false);
  const [moreOpen, setMoreOpen] = createSignal(false);

  let sflGen = 0;
  const [distNeighbors, setDistNeighbors] = createSignal<DistributionalNeighbors | null>(null);
  const [distLoading, setDistLoading] = createSignal(false);
  const [glauxDist, setGlauxDist] = createSignal<GlauxDistPack | null>(null);

  createEffect(() => {
    if (props.activeTab !== 'profile') return;
    if (!glauxDist()) {
      void engineClient.getGlauxDist().then((pack) => {
        if (pack) setGlauxDist(pack);
      });
    }
    const a = props.analysis;
    if (!a) {
      setSflProfile(null);
      setDistNeighbors(null);
      return;
    }
    const gen = ++sflGen;
    setSflLoading(true);
    setDistLoading(true);
    void engineClient
      .getLexicalProfile(a.pack_code, a.token_id)
      .then((res) => {
        if (gen === sflGen) setSflProfile(res);
      })
      .catch(() => {
        if (gen === sflGen) setSflProfile(null);
      })
      .finally(() => {
        if (gen === sflGen) setSflLoading(false);
      });

    void engineClient
      .getDistributionalNeighbors(a.pack_code, a.token_id, 12)
      .then((res) => {
        if (gen === sflGen) setDistNeighbors(res);
      })
      .catch(() => {
        if (gen === sflGen) setDistNeighbors(null);
      })
      .finally(() => {
        if (gen === sflGen) setDistLoading(false);
      });
  });

  let freeComGen = 0;
  createEffect(() => {
    if (props.activeTab !== 'fathers' || commentarySource() !== 'freeapi') return;
    const vid = props.activeVerseId;
    const ids = props.pinnedCommentaryIds ?? [];
    const { book, chapter, verse } = unpackVerseId(vid);
    const usfm = props.books.find((b) => b.id === book)?.usfm;
    if (!usfm || ids.length === 0) {
      setFreeCommentaries([]);
      return;
    }
    const gen = ++freeComGen;
    setFreeComLoading(true);
    void (async () => {
      try {
        let catMap = freeComCatalog();
        if (catMap.size === 0) {
          const { commentaries } = await fetchAvailableCommentaries();
          catMap = new Map(commentaries.map((c) => [c.id, c]));
          if (gen === freeComGen) setFreeComCatalog(catMap);
        }
        const rows = await fetchVerseCommentaries(ids, catMap, usfm, chapter, verse);
        if (gen === freeComGen) setFreeCommentaries(rows);
      } catch {
        if (gen === freeComGen) setFreeCommentaries([]);
      } finally {
        if (gen === freeComGen) setFreeComLoading(false);
      }
    })();
  });

  createEffect(() => {
    const ext = props.externalAuthorFilter;
    if (ext) {
      const match = uniqueFathers().find((a) => a.toLowerCase().includes(ext.toLowerCase()));
      if (match) setFatherFilter(match);
    }
  });

  const [lexQuery, setLexQuery] = createSignal('');
  const [lexSearchHits, setLexSearchHits] = createSignal<LexiconSearchHit[] | null>(null);
  const [activeDomain, setActiveDomain] = createSignal<string | null>(null);
  const [domainHits, setDomainHits] = createSignal<LexiconSearchHit[]>([]);

  const [noteText, setNoteText] = createSignal('');
  const [noteSavedMsg, setNoteSavedMsg] = createSignal('');
  const [vaultDir, setVaultDir] = createSignal('');
  const [vaultDirDraft, setVaultDirDraft] = createSignal('');
  const [editingVaultDir, setEditingVaultDir] = createSignal(false);
  const [vaultFileName, setVaultFileName] = createSignal('');
  const [vaultNotes, setVaultNotes] = createSignal<VaultNoteSummary[]>([]);
  const [collationFilter, setCollationFilter] = createSignal<'all' | 'divergent'>('all');

  let vaultSaveTimer: number | undefined;

  async function refreshVaultMeta() {
    if (!isTauriDesktop()) return;
    try {
      const [dir, list] = await Promise.all([engineClient.vaultGetDir(), engineClient.vaultListNotes()]);
      setVaultDir(dir);
      setVaultDirDraft(dir);
      setVaultNotes(list);
    } catch {}
  }

  createEffect(() => {
    const vid = props.activeVerseId;
    setNoteSavedMsg('');
    if (isTauriDesktop()) {
      void (async () => {
        if (!vaultDir()) await refreshVaultMeta();
        try {
          const diskText = await engineClient.vaultReadNote(vid);
          if (diskText) {
            setNoteText(diskText);
          } else {
            setNoteText(localStorage.getItem(`sw-note-${vid}`) ?? '');
          }
        } catch {
          setNoteText(localStorage.getItem(`sw-note-${vid}`) ?? '');
        }
      })();
    } else {
      try {
        setNoteText(localStorage.getItem(`sw-note-${vid}`) ?? '');
      } catch {
        setNoteText('');
      }
    }
  });

  function saveNote(val: string) {
    setNoteText(val);
    const vid = props.activeVerseId;
    const refLabel = curRefLabel();
    const hl = props.activeHighlight ?? null;
    try {
      const key = `sw-note-${vid}`;
      if (val.trim()) localStorage.setItem(key, val);
      else localStorage.removeItem(key);
    } catch {}

    if (isTauriDesktop()) {
      setNoteSavedMsg('Saving…');
      if (vaultSaveTimer) window.clearTimeout(vaultSaveTimer);
      vaultSaveTimer = window.setTimeout(async () => {
        try {
          const fname = await engineClient.vaultWriteNote(vid, refLabel, val, hl);
          setVaultFileName(fname);
          setNoteSavedMsg(fname ? `Saved ${fname}` : 'Cleared');
          const list = await engineClient.vaultListNotes();
          setVaultNotes(list);
        } catch {
          setNoteSavedMsg('Saved locally');
        }
      }, 320);
    } else {
      setNoteSavedMsg('Saved');
    }
  }

  async function applyVaultDir() {
    const next = vaultDirDraft().trim();
    if (!next) return;
    try {
      const resolved = await engineClient.vaultSetDir(next);
      setVaultDir(resolved);
      setVaultDirDraft(resolved);
      setEditingVaultDir(false);
      setNoteSavedMsg('Vault updated');
      const list = await engineClient.vaultListNotes();
      setVaultNotes(list);
    } catch (e) {
      setNoteSavedMsg(`Error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  function exportAllWebNotes() {
    const entries: { vid: number; ref: string; text: string }[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith('sw-note-')) continue;
        const vid = Number(k.slice(8));
        const text = localStorage.getItem(k) ?? '';
        if (!text.trim() || !Number.isFinite(vid)) continue;
        const { book, chapter, verse } = unpackVerseId(vid);
        const b = bookMap().get(book);
        entries.push({ vid, ref: `${b?.name ?? `Book ${book}`} ${chapter}:${verse}`, text });
      }
    } catch {}
    entries.sort((a, b) => a.vid - b.vid);
    const md =
      entries.length === 0
        ? `# ScriptureWorks Notes\n\nNo saved notes yet.\n`
        : `# ScriptureWorks Study Notes\n\n` +
          entries.map((e) => `## ${e.ref}\n\n${e.text.trim()}\n`).join('\n---\n\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'scriptureworks-notes.md';
    a.click();
    URL.revokeObjectURL(url);
    setNoteSavedMsg(`Exported ${entries.length} note${entries.length === 1 ? '' : 's'}`);
  }

  const filteredCollation = () => {
    const all = props.verseCollation ?? [];
    if (collationFilter() === 'divergent') return all.filter((w) => w.differs);
    return all;
  };

  async function exploreDomain(domain: string) {
    if (activeDomain() === domain) {
      setActiveDomain(null);
      setDomainHits([]);
      return;
    }
    setActiveDomain(domain);
    const hits = await engineClient.lookupSemanticDomain(domain, 40);
    setDomainHits(hits);
  }

  async function runLexSearch(q: string) {
    setLexQuery(q);
    if (!q.trim()) {
      setLexSearchHits(null);
      return;
    }
    const hits = await engineClient.searchLexicons(q, 25);
    setLexSearchHits(hits);
  }

  const bookMap = () => {
    const m = new Map<number, BookMeta>();
    for (const b of props.books) m.set(b.id, b);
    return m;
  };

  const isHeb = () => props.analysis?.pack_code === 'WLC';
  const isGrc = () => {
    const c = props.analysis?.pack_code;
    return c === 'N1904' || c === 'LXX' || c === 'SRGNT';
  };
  const wordClass = () => (isHeb() ? 'text-heb' : isGrc() ? 'text-grc' : 'text-eng');

  const hebrewLxxBridge = () => {
    const d = props.analysis?.domain ?? '';
    if (!d.startsWith('LXX:')) return null;
    const body = d.slice(4);
    const [grk, strong] = body.split('|');
    return { greek: grk || '', strong: strong || '' };
  };

  const activeUseList = () => {
    const a = props.analysis;
    if (!a) return [];
    if (useMatch() === 'form') return a.exact_form_occurrences;
    return useScope() === 'book' ? a.book_occurrences : a.corpus_occurrences;
  };

  const activeDistribution = () => {
    if (statsSource() === 'search' && props.searchResult && props.searchResult.book_counts.length > 0) {
      return props.searchResult.book_counts;
    }
    return props.analysis?.book_distribution ?? [];
  };

  const maxDistCount = () => activeDistribution().reduce((mx, [, cnt]) => (cnt > mx ? cnt : mx), 1);

  const uniqueFathers = () => {
    const set = new Set<string>();
    for (const c of props.verseHub?.commentaries ?? []) set.add(c.author);
    return Array.from(set);
  };

  const filteredCommentaries = () => {
    const list = props.verseHub?.commentaries ?? [];
    const f = fatherFilter();
    return f === 'ALL' ? list : list.filter((c) => c.author === f);
  };

  const curRefLabel = () => {
    const { book, chapter, verse } = unpackVerseId(props.activeVerseId);
    const b = bookMap().get(book);
    return `${b?.name ?? 'Book'} ${chapter}:${verse}`;
  };

  const needsHoveredToken = () =>
    props.activeTab === 'analysis' || props.activeTab === 'use' || props.activeTab === 'forms';

  const activeSecondaryTab = () => SECONDARY_TABS.find((t) => t.id === props.activeTab) ?? null;

  return (
    <section class="pane" aria-label={props.paneTitle}>
      <div class="tab-bar tab-bar-single" role="tablist">
        <div class="tab-strip-main">
          <For each={PRIMARY_TABS}>
            {(tab) => {
              const count = () => {
                if (tab.id === 'xrefs' && props.verseHub?.crossRefs.length)
                  return props.verseHub.crossRefs.length;
                if (tab.id === 'fathers' && props.verseHub?.commentaries.length)
                  return props.verseHub.commentaries.length;
                return null;
              };
              const hasVariantDot = () => tab.id === 'mss' && Boolean(props.verseHub?.variants.has_difference);
              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={props.activeTab === tab.id}
                  class={`tab-btn ${props.activeTab === tab.id ? 'active' : ''}`}
                  onClick={() => {
                    setMoreOpen(false);
                    props.onTabChange(tab.id);
                  }}
                >
                  {tab.label}
                  <Show when={count() !== null}>
                    <span class="tab-count">{count()}</span>
                  </Show>
                  <Show when={hasVariantDot()}>
                    <AttentionDot color="amber" title="Textual variant between N1904 and SRGNT" />
                  </Show>
                </button>
              );
            }}
          </For>
        </div>

        <div class="popover-anchor">
          <button
            type="button"
            class={`tab-btn ${activeSecondaryTab() ? 'active' : ''}`}
            aria-expanded={moreOpen()}
            onClick={() => setMoreOpen((v) => !v)}
            title="More inspector views (Forms, Word, Versions, Stats, Notes)"
          >
            {activeSecondaryTab()?.label ?? 'More'} <ChevronDown size={11} />
          </button>
          <Show when={moreOpen()}>
            <div class="dropdown-panel dropdown-right" style={{ 'min-width': '200px' }}>
              <For each={SECONDARY_TABS}>
                {(tab) => (
                  <button
                    type="button"
                    class={`dropdown-item ${props.activeTab === tab.id ? 'active' : ''}`}
                    onClick={() => {
                      props.onTabChange(tab.id);
                      setMoreOpen(false);
                    }}
                  >
                    <span class="dropdown-item-label">{tab.label}</span>
                    <span class="dropdown-item-desc">{tab.desc}</span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>
      </div>

      <div class="analysis-body scroller">
        <Show
          when={!needsHoveredToken() || props.analysis}
          fallback={
            <EmptyState
              icon={<BookOpen size={22} />}
              title="Hover any biblical word"
              description="Move across Greek (N1904 / LXX / SRGNT), Hebrew (WLC), or English text to inspect parsing, usage, forms, and lexicons. Hold Shift to freeze."
            />
          }
        >
          {/* 1. ANALYSIS TAB */}
          <Show when={props.activeTab === 'analysis' && props.analysis}>
            {(a) => (
              <div class="select-text">
                <div class="section-card">
                  <div class="headword-main">
                    <div>
                      <span class={`headword-surface ${wordClass()}`}>{a().surface}</span>
                      <Show when={a().lemma}>
                        <span class={`headword-lemma ${wordClass()}`} style={{ 'margin-left': '8px' }}>
                          ({a().lemma})
                        </span>
                      </Show>
                    </div>
                    <div style={{ display: 'flex', gap: '4px', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
                      <Show when={a().strong}>
                        <Badge
                          variant="accent"
                          title="Click to search Strong's number"
                          onClick={() => props.onRunCommand(`.${a().strong}`)}
                        >
                          {a().strong}
                        </Badge>
                      </Show>
                      <Show when={a().morph_code}>
                        <Badge variant="outline">{a().morph_code}</Badge>
                      </Show>
                    </div>
                  </div>

                  <Show when={a().morph_human}>
                    <div style={{ 'margin-top': '5px', 'font-weight': 500, color: 'var(--semantic-blue)' }}>
                      {a().morph_human}
                    </div>
                  </Show>

                  <Show when={a().gloss}>
                    <div style={{ 'margin-top': '4px', 'font-size': '0.88rem' }}>
                      <span style={{ color: 'var(--muted-foreground)' }}>Gloss: </span>
                      <span style={{ 'font-weight': 500 }}>{a().gloss}</span>
                    </div>
                  </Show>

                  <Show when={hebrewLxxBridge()}>
                    {(br) => (
                      <div class="bridge-row">
                        <span class="pill-label">LXX Parallel</span>
                        <button
                          type="button"
                          class="bridge-chip text-grc"
                          style={{ 'font-size': '0.9rem' }}
                          title="Search this aligned Greek word in LXX"
                          onClick={() => props.onRunCommand(`.${br().greek}`, 'LXX')}
                        >
                          {br().greek}
                          <ArrowUpRight size={12} />
                        </button>
                        <Show when={br().strong}>
                          <button
                            type="button"
                            class="bridge-chip"
                            title="Search this Strong's equivalent in Greek NT (N1904)"
                            onClick={() => props.onRunCommand(`.${br().strong}`, 'N1904')}
                          >
                            NT {br().strong}
                            <ArrowUpRight size={12} />
                          </button>
                        </Show>
                      </div>
                    )}
                  </Show>

                  <Show when={a().syntax_role || (a().domain && !a().domain.startsWith('LXX:'))}>
                    <div style={{ 'margin-top': '5px', 'font-size': '0.73rem', color: 'var(--muted-foreground)' }}>
                      <Show when={a().syntax_role}>
                        <span>{isHeb() ? 'Translit' : 'Role'}: {a().syntax_role}</span>
                      </Show>
                      <Show when={a().domain && !a().domain.startsWith('LXX:')}>
                        <span style={{ 'margin-left': '10px' }}>LN Domain: {a().domain}</span>
                      </Show>
                    </div>
                  </Show>

                  <div class="stat-grid">
                    <StatTile label={`In ${a().book_name}`} value={a().book_lemma_count} />
                    <StatTile label={`In ${a().pack_code} (lemma)`} value={a().corpus_lemma_count} />
                  </div>
                </div>

                {/* Entities in active verse (STEPBible TIPNR) */}
                <Show when={(props.verseHub?.entities.length ?? 0) > 0}>
                  <div class="entity-strip">
                    <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '8px' }}>
                      <span class="pill-label">People &amp; Places — {curRefLabel()}</span>
                      <Show when={props.onOpenAtlas}>
                        <button
                          type="button"
                          class="btn btn-xs"
                          onClick={() => props.onOpenAtlas?.()}
                          title="Open Biblical Atlas & Historical Geography"
                        >
                          <MapPin size={11} /> Open in Atlas
                        </button>
                      </Show>
                    </div>
                    <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px', 'margin-top': '5px' }}>
                      <For each={props.verseHub!.entities}>
                        {(ent) => (
                          <span
                            class="entity-chip"
                            title={
                              ent.kind === 'Place' && props.onOpenAtlas
                                ? `Open ${ent.name} in Biblical Atlas — ${ent.description} (${ent.verses.length} refs)`
                                : `${ent.kind}: ${ent.description} (${ent.verses.length} refs)`
                            }
                            onClick={() => {
                              if (ent.kind === 'Place' && props.onOpenAtlas) {
                                props.onOpenAtlas(ent.name);
                              } else if (ent.strong) {
                                props.onRunCommand(`.${ent.strong}`);
                              }
                            }}
                          >
                            <Show when={ent.kind === 'Place'}>
                              <MapPin size={10} style={{ 'vertical-align': '-1px', 'margin-right': '3px', color: 'var(--semantic-amber)' }} />
                            </Show>
                            {ent.name} <span style={{ color: 'var(--muted-foreground)' }}>· {ent.kind}</span>
                          </span>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>

                {/* Combined Lexicon Summary (UBS + Abbott-Smith) */}
                <Show when={a().lexicons.length > 0}>
                  <For each={a().lexicons}>
                    {(lex) => (
                      <div class="lex-block">
                        <div class="lex-title">{lex.lexicon_title}</div>
                        <For each={lex.entries.slice(0, 2)}>
                          {(entry) => (
                            <div style={{ 'margin-bottom': '8px' }}>
                              <div style={{ 'font-weight': 500 }}>
                                <span class={wordClass()} style={{ 'font-size': '1rem' }}>{entry.headword}</span>
                                <Show when={entry.summary}>
                                  <span style={{ color: 'var(--semantic-emerald)', 'margin-left': '8px' }}>
                                    — {entry.summary}
                                  </span>
                                </Show>
                              </div>
                              <For each={entry.senses.slice(0, 3)}>
                                {(s) => (
                                  <div class="sense-item" style={{ 'margin-top': '5px' }}>
                                    <Show when={s.domain}>
                                      <button
                                        type="button"
                                        class="sense-domain-btn"
                                        title="Explore all words in this semantic domain"
                                        onClick={() => {
                                          props.onTabChange('word');
                                          void exploreDomain(s.domain);
                                        }}
                                      >
                                        {s.domain} ↗
                                      </button>
                                    </Show>
                                    <div class="sense-def">{s.definition}</div>
                                  </div>
                                )}
                              </For>
                            </div>
                          )}
                        </For>
                      </div>
                    )}
                  </For>
                </Show>

                <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => props.onRunCommand(`.${a().lemma || a().surface}`, a().pack_code)}
                  >
                    Search Lemma ({a().corpus_lemma_count})
                  </button>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => props.onRunCommand(`.=${a().surface}`, a().pack_code)}
                  >
                    Exact Form ({a().corpus_form_count})
                  </button>
                  <Show when={isGrc() && a().pack_code === 'N1904'}>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => props.onRunCommand(`.${a().lemma || a().surface}`, 'LXX')}
                    >
                      Find in LXX <ArrowUpRight size={12} />
                    </button>
                  </Show>
                  <Show when={a().pack_code === 'LXX'}>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => props.onRunCommand(`.${a().lemma || a().surface}`, 'N1904')}
                    >
                      Find in NT <ArrowUpRight size={12} />
                    </button>
                  </Show>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => props.onTabChange('profile')}
                    title="Open Barr/Porter/Wishart Corpus-Driven SFL & Monosemic Lexical Profile"
                  >
                    <Sparkles size={11} /> Corpus SFL Profile →
                  </button>
                </div>

                {/* 1-CLICK EXTERNAL SCHOLARLY LEXICON BRIDGES (Logeion, CAL, Sefaria, Accordance, Logos) */}
                <Show when={(isGrc() || isHeb()) && (a().lemma || a().surface)}>
                  {(() => {
                    const rawLemma = (a().lemma || a().surface).trim();
                    const enc = encodeURIComponent(rawLemma);
                    return (
                      <div class="ext-lex-row">
                        <span class="pane-meta">Deep-link lemma:</span>
                        <Show when={isGrc()}>
                          <a class="example-chip" href={`https://logeion.uchicago.edu/${enc}`} target="_blank" rel="noopener noreferrer">
                            Logeion ↗
                          </a>
                          <a class="example-chip" href={`https://papyri.info/search?STRING=${enc}`} target="_blank" rel="noopener noreferrer">
                            Papyri.info ↗
                          </a>
                          <a class="example-chip" href={`accord://read/BDAG?${enc}`} title="Open in Accordance (if installed with BDAG)">
                            Accordance BDAG ↗
                          </a>
                          <a class="example-chip" href={`logos4:Headword;hw=greek:${enc}`} title="Open in Logos (if installed)">
                            Logos ↗
                          </a>
                        </Show>
                        <Show when={isHeb()}>
                          <a class="example-chip" href={`https://www.sefaria.org/search?q=${enc}&tab=text&tvar=1&tsort=relevance&svar=1&ssort=relevance`} target="_blank" rel="noopener noreferrer">
                            Sefaria / Jastrow ↗
                          </a>
                          <a class="example-chip" href={`https://cal.huc.edu/`} target="_blank" rel="noopener noreferrer">
                            CAL Aramaic ↗
                          </a>
                          <a class="example-chip" href={`accord://read/HALOT?${enc}`} title="Open in Accordance (if installed with HALOT)">
                            Accordance HALOT ↗
                          </a>
                          <a class="example-chip" href={`logos4:Headword;hw=hebrew:${enc}`} title="Open in Logos (if installed)">
                            Logos ↗
                          </a>
                        </Show>
                      </div>
                    );
                  })()}
                </Show>
              </div>
            )}
          </Show>

          {/* 2. USE TAB */}
          <Show when={props.activeTab === 'use' && props.analysis}>
            {(a) => (
              <div>
                <div class="use-toggle-row">
                  <SegmentTabs
                    ariaLabel="Usage scope"
                    value={useMatch() === 'form' ? 'form' : useScope()}
                    onChange={(v) => {
                      if (v === 'form') {
                        setUseMatch('form');
                      } else {
                        setUseMatch('lemma');
                        setUseScope(v as 'book' | 'corpus');
                      }
                    }}
                    options={[
                      { value: 'book', label: `${a().book_name} (${a().book_lemma_count})` },
                      { value: 'corpus', label: `All ${a().pack_code} (${a().corpus_lemma_count})` },
                      { value: 'form', label: `Exact (${a().corpus_form_count})` },
                    ]}
                  />
                </div>

                <For each={activeUseList()}>
                  {(occ) => (
                    <div class="result-item" onClick={() => props.onJumpVerse(occ.verse_id)}>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: 'flex', 'justify-content': 'space-between' }}>
                          <span class="result-ref">{occ.reference}</span>
                          <span class={wordClass()} style={{ 'font-size': isHeb() ? '1rem' : '0.84rem', 'font-weight': 500 }}>
                            {occ.surface}
                          </span>
                        </div>
                        <div class={`result-snippet select-text ${isHeb() ? 'rtl' : isGrc() ? 'grc' : ''}`}>
                          {occ.snippet}
                        </div>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            )}
          </Show>

          {/* 3. FORMS TAB */}
          <Show when={props.activeTab === 'forms' && props.analysis}>
            {(a) => (
              <div>
                <div class="pane-meta" style={{ 'margin-bottom': '8px' }}>
                  Inflected forms of <strong class={wordClass()} style={{ color: 'var(--foreground)' }}>{a().lemma || a().surface}</strong> in{' '}
                  {a().pack_code} ({a().forms.length} distinct)
                </div>
                <table class="forms-table">
                  <thead>
                    <tr>
                      <th>Form</th>
                      <th>Morphology</th>
                      <th style={{ 'text-align': 'right' }}>Freq</th>
                    </tr>
                  </thead>
                  <tbody>
                    <For each={a().forms}>
                      {(f) => (
                        <tr onClick={() => props.onRunCommand(`.=${f.surface}`, a().pack_code)} title={f.morph_human}>
                          <td class={wordClass()} style={{ 'font-size': isHeb() ? '1.15rem' : '0.95rem' }}>{f.surface}</td>
                          <td>
                            <Badge variant="soft">{f.morph_code || '—'}</Badge>
                            <div style={{ 'font-size': '0.68rem', color: 'var(--muted-foreground)', 'margin-top': '2px' }}>{f.morph_human}</div>
                          </td>
                          <td class="tabular-nums" style={{ 'text-align': 'right', 'font-family': 'var(--font-mono)', 'font-weight': 500 }}>
                            {f.count}
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
            )}
          </Show>

          {/* 4. WORD / LEXICON + SEMANTIC DOMAIN EXPLORER TAB */}
          <Show when={props.activeTab === 'word'}>
            <div class="select-text">
              <div style={{ display: 'flex', gap: '6px', 'margin-bottom': '10px' }}>
                <input
                  type="text"
                  class="mini-input"
                  value={lexQuery()}
                  onInput={(e) => void runLexSearch(e.currentTarget.value)}
                  placeholder="Search UBS / Abbott-Smith by gloss, lemma, or G25 / H430…"
                />
                <Show when={lexQuery()}>
                  <button type="button" class="btn btn-xs" onClick={() => void runLexSearch('')}>
                    Clear
                  </button>
                </Show>
              </div>

              <Show when={activeDomain()}>
                {(dom) => (
                  <div class="domain-drawer">
                    <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '6px' }}>
                      <span style={{ color: 'var(--semantic-blue)', 'font-size': '0.76rem', 'font-weight': 500 }}>
                        Domain: {dom()} ({domainHits().length} words)
                      </span>
                      <button type="button" class="btn btn-ghost btn-xs" onClick={() => setActiveDomain(null)}>
                        ✕
                      </button>
                    </div>
                    <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
                      <For each={domainHits()}>
                        {(h) => (
                          <button
                            type="button"
                            class="bridge-chip"
                            title={h.entry.summary}
                            onClick={() =>
                              props.onRunCommand(
                                `.${h.entry.headword}`,
                                h.language === 'heb' ? 'WLC' : 'N1904'
                              )
                            }
                          >
                            <span class={h.language === 'heb' ? 'text-heb' : 'text-grc'} style={{ 'font-size': '0.9rem' }}>
                              {h.entry.headword}
                            </span>
                            <span style={{ color: 'var(--muted-foreground)', 'font-size': '0.7rem' }}>
                              {h.entry.summary.split(',')[0]}
                            </span>
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                )}
              </Show>

              <Show
                when={lexSearchHits()}
                fallback={
                  <Show
                    when={props.analysis && props.analysis.lexicons.length > 0}
                    fallback={
                      <EmptyState
                        icon={<BookOpen size={20} />}
                        title="No lexicon entry active"
                        description="Hover an original-language word in N1904, LXX, or WLC, or search UBS & Abbott-Smith above."
                      />
                    }
                  >
                    <For each={props.analysis!.lexicons}>
                      {(lex) => (
                        <div class="lex-block">
                          <div class="lex-title">{lex.lexicon_title}</div>
                          <For each={lex.entries}>
                            {(entry) => (
                              <div style={{ 'margin-bottom': '10px' }}>
                                <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'margin-bottom': '5px' }}>
                                  <span class={wordClass()} style={{ 'font-size': '1.15rem', 'font-weight': 600 }}>{entry.headword}</span>
                                  <Show when={entry.strongs.length > 0}>
                                    <Badge variant="soft">{entry.strongs.join(', ')}</Badge>
                                  </Show>
                                </div>
                                <For each={entry.senses}>
                                  {(s, idx) => (
                                    <div class="sense-item">
                                      <Show when={s.domain}>
                                        <button
                                          type="button"
                                          class="sense-domain-btn"
                                          onClick={() => void exploreDomain(s.domain)}
                                        >
                                          {idx() + 1}. {s.domain} ↗
                                        </button>
                                      </Show>
                                      <Show when={s.glosses.length > 0}>
                                        <div class="sense-gloss">{s.glosses.join('; ')}</div>
                                      </Show>
                                      <div class="sense-def">{s.definition}</div>
                                    </div>
                                  )}
                                </For>
                              </div>
                            )}
                          </For>
                        </div>
                      )}
                    </For>
                  </Show>
                }
              >
                {(hits) => (
                  <For each={hits()}>
                    {(h) => (
                      <div class="lex-block">
                        <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'baseline' }}>
                          <button
                            type="button"
                            class="link-btn"
                            onClick={() =>
                              props.onRunCommand(
                                `.${h.entry.headword}`,
                                h.language === 'heb' ? 'WLC' : 'N1904'
                              )
                            }
                          >
                            <span class={h.language === 'heb' ? 'text-heb' : 'text-grc'} style={{ 'font-size': '1.05rem', 'font-weight': 600 }}>
                              {h.entry.headword}
                            </span>
                            <span style={{ 'margin-left': '8px', color: 'var(--semantic-emerald)' }}>
                              {h.entry.summary}
                            </span>
                          </button>
                          <Badge variant="soft">{h.lexicon_code}</Badge>
                        </div>
                        <For each={h.entry.senses.slice(0, 2)}>
                          {(s) => (
                            <div class="sense-item" style={{ 'margin-top': '4px' }}>
                              <Show when={s.domain}>
                                <button type="button" class="sense-domain-btn" onClick={() => void exploreDomain(s.domain)}>
                                  {s.domain} ↗
                                </button>
                              </Show>
                              <div class="sense-def">{s.definition}</div>
                            </div>
                          )}
                        </For>
                      </div>
                    )}
                  </For>
                )}
              </Show>
            </div>
          </Show>

          {/* 5. X-REFS & RELATED VERSES TAB */}
          <Show when={props.activeTab === 'xrefs'}>
            <div>
              <div class="use-toggle-row">
                <SegmentTabs
                  ariaLabel="Cross-reference source"
                  value={xrefMode()}
                  onChange={setXrefMode}
                  options={[
                    { value: 'tsk', label: `TSK Ranked (${props.verseHub?.crossRefs.length ?? 0})` },
                    { value: 'related', label: `Lexical Parallels (${props.verseHub?.related.length ?? 0})` },
                  ]}
                />
              </div>

              <Show when={xrefMode() === 'tsk'}>
                <Show
                  when={(props.verseHub?.crossRefs.length ?? 0) > 0}
                  fallback={
                    <EmptyState
                      icon={<Sparkles size={18} />}
                      title="Cross-references loading"
                      description="325,000+ ranked TSK cross-references stream in the background."
                    />
                  }
                >
                  <For each={props.verseHub!.crossRefs}>
                    {(xr) => (
                      <div class="result-item" onClick={() => props.onJumpVerse(xr.to_start)}>
                        <div style={{ flex: 1 }}>
                          <div style={{ display: 'flex', 'justify-content': 'space-between' }}>
                            <span class="result-ref">{xr.reference}</span>
                            <Badge variant="soft">rank {xr.votes}</Badge>
                          </div>
                          <div class="result-snippet select-text">{xr.preview}</div>
                        </div>
                      </div>
                    )}
                  </For>
                </Show>
              </Show>

              <Show when={xrefMode() === 'related'}>
                <div class="pane-meta" style={{ 'margin-bottom': '6px' }}>
                  TF-IDF rare-lemma overlap with {curRefLabel()}
                </div>
                <For each={props.verseHub?.related ?? []}>
                  {(rv) => (
                    <div class="result-item" onClick={() => props.onJumpVerse(rv.verse_id)}>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: 'flex', 'justify-content': 'space-between' }}>
                          <span class="result-ref">{rv.reference}</span>
                          <Badge variant="soft">{rv.score}</Badge>
                        </div>
                        <div style={{ 'font-size': '0.73rem', color: 'var(--semantic-emerald)', 'margin-top': '2px' }}>
                          {rv.shared_words.join(' · ')}
                        </div>
                        <div class="result-snippet select-text">{rv.snippet}</div>
                      </div>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Show>

          {/* 6. ANCIENT CHURCH FATHERS & FREE USE BIBLE API COMMENTARIES TAB */}
          <Show when={props.activeTab === 'fathers'}>
            <div class="select-text">
              <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', gap: '6px', 'margin-bottom': '8px', 'flex-wrap': 'wrap' }}>
                <SegmentTabs
                  ariaLabel="Commentary source"
                  value={commentarySource()}
                  onChange={(v) => setCommentarySource(v as 'fathers' | 'freeapi')}
                  options={[
                    { value: 'fathers', label: `Church Fathers (${props.verseHub?.commentaries.length ?? 0})` },
                    { value: 'freeapi', label: `Free Commentaries (${props.pinnedCommentaryIds?.length ?? 0})` },
                  ]}
                />
                <Show
                  when={commentarySource() === 'fathers'}
                  fallback={
                    <Show when={props.onOpenLibrary}>
                      <button type="button" class="btn btn-xs" onClick={() => props.onOpenLibrary?.()}>
                        Pick from 26 Commentaries…
                      </button>
                    </Show>
                  }
                >
                  <select
                    class="browse-select"
                    value={fatherFilter()}
                    onChange={(e) => setFatherFilter(e.currentTarget.value)}
                    aria-label="Filter by Church Father"
                  >
                    <option value="ALL">All ({uniqueFathers().length})</option>
                    <For each={uniqueFathers()}>
                      {(name) => <option value={name}>{name}</option>}
                    </For>
                  </select>
                </Show>
              </div>

              <Show when={commentarySource() === 'fathers'}>
                <Show
                  when={filteredCommentaries().length > 0}
                  fallback={
                    <EmptyState
                      icon={<ScrollText size={20} />}
                      title="No patristic commentary on this verse"
                      description="Navigate to another verse or switch to Free Commentaries (Keil & Delitzsch, Tyndale, Calvin, Catena Aurea)."
                    />
                  }
                >
                  <For each={filteredCommentaries()}>
                    {(c) => (
                      <article class="father-card">
                        <div class="father-head">
                          <span>{c.author}</span>
                          <Badge variant="soft">{c.era}</Badge>
                        </div>
                        <Show when={c.work}>
                          <div class="father-work">{c.work}</div>
                        </Show>
                        <p class="father-text">{c.text}</p>
                      </article>
                    )}
                  </For>
                </Show>
              </Show>

              <Show when={commentarySource() === 'freeapi'}>
                <Show
                  when={!freeComLoading()}
                  fallback={<div class="pane-meta">Fetching &amp; caching commentaries for {curRefLabel()}…</div>}
                >
                  <Show
                    when={freeCommentaries().length > 0}
                    fallback={
                      <EmptyState
                        icon={<BookOpen size={20} />}
                        title={`No enabled commentary notes on ${curRefLabel()}`}
                        description="Some commentaries cover OT only (Keil & Delitzsch) or NT only (Lightfoot, Tischendorf). Enable more of the 26 free commentaries in the Free Bible Library."
                      />
                    }
                  >
                    <For each={freeCommentaries()}>
                      {(c) => (
                        <article class="father-card">
                          <div class="father-head">
                            <span>{c.commentaryName}</span>
                            <Badge variant="soft">{c.fromCache ? 'Offline Cached' : 'Cached Now'}</Badge>
                          </div>
                          <p class="father-text" style={{ 'white-space': 'pre-line' }}>{c.text}</p>
                        </article>
                      )}
                    </For>
                  </Show>
                </Show>
              </Show>
            </div>
          </Show>

          {/* 1A. CORPUS-DRIVEN SFL & MONOSEMIC LEXICAL PROFILE (BARR / PORTER / WISHART) */}
          <Show when={props.activeTab === 'profile'}>
            <div class="select-text sfl-wrap">
              <Show
                when={sflProfile()}
                fallback={
                  <EmptyState
                    icon={<Sparkles size={20} />}
                    title={sflLoading() ? 'Computing corpus profile…' : 'Hover any Greek or Hebrew word'}
                    description="Generates an empirical, synchronic SFL & monosemic lexical profile (PMI collocations, Porter verbal aspect / Hebrew binyan systems, register density, contextual gloss modulation, and frequency-ordered lexical fields)."
                    action={
                      props.onOpenThematics ? (
                        <button
                          type="button"
                          class="btn btn-primary"
                          onClick={() => props.onOpenThematics?.()}
                        >
                          <Network size={13} /> Open Thematic Formations Graph
                        </button>
                      ) : undefined
                    }
                  />
                }
              >
                {(p) => {
                  const maxRegDensity = () =>
                    Math.max(0.1, ...p().registers.map((r) => r.per_10k));
                  const maxFieldFreq = () =>
                    Math.max(1, ...p().lexical_field.map((m) => m.corpus_count));
                  const isHebP = () =>
                    p().language === 'heb' || p().language === 'hbo' || p().language === 'arc';
                  return (
                    <>
                      <div class="sfl-hero">
                        <div class="sfl-hero-top">
                          <span
                            class={isHebP() ? 'text-heb' : 'text-grc'}
                            style={{ 'font-size': isHebP() ? '1.55rem' : '1.25rem', 'font-weight': 600 }}
                          >
                            {p().lemma}
                          </span>
                          <div style={{ display: 'flex', gap: '5px', 'flex-wrap': 'wrap', 'align-items': 'center' }}>
                            <Badge variant="accent">{p().markedness_tier}</Badge>
                            <Show when={p().strong}>
                              <Badge variant="outline" mono>{p().strong}</Badge>
                            </Show>
                            <Show when={props.onOpenThematics}>
                              <button
                                type="button"
                                class="btn btn-xs"
                                onClick={() => props.onOpenThematics?.()}
                                title="Visualize Thematic Formations across this passage or book"
                              >
                                <Network size={11} /> Thematic Graph
                              </button>
                              <button
                                type="button"
                                class="btn btn-xs"
                                onClick={() =>
                                  props.onOpenThematics?.({
                                    view: 'neighborhood',
                                    seedLemma: p().lemma,
                                  })
                                }
                                title="Open POS-colored Semantic Neighborhood hierarchy centered on this lemma"
                              >
                                <Layers size={11} /> Neighborhood →
                              </button>
                            </Show>
                          </div>
                        </div>
                        <div class="sfl-method-note">
                          <strong>Corpus-Driven SFL &amp; Monosemy</strong> (Barr · Porter · Ruhl · Wishart) —
                          Synchronic usage across <strong>{p().pack_code}</strong>: <strong>{p().corpus_count}×</strong>{' '}
                          ({p().per_10k} / 10k tokens · rank #{p().freq_rank} of {p().unique_lemmas}).
                          Meaning emerges from semantic potential modulated by co-text, grammar systems, and register—not root etymology.
                        </div>
                      </div>

                      {/* 0. OUT-OF-THE-BOX DISTRIBUTIONAL SIMILARITY & LEXICAL-FIELD DAG (WISHART / GLAUx / CORPUS) */}
                      {(() => {
                        const gEntry = () => {
                          if (isHebP()) return null;
                          const gd = glauxDist();
                          if (!gd) return null;
                          return gd.entries[p().norm_lemma] ?? null;
                        };
                        const procType = () => {
                          const pt = gEntry()?.pt;
                          return pt != null ? glauxDist()?.processTypes?.[String(pt)] ?? null : null;
                        };
                        return (
                          <div class="section-card sfl-card dist-card">
                            <div class="lex-title">
                              <span>Distributional Similarity &amp; Lexical-Field DAG</span>
                              <span class="pane-meta">
                                {gEntry() ? 'GLAUx 3.71M + Live Corpus' : `Live ${p().pack_code} PPMI`}
                              </span>
                            </div>

                            {/* GLAUx 3.71M Hellenistic Greek Distributional Model */}
                            <Show when={gEntry()}>
                              {(ge) => (
                                <div class="dist-glaux-box">
                                  <div class="dist-gauge-row">
                                    <span class="dist-gauge-label">
                                      Wishart Abstraction Index (GLAUx 3.71M)
                                    </span>
                                    <strong class="tabular-nums">{ge().w.toFixed(2)} / 10</strong>
                                  </div>
                                  <div class="tf-abs-track" title="1.0 = most abstract/general · 10.0 = most concrete/specific">
                                    <div
                                      class="tf-abs-fill"
                                      style={{ width: `${Math.min(100, Math.max(8, ge().w * 10))}%` }}
                                    />
                                  </div>
                                  <div class="dist-meta-line tabular-nums">
                                    <span>1.0 Abstract</span>
                                    <span>
                                      H_slot {ge().h.toFixed(2)} bits · {ge().f.toLocaleString()}× Koine
                                    </span>
                                    <span>10.0 Specific</span>
                                  </div>

                                  <Show when={procType()}>
                                    {(pt) => (
                                      <div class="tf-proc-badge" style={{ 'margin-top': '6px' }}>
                                        Empirical Greek Process: <strong class="text-grc">{pt().head}</strong> · {pt().sfl}
                                      </div>
                                    )}
                                  </Show>

                                  <Show when={(ge().up?.length ?? 0) > 0 || (ge().dn?.length ?? 0) > 0}>
                                    <div class="dist-dag-grid">
                                      <Show when={(ge().up?.length ?? 0) > 0}>
                                        <div class="dist-dag-col">
                                          <span class="dist-subhead">↑ Superordinates (Hypernyms)</span>
                                          <div class="tf-chip-wrap">
                                            <For each={ge().up!.slice(0, 4)}>
                                              {([lem, sc]) => (
                                                <button
                                                  type="button"
                                                  class="tf-mini-chip clickable"
                                                  title={`Asymmetric ClarkeDE inclusion ${sc.toFixed(2)} — click to search`}
                                                  onClick={() => props.onRunCommand(`.${lem}`, p().pack_code)}
                                                >
                                                  <span class="text-grc">{lem}</span>
                                                  <span class="pane-meta">{sc.toFixed(2)}</span>
                                                </button>
                                              )}
                                            </For>
                                          </div>
                                        </div>
                                      </Show>
                                      <Show when={(ge().dn?.length ?? 0) > 0}>
                                        <div class="dist-dag-col">
                                          <span class="dist-subhead">↓ Subordinates (Hyponyms)</span>
                                          <div class="tf-chip-wrap">
                                            <For each={ge().dn!.slice(0, 5)}>
                                              {([lem, sc]) => (
                                                <button
                                                  type="button"
                                                  class="tf-mini-chip clickable"
                                                  title={`Hyponym inclusion ${sc.toFixed(2)} — click to search`}
                                                  onClick={() => props.onRunCommand(`.${lem}`, p().pack_code)}
                                                >
                                                  <span class="text-grc">{lem}</span>
                                                  <span class="pane-meta">{sc.toFixed(2)}</span>
                                                </button>
                                              )}
                                            </For>
                                          </div>
                                        </div>
                                      </Show>
                                    </div>
                                  </Show>

                                  <Show when={(ge().nb?.length ?? 0) > 0}>
                                    <div style={{ 'margin-top': '7px' }}>
                                      <div class="dist-subhead">GLAUx Syntactic-Slot Substitutes (Cosine)</div>
                                      <div class="tf-chip-wrap">
                                        <For each={ge().nb!.slice(0, 8)}>
                                          {([lem, cos]) => (
                                            <button
                                              type="button"
                                              class="tf-mini-chip clickable"
                                              onClick={() => props.onRunCommand(`.${lem}`, p().pack_code)}
                                            >
                                              <span class="text-grc" style={{ 'font-weight': 600 }}>{lem}</span>
                                              <span class="pane-meta tabular-nums">{cos.toFixed(2)}</span>
                                            </button>
                                          )}
                                        </For>
                                      </div>
                                    </div>
                                  </Show>
                                </div>
                              )}
                            </Show>

                            {/* Live Out-of-the-Box Rust Corpus Distributional Model (Works for Hebrew WLC + Greek NT/LXX!) */}
                            <Show
                              when={!distLoading() && distNeighbors()}
                              fallback={
                                <Show when={distLoading()}>
                                  <div class="pane-meta" style={{ 'margin-top': '6px' }}>
                                    Computing live {p().pack_code} distributional substitutes…
                                  </div>
                                </Show>
                              }
                            >
                              {(dn) => (
                                <div class="dist-live-box">
                                  <Show when={!gEntry()}>
                                    <div class="dist-gauge-row">
                                      <span class="dist-gauge-label">
                                        Wishart Abstraction Index ({dn().version_code})
                                      </span>
                                      <strong class="tabular-nums">{dn().abstraction_index.toFixed(2)} / 10</strong>
                                    </div>
                                    <div class="tf-abs-track">
                                      <div
                                        class="tf-abs-fill"
                                        style={{ width: `${Math.min(100, Math.max(8, dn().abstraction_index * 10))}%` }}
                                      />
                                    </div>
                                    <div class="dist-meta-line tabular-nums">
                                      <span>1.0 Abstract</span>
                                      <span>
                                        H_ctx {dn().context_entropy.toFixed(2)} bits · {dn().unique_contexts} unique slots
                                      </span>
                                      <span>10.0 Specific</span>
                                    </div>
                                  </Show>

                                  <Show when={dn().neighbors.length > 0}>
                                    <div class="dist-subhead" style={{ 'margin-top': '7px' }}>
                                      Biblical Corpus Paradigmatic Substitutes ({dn().version_code} · Shifted-PPMI Cosine)
                                    </div>
                                    <div class="dist-nb-list">
                                      <For each={dn().neighbors.slice(0, 7)}>
                                        {(nb) => (
                                          <button
                                            type="button"
                                            class="dist-nb-row"
                                            onClick={() => props.onRunCommand(`.${nb.norm_lemma}`, dn().version_code)}
                                            title={`Click to search ${nb.lemma} in ${dn().version_code}`}
                                          >
                                            <div class="dist-nb-head">
                                              <span
                                                class={isHebP() ? 'text-heb' : 'text-grc'}
                                                style={{ 'font-weight': 600, 'font-size': isHebP() ? '1.05rem' : '0.88rem' }}
                                              >
                                                {nb.lemma}
                                              </span>
                                              <Show when={nb.gloss}>
                                                <span class="dist-nb-gloss">{nb.gloss}</span>
                                              </Show>
                                              <span class="dist-nb-score tabular-nums">
                                                cos {nb.cosine.toFixed(2)} · {nb.freq}×
                                              </span>
                                            </div>
                                            <Show when={nb.shared_contexts.length > 0}>
                                              <div class="dist-nb-slots">
                                                shared slots: {nb.shared_contexts.join(' · ')}
                                              </div>
                                            </Show>
                                          </button>
                                        )}
                                      </For>
                                    </div>
                                  </Show>

                                  <Show when={!gEntry() && (dn().hypernyms.length > 0 || dn().hyponyms.length > 0)}>
                                    <div class="dist-dag-grid" style={{ 'margin-top': '7px' }}>
                                      <Show when={dn().hypernyms.length > 0}>
                                        <div class="dist-dag-col">
                                          <span class="dist-subhead">↑ Broader Superordinates</span>
                                          <div class="tf-chip-wrap">
                                            <For each={dn().hypernyms.slice(0, 4)}>
                                              {(h) => (
                                                <button
                                                  type="button"
                                                  class="tf-mini-chip clickable"
                                                  onClick={() => props.onRunCommand(`.${h.norm_lemma}`, dn().version_code)}
                                                >
                                                  <span class={isHebP() ? 'text-heb' : 'text-grc'}>{h.lemma}</span>
                                                  <Show when={h.gloss}>
                                                    <span class="tf-chip-gloss">{h.gloss}</span>
                                                  </Show>
                                                </button>
                                              )}
                                            </For>
                                          </div>
                                        </div>
                                      </Show>
                                      <Show when={dn().hyponyms.length > 0}>
                                        <div class="dist-dag-col">
                                          <span class="dist-subhead">↓ Narrower Subordinates</span>
                                          <div class="tf-chip-wrap">
                                            <For each={dn().hyponyms.slice(0, 4)}>
                                              {(h) => (
                                                <button
                                                  type="button"
                                                  class="tf-mini-chip clickable"
                                                  onClick={() => props.onRunCommand(`.${h.norm_lemma}`, dn().version_code)}
                                                >
                                                  <span class={isHebP() ? 'text-heb' : 'text-grc'}>{h.lemma}</span>
                                                  <Show when={h.gloss}>
                                                    <span class="tf-chip-gloss">{h.gloss}</span>
                                                  </Show>
                                                </button>
                                              )}
                                            </For>
                                          </div>
                                        </div>
                                      </Show>
                                    </div>
                                  </Show>
                                </div>
                              )}
                            </Show>
                          </div>
                        );
                      })()}

                      {/* 1. PMI COLLOCATION NETWORK */}
                      <Show when={p().collocates.length > 0}>
                        <div class="section-card sfl-card">
                          <div class="lex-title">
                            <span>Co-Text Collocations (±4 tokens · Salience PMI)</span>
                            <span class="pane-meta">Click to run proximity search</span>
                          </div>
                          <div class="sfl-colloc-grid">
                            <For each={p().collocates}>
                              {(c) => (
                                <button
                                  type="button"
                                  class="sfl-colloc-chip"
                                  title={`Search ${p().lemma} within 4 words of ${c.lemma} (PMI ${c.pmi}, co-occurs ${c.co_count}×)`}
                                  onClick={() =>
                                    props.onRunCommand(`.${p().norm_lemma} ${c.norm_lemma};4`, p().pack_code)
                                  }
                                >
                                  <span class={isHebP() ? 'text-heb' : 'text-grc'} style={{ 'font-weight': 600 }}>
                                    {c.lemma}
                                  </span>
                                  <Show when={c.gloss}>
                                    <span class="sfl-colloc-gloss">{c.gloss}</span>
                                  </Show>
                                  <span class="sfl-colloc-meta tabular-nums">
                                    {c.co_count}× · PMI {c.pmi > 0 ? `+${c.pmi}` : c.pmi}
                                    {c.position_bias === 'before' ? ' ←' : c.position_bias === 'after' ? ' →' : ''}
                                  </span>
                                </button>
                              )}
                            </For>
                          </div>
                        </div>
                      </Show>

                      {/* 2. GRAMMATICAL SYSTEMS (PORTER ASPECT / VOICE / MOOD / CASE / BINYAN / SYNTAX) */}
                      <Show when={p().grammar_systems.length > 0}>
                        <div class="section-card sfl-card">
                          <div class="lex-title">
                            <span>Lexicogrammatical System Choices</span>
                            <span class="pane-meta">SFL paradigm profile</span>
                          </div>
                          <div class="sfl-systems-stack">
                            <For each={p().grammar_systems}>
                              {(sys) => (
                                <div class="sfl-sys-block">
                                  <div class="sfl-sys-name">{sys.system_name}</div>
                                  <For each={sys.choices}>
                                    {(ch) => (
                                      <div class="sfl-bar-row">
                                        <span class="sfl-bar-label">{ch.label}</span>
                                        <div class="bar-track">
                                          <div
                                            class="bar-fill"
                                            style={{ width: `${Math.max(3, Math.round(ch.pct))}%` }}
                                          />
                                        </div>
                                        <span class="sfl-bar-num tabular-nums">
                                          {ch.count} ({ch.pct}%)
                                        </span>
                                      </div>
                                    )}
                                  </For>
                                </div>
                              )}
                            </For>
                          </div>
                        </div>
                      </Show>

                      {/* 3. CONTEXTUAL GLOSS MODULATION SPECTRUM */}
                      <Show when={p().gloss_modulations.length > 0}>
                        <div class="section-card sfl-card">
                          <div class="lex-title">
                            <span>Contextual Gloss Modulation</span>
                            <span class="pane-meta">Pragmatic range across contexts</span>
                          </div>
                          <div class="sfl-gloss-wrap">
                            <For each={p().gloss_modulations}>
                              {(gm) => (
                                <span class="sfl-gloss-pill tabular-nums">
                                  <strong>{gm.gloss}</strong>
                                  <span>{gm.count}× ({gm.pct}%)</span>
                                </span>
                              )}
                            </For>
                          </div>
                        </div>
                      </Show>

                      {/* 4. REGISTER / SUB-CORPUS DENSITY (PORTER & WISHART) */}
                      <Show when={p().registers.length > 0}>
                        <div class="section-card sfl-card">
                          <div class="lex-title">
                            <span>Register &amp; Sub-Corpus Density</span>
                            <span class="pane-meta">Normalized per 10k tokens</span>
                          </div>
                          <For each={p().registers}>
                            {(r) => {
                              const pct = Math.max(
                                r.count > 0 ? 4 : 0,
                                Math.round((r.per_10k / maxRegDensity()) * 100)
                              );
                              return (
                                <div class="sfl-bar-row">
                                  <span class="sfl-bar-label">{r.register}</span>
                                  <div class="bar-track">
                                    <div class="bar-fill" style={{ width: `${pct}%` }} />
                                  </div>
                                  <span class="sfl-bar-num tabular-nums">
                                    {r.count}× ({r.per_10k}/10k)
                                  </span>
                                </div>
                              );
                            }}
                          </For>
                        </div>
                      </Show>

                      {/* 5. FREQUENCY-ORDERED INTRALINGUISTIC LEXICAL FIELD (RUHL / GIVÓN / WISHART) */}
                      <Show when={p().lexical_field.length > 1}>
                        <div class="section-card sfl-card">
                          <div class="lex-title">
                            <span>Lexical Field Hierarchy (Markedness-Ordered)</span>
                            <span class="pane-meta">{p().semantic_domain}</span>
                          </div>
                          <div class="pane-meta" style={{ 'margin-bottom': '6px' }}>
                            Ordered by corpus frequency (unmarked superordinate terms at top → marked hyponyms below). Click any sibling to search.
                          </div>
                          <For each={p().lexical_field}>
                            {(m) => {
                              const pct = Math.max(
                                4,
                                Math.round((m.corpus_count / maxFieldFreq()) * 100)
                              );
                              return (
                                <button
                                  type="button"
                                  class={`sfl-field-row ${m.is_current ? 'is-current' : ''}`}
                                  onClick={() => props.onRunCommand(`.${m.norm_lemma}`, p().pack_code)}
                                >
                                  <div class="sfl-field-head">
                                    <span class={isHebP() ? 'text-heb' : 'text-grc'} style={{ 'font-weight': 600 }}>
                                      {m.lemma}
                                    </span>
                                    <span class="sfl-field-gloss">{m.gloss}</span>
                                    <Badge variant={m.is_current ? 'accent' : 'soft'}>
                                      {m.corpus_count}× · {m.markedness}
                                    </Badge>
                                  </div>
                                  <div class="bar-track" style={{ height: '4px' }}>
                                    <div class="bar-fill" style={{ width: `${pct}%` }} />
                                  </div>
                                </button>
                              );
                            }}
                          </For>
                        </div>
                      </Show>
                    </>
                  );
                }}
              </Show>
            </div>
          </Show>

          {/* 1B. OPENTEXT / MACULA SYNTAX & DISCOURSE TAB */}
          <Show when={props.activeTab === 'syntax'}>
            <div>
              <div style={{ display: 'flex', 'justify-content': 'flex-end', gap: '6px', 'margin-bottom': '6px', 'flex-wrap': 'wrap' }}>
                <Show when={props.onOpenThematics}>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => props.onOpenThematics?.()}
                    title="Open Bible-wide Lemke/SFL Thematic Formation Graph with bilingual glosses"
                  >
                    <Network size={11} /> Thematic Graph
                  </button>
                </Show>
                <Show when={isTauriDesktop()}>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => void engineClient.openDetachedWindow('syntax', props.activeVerseId)}
                    title="Pop out Syntax & Discourse into a synced native window"
                  >
                    Pop Out Window <ArrowUpRight size={11} />
                  </button>
                </Show>
              </div>
              <SyntaxViewer
                syntax={props.verseSyntax}
                reference={curRefLabel()}
                onSearchLemma={(cmd, ver) => props.onRunCommand(cmd, ver)}
                onOpenPhrasing={props.onOpenPhrasing}
              />
            </div>
          </Show>

          {/* 7. MSS / TEXTUAL CRITICISM & IIIF MANUSCRIPTS TAB */}
          <Show when={props.activeTab === 'mss'}>
            <div class="select-text">
              {/* LIVE EMBEDDED IIIF DEEP-ZOOM MANUSCRIPT EXPLORER */}
              <div class="section-card" style={{ 'margin-bottom': '10px', padding: '10px' }}>
                <div class="lex-title" style={{ 'margin-bottom': '6px' }}>
                  <span>Embedded IIIF Deep-Zoom Folios</span>
                  <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
                    <Badge variant="soft">Live Pan &amp; Zoom</Badge>
                    <Show when={isTauriDesktop()}>
                      <button
                        type="button"
                        class="btn btn-xs"
                        onClick={() => void engineClient.openDetachedWindow('manuscripts', props.activeVerseId)}
                        title="Pop out Manuscript Viewer into a synced native window"
                      >
                        Pop Out <ArrowUpRight size={11} />
                      </button>
                    </Show>
                  </div>
                </div>
                <ManuscriptViewer
                  activeVerseId={props.activeVerseId}
                  parallelVerses={props.parallelVerses}
                  compact
                  onExpand={props.onOpenManuscripts}
                />
              </div>

              {/* CNTR PER-WITNESS ANCIENT MANUSCRIPT COLLATION APPARATUS */}
              <Show when={(props.verseCollation?.length ?? 0) > 0}>
                <div class="section-card" style={{ 'margin-bottom': '10px', padding: '10px' }}>
                  <div class="lex-title" style={{ 'margin-bottom': '6px', 'flex-wrap': 'wrap', gap: '6px' }}>
                    <span>Early Witness Collation (CNTR · {props.verseCollation!.length})</span>
                    <SegmentTabs
                      ariaLabel="Witness filter"
                      value={collationFilter()}
                      onChange={setCollationFilter}
                      options={[
                        { value: 'all', label: `All (${props.verseCollation!.length})` },
                        {
                          value: 'divergent',
                          label: `Divergent (${props.verseCollation!.filter((w) => w.differs).length})`,
                        },
                      ]}
                    />
                  </div>
                  <div class="pane-meta" style={{ 'margin-bottom': '8px' }}>
                    2nd–5th c. transcriptions diffed against N1904 (amber highlights mark textual divergence; nomina sacra overlined).
                  </div>
                  <div class="collation-list">
                    <For each={filteredCollation()}>
                      {(w) => (
                        <div class={`collation-row ${w.differs ? 'collation-row-diff' : ''}`}>
                          <div class="collation-meta">
                            <Badge variant={w.differs ? 'accent' : 'outline'}>{w.siglum}</Badge>
                            <span class="collation-name">{w.name}</span>
                            <span class="pane-meta">{w.date}</span>
                            <Show when={w.page}>
                              <span class="collation-page">fol. {w.page}</span>
                            </Show>
                          </div>
                          <div class="collation-text text-grc">
                            <For each={w.diff_spans}>
                              {(sp) => (
                                <span class={sp.changed ? 'diff-changed' : ''}>{sp.text} </span>
                              )}
                            </For>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </div>
              </Show>

              <Show when={props.verseHub?.variants}>
                {(vr) => (
                  <>
                    <div class="lex-title">
                      <span>Critical Editions — {vr().reference}</span>
                      <Show when={vr().has_difference}>
                        <Badge variant="accent">Variant Detected</Badge>
                      </Show>
                    </div>
                    <For each={vr().editions}>
                      {(ed) => (
                        <div class="parallel-card">
                          <div class="parallel-card-head">
                            <Badge variant="outline">{ed.code}</Badge>
                            <span class="pane-meta">{ed.title}</span>
                          </div>
                          <div class={ed.code === 'WLC' ? 'text-heb' : 'text-grc'} style={{ 'font-size': ed.code === 'WLC' ? '1.35rem' : '1.05rem' }}>
                            <For each={ed.diff_spans}>
                              {(sp) => (
                                <span class={sp.changed ? 'diff-changed' : ''}>{sp.text} </span>
                              )}
                            </For>
                          </div>
                        </div>
                      )}
                    </For>

                    <div class="lex-title" style={{ 'margin-top': '12px' }}>
                      Primary Manuscript Witnesses &amp; IIIF Viewers
                    </div>
                    <For each={vr().witnesses}>
                      {(w) => (
                        <div class="mss-card">
                          <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', gap: '6px' }}>
                            <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                              <Badge variant="outline">{w.siglum}</Badge>
                              <span style={{ 'font-weight': 500 }}>{w.name}</span>
                            </div>
                            <span class="pane-meta">{w.date}</span>
                          </div>
                          <div style={{ 'font-size': '0.74rem', color: 'var(--muted-foreground)', 'margin-top': '5px' }}>
                            {w.notes}
                          </div>
                          <div style={{ display: 'flex', gap: '6px', 'margin-top': '7px', 'flex-wrap': 'wrap', 'align-items': 'center' }}>
                            <a class="btn btn-xs" href={w.viewer_url} target="_blank" rel="noopener noreferrer">
                              Open Folio <ExternalLink size={11} />
                            </a>
                            <Show when={w.iiif_manifest}>
                              {(mf) => (
                                <a class="btn btn-xs" href={mf()} target="_blank" rel="noopener noreferrer">
                                  IIIF Manifest
                                </a>
                              )}
                            </Show>
                            <span class="pane-meta">{w.repository}</span>
                          </div>
                        </div>
                      )}
                    </For>
                  </>
                )}
              </Show>
            </div>
          </Show>

          {/* 8. VERSIONS TAB */}
          <Show when={props.activeTab === 'versions'}>
            <div class="select-text">
              <Show when={props.onOpenLibrary}>
                <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', gap: '8px', 'margin-bottom': '8px' }}>
                  <span class="pane-meta">Local .spack + Free Use Bible API (cached offline)</span>
                  <button type="button" class="btn btn-xs" onClick={() => props.onOpenLibrary?.()}>
                    + 1,518 Free Translations…
                  </button>
                </div>
              </Show>
              <For each={props.parallelVerses}>
                {(vv) => (
                  <div class="parallel-card">
                    <div class="parallel-card-head">
                      <Badge variant="outline">{vv.pack_code}</Badge>
                      <span class="pane-meta">{vv.reference}</span>
                    </div>
                    <div
                      class={vv.language === 'heb' ? 'text-heb' : vv.language === 'grc' ? 'text-grc' : 'text-eng'}
                      style={{ 'font-size': vv.language === 'heb' ? '1.3rem' : vv.language === 'grc' ? '1.02rem' : '0.94rem' }}
                    >
                      <Show when={!vv.has_morphology ? vv.diff_spans : null} fallback={vv.plain_text}>
                        {(spans) => (
                          <For each={spans()}>
                            {(sp) => <span class={sp.changed ? 'diff-changed' : ''}>{sp.text} </span>}
                          </For>
                        )}
                      </Show>
                    </div>
                  </div>
                )}
              </For>
              <For each={props.freeParallelVerses ?? []}>
                {(fv) => (
                  <div class="parallel-card">
                    <div class="parallel-card-head">
                      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                        <Badge variant="accent">{fv.pack_code}</Badge>
                        <span class="pane-meta">{fv.reference}</span>
                      </div>
                      <Badge variant="soft">{fv.fromCache ? 'Cached Offline' : 'Free API'}</Badge>
                    </div>
                    <div class="text-eng" style={{ direction: fv.is_rtl ? 'rtl' : 'ltr', 'font-size': '0.94rem' }}>
                      {fv.plain_text}
                    </div>
                    <Show when={fv.footnotes.length > 0}>
                      <div class="fbl-footnotes">
                        <For each={fv.footnotes.slice(0, 4)}>
                          {(fn) => <div class="pane-meta">• {fn.text}</div>}
                        </For>
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>

          {/* 9. STATS TAB */}
          <Show when={props.activeTab === 'stats'}>
            <div>
              <div class="use-toggle-row">
                <SegmentTabs
                  ariaLabel="Stats source"
                  value={statsSource()}
                  onChange={setStatsSource}
                  options={[
                    { value: 'word', label: `Hovered Word (${props.analysis?.corpus_lemma_count ?? 0})` },
                    { value: 'search', label: `Search Hits (${props.searchResult?.total_verses ?? 0})` },
                  ]}
                />
              </div>
              <div class="pane-meta" style={{ 'margin-bottom': '8px' }}>
                Click any book bar to set a Search Limit to that book.
              </div>
              <div class="section-card">
                <For each={activeDistribution()}>
                  {([bookId, cnt]) => {
                    const meta = bookMap().get(bookId);
                    const pct = Math.max(3, Math.round((cnt / maxDistCount()) * 100));
                    return (
                      <div
                        class="bar-row clickable"
                        onClick={() => meta && props.onRunCommand(`l ${meta.usfm.toLowerCase()}`)}
                        title={`Click to limit search to ${meta?.name ?? bookId}`}
                      >
                        <span style={{ 'font-family': 'var(--font-mono)', 'font-weight': 500 }}>
                          {meta?.usfm ?? bookId}
                        </span>
                        <div class="bar-track">
                          <div class="bar-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <span class="tabular-nums" style={{ 'text-align': 'right', 'font-family': 'var(--font-mono)' }}>{cnt}</span>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          </Show>

          {/* 10. PERSISTENT VERSE NOTES & MARKDOWN VAULT TAB */}
          <Show when={props.activeTab === 'notes'}>
            <div style={{ display: 'flex', 'flex-direction': 'column', height: '100%', gap: '8px' }}>
              <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', gap: '6px', 'flex-wrap': 'wrap' }}>
                <span style={{ 'font-weight': 500 }}>Notes — {curRefLabel()}</span>
                <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
                  <Show when={noteSavedMsg()}>
                    <span style={{ 'font-size': '0.72rem', color: 'var(--semantic-emerald)' }}>{noteSavedMsg()}</span>
                  </Show>
                  <Show when={!isTauriDesktop()}>
                    <button type="button" class="btn btn-xs" onClick={exportAllWebNotes} title="Download all saved study notes as Markdown">
                      <Download size={12} /> Export .md
                    </button>
                  </Show>
                  <button type="button" class="btn btn-xs" onClick={props.onOpenReport}>
                    <FileText size={12} /> Dossier
                  </button>
                </div>
              </div>

              <Show when={isTauriDesktop()}>
                <div class="vault-bar">
                  <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'justify-content': 'space-between' }}>
                    <span class="pane-meta" style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px' }}>
                      <FolderOpen size={12} /> Markdown Vault
                    </span>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => setEditingVaultDir((v) => !v)}
                    >
                      {editingVaultDir() ? 'Cancel' : 'Change Folder'}
                    </button>
                  </div>
                  <Show
                    when={editingVaultDir()}
                    fallback={
                      <div class="vault-path" title={vaultDir()}>
                        {vaultDir() || '~/Documents/ScriptureWorks Notes'}
                        <Show when={vaultFileName()}>
                          <span> · {vaultFileName()}</span>
                        </Show>
                      </div>
                    }
                  >
                    <div style={{ display: 'flex', gap: '6px', 'margin-top': '4px' }}>
                      <input
                        type="text"
                        class="cmd-input"
                        style={{ flex: 1, 'font-size': '0.75rem', padding: '4px 8px' }}
                        value={vaultDirDraft()}
                        onInput={(e) => setVaultDirDraft(e.currentTarget.value)}
                        placeholder="/Users/.../ObsidianVault/ScriptureWorks"
                      />
                      <button type="button" class="btn btn-xs btn-primary" onClick={() => void applyVaultDir()}>
                        Save
                      </button>
                    </div>
                  </Show>
                </div>
              </Show>

              <textarea
                class="notes-editor"
                value={noteText()}
                onInput={(e) => saveNote(e.currentTarget.value)}
                placeholder={
                  isTauriDesktop()
                    ? `Write Markdown exegesis notes for ${curRefLabel()}… (synced to your local Markdown Vault)`
                    : `Write sermon & exegesis notes for ${curRefLabel()}… (saved automatically locally)`
                }
              />

              <Show when={isTauriDesktop() && vaultNotes().length > 0}>
                <div class="section-card" style={{ padding: '8px 10px' }}>
                  <div class="lex-title" style={{ 'margin-bottom': '6px' }}>
                    <span>Vault Notes ({vaultNotes().length})</span>
                  </div>
                  <div class="vault-list">
                    <For each={vaultNotes().slice(0, 12)}>
                      {(item) => (
                        <button
                          type="button"
                          class="vault-note-row"
                          onClick={() => props.onJumpVerse(item.verseId)}
                        >
                          <span class="result-ref">{item.reference}</span>
                          <span class="vault-note-preview">{item.preview}</span>
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>
            </div>
          </Show>
        </Show>
      </div>
    </section>
  );
}
