import { For, Show, createEffect, createSignal } from 'solid-js';
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  ScrollText,
  Sparkles,
} from 'lucide-solid';
import { ManuscriptViewer } from './ManuscriptViewer';
import { SyntaxViewer } from './SyntaxViewer';
import { AttentionDot, Badge, EmptyState, SegmentTabs, StatTile } from './ui';
import { engineClient, isTauriDesktop } from '../worker/client';
import {
  unpackVerseId,
  type AnalysisTab,
  type BookMeta,
  type CollationWitnessView,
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
}

const PRIMARY_TABS: { id: AnalysisTab; label: string }[] = [
  { id: 'analysis', label: 'Analysis' },
  { id: 'syntax', label: 'Syntax' },
  { id: 'use', label: 'Use' },
  { id: 'xrefs', label: 'X-Refs' },
  { id: 'fathers', label: 'Fathers' },
  { id: 'mss', label: 'MSS' },
];

const SECONDARY_TABS: { id: AnalysisTab; label: string; desc: string }[] = [
  { id: 'forms', label: 'Forms', desc: 'Inflected morphology breakdown' },
  { id: 'word', label: 'Word', desc: 'UBS, BDB, LSJ & Abbott-Smith lexicons' },
  { id: 'versions', label: 'Versions', desc: 'Compare all loaded Bible texts' },
  { id: 'stats', label: 'Stats', desc: 'Book-by-book distribution chart' },
  { id: 'notes', label: 'Notes', desc: 'Markdown notes vault & study journal' },
];

export function AnalysisPane(props: AnalysisPaneProps) {
  const [useScope, setUseScope] = createSignal<'book' | 'corpus'>('book');
  const [useMatch, setUseMatch] = createSignal<'lemma' | 'form'>('lemma');
  const [statsSource, setStatsSource] = createSignal<'word' | 'search'>('word');
  const [xrefMode, setXrefMode] = createSignal<'tsk' | 'related'>('tsk');
  const [fatherFilter, setFatherFilter] = createSignal<string>('ALL');
  const [moreOpen, setMoreOpen] = createSignal(false);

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
                    <span class="pill-label">People &amp; Places — {curRefLabel()}</span>
                    <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px', 'margin-top': '5px' }}>
                      <For each={props.verseHub!.entities}>
                        {(ent) => (
                          <span
                            class="entity-chip"
                            title={`${ent.kind}: ${ent.description} (${ent.verses.length} refs)`}
                            onClick={() => {
                              if (ent.strong) props.onRunCommand(`.${ent.strong}`);
                            }}
                          >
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
                </div>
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

          {/* 6. ANCIENT CHURCH FATHERS TAB */}
          <Show when={props.activeTab === 'fathers'}>
            <div class="select-text">
              <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', gap: '6px', 'margin-bottom': '8px' }}>
                <span style={{ 'font-size': '0.78rem', 'font-weight': 500 }}>
                  Patristic Voices — {curRefLabel()}
                </span>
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
              </div>

              <Show
                when={filteredCommentaries().length > 0}
                fallback={
                  <EmptyState
                    icon={<ScrollText size={20} />}
                    title="No patristic commentary on this verse"
                    description="Navigate to another verse or wait for the Church Fathers pack to finish streaming."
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
            </div>
          </Show>

          {/* 1B. OPENTEXT / MACULA SYNTAX & DISCOURSE TAB */}
          <Show when={props.activeTab === 'syntax'}>
            <div>
              <Show when={isTauriDesktop()}>
                <div style={{ display: 'flex', 'justify-content': 'flex-end', 'margin-bottom': '6px' }}>
                  <button
                    type="button"
                    class="btn btn-xs"
                    onClick={() => void engineClient.openDetachedWindow('syntax', props.activeVerseId)}
                    title="Pop out Syntax & Discourse into a synced native window"
                  >
                    Pop Out Window <ArrowUpRight size={11} />
                  </button>
                </div>
              </Show>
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
