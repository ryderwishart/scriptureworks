import { For, Show, createEffect, createSignal } from 'solid-js';
import { BiblicalAtlas } from './BiblicalAtlas';
import { FreeBibleLibraryModal } from './FreeBibleLibraryModal';
import { ManuscriptViewer } from './ManuscriptViewer';
import { ModalDialog } from './ModalDialog';
import { PhrasingStudio } from './PhrasingStudio';
import { ShareReviewModal } from './ShareReviewModal';
import { ThematicGraphStudio } from './ThematicGraphStudio';
import { UpdatesModal } from './UpdatesModal';
import { Badge, StatTile } from './ui';
import { engineClient, isTauriDesktop } from '../worker/client';
import type { PinnedFreeTranslation } from '../worker/freeBibleApi';
import {
  packVerseId,
  unpackVerseId,
  type ActiveModal,
  type BookMeta,
  type DisplayOptions,
  type EntityEntry,
  type GsePreset,
  type GseQuery,
  type LexiconSearchHit,
  type PackManifest,
  type PerfMetric,
  type SearchResult,
  type SynopsisColumnView,
  type SynopsisPericope,
  type UpdateStatus,
  type VerseHubData,
  type VerseSyntax,
  type VerseView,
  type WordListItem,
} from '../types';

export interface SavedVerseList {
  id: string;
  name: string;
  version: string;
  verseIds: number[];
  refs: string[];
}

interface ToolModalsProps {
  modal: ActiveModal;
  onClose: () => void;
  atlasPlaceQuery?: string | null;
  atlasInitialTab?: 'place' | 'article' | 'ancient' | 'tours' | 'timeline' | null;
  atlasInitialMode?: '3d' | 'offline' | 'online' | null;
  thematicsInitialView?: 'formations' | 'neighborhood' | null;
  thematicsSeedLemma?: string | null;
  books: BookMeta[];
  textPacks: PackManifest[];
  allManifests: PackManifest[];
  activeVersion: string;
  activeVerseId: number;
  parallelVerses: VerseView[];
  verseHub: VerseHubData | null;
  verseSyntax: VerseSyntax | null;
  displayOpts: DisplayOptions;
  gsePresets: GsePreset[];
  synopsisCatalog: SynopsisPericope[];
  searchResult: SearchResult | null;
  checkedHits: Set<number>;
  perfLog: PerfMetric[];
  bootMs: number;
  updateState: UpdateStatus | null;
  onUpdateStateChange: (s: UpdateStatus) => void;
  pinnedFreeTranslations: PinnedFreeTranslation[];
  onToggleFreeTranslation: (tr: PinnedFreeTranslation) => void;
  pinnedCommentaryIds: string[];
  onToggleCommentary: (id: string) => void;
  onApplySearchResult: (res: SearchResult) => void;
  onJumpVerse: (verseId: number) => void;
  onRunCommand: (cmd: string, targetVersion?: string) => void;
  onOpenModal: (m: ActiveModal) => void;
}

export function ToolModals(props: ToolModalsProps) {
  // === GSE State ===
  const [gseQuery, setGseQuery] = createSignal<GseQuery>({
    name: 'Custom GSE Query',
    version_code: 'N1904',
    nodes: [
      { id: 0, label: 'Node 1', lemma: null, exact_surface: null, strong: null, morph_pattern: 'vpa*', domain: null },
      { id: 1, label: 'Node 2', lemma: null, exact_surface: null, strong: null, morph_pattern: 'vm*', domain: null },
    ],
    edges: [
      {
        from: 0,
        to: 1,
        ordered: true,
        min_dist: 1,
        max_dist: 5,
        agree_case: false,
        agree_gender: false,
        agree_number: true,
        agree_person: false,
        agree_tense: false,
        agree_lemma: false,
        forbid_between_morph: null,
      },
    ],
    limit_books: null,
  });
  const [gseStatus, setGseStatus] = createSignal('');

  // === Word List Manager State ===
  const [wlmVersion, setWlmVersion] = createSignal('N1904');
  const [wlmBookA, setWlmBookA] = createSignal(45); // Romans
  const [wlmBookB, setWlmBookB] = createSignal(48); // Galatians
  const [wlmPos, setWlmPos] = createSignal('');
  const [wlmMaxCorpus, setWlmMaxCorpus] = createSignal('');
  const [wlmItems, setWlmItems] = createSignal<WordListItem[]>([]);
  const [wlmSummary, setWlmSummary] = createSignal('');

  // === Flashcards State ===
  const [deck, setDeck] = createSignal<WordListItem[]>([]);
  const [cardIdx, setCardIdx] = createSignal(0);
  const [flipped, setFlipped] = createSignal(false);
  const [knownCount, setKnownCount] = createSignal(0);

  // === Verse List Manager State ===
  const [savedLists, setSavedLists] = createSignal<SavedVerseList[]>(loadSavedLists());
  const [newListName, setNewListName] = createSignal('');
  const [vlmSelA, setVlmSelA] = createSignal('');
  const [vlmSelB, setVlmSelB] = createSignal('');
  const [vlmCombined, setVlmCombined] = createSignal<number[]>([]);

  // === Synopsis State ===
  const [synId, setSynId] = createSignal('baptism');
  const [synCols, setSynCols] = createSignal<SynopsisColumnView[]>([]);
  const [synShowOrig, setSynShowOrig] = createSignal(true);

  // === Report Generator State ===
  const [reportMd, setReportMd] = createSignal('');
  const [reportCopied, setReportCopied] = createSignal(false);

  // === Global Command Palette (Cmd+K) State ===
  const [palQuery, setPalQuery] = createSignal('');
  const [palLex, setPalLex] = createSignal<LexiconSearchHit[]>([]);
  const [palEnts, setPalEnts] = createSignal<EntityEntry[]>([]);
  let palInputRef: HTMLInputElement | undefined;

  function loadSavedLists(): SavedVerseList[] {
    try {
      const raw = localStorage.getItem('sw-verse-lists-v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function persistSavedLists(next: SavedVerseList[]) {
    setSavedLists(next);
    try {
      localStorage.setItem('sw-verse-lists-v1', JSON.stringify(next));
    } catch {}
  }

  // Auto-hydrate modals when opened
  createEffect(() => {
    const m = props.modal;
    if (m === 'synopsis') {
      void loadSynopsis(synId());
    } else if (m === 'report') {
      setReportCopied(false);
      void (async () => {
        const md = await engineClient.generateReport(props.activeVerseId, props.displayOpts);
        setReportMd(md);
      })();
    } else if (m === 'wlm' && wlmItems().length === 0) {
      void runWlmExtract();
    } else if (m === 'flashcards' && deck().length === 0) {
      void loadChapterDeck();
    } else if (m === 'palette') {
      setTimeout(() => palInputRef?.focus(), 30);
    }
  });

  async function runGseNow() {
    setGseStatus('Running GSE in Rust WASM…');
    try {
      const res = await engineClient.runGse(gseQuery(), 400);
      setGseStatus(`Matched ${res.total_verses} verses (${res.total_hits} hits) in ${res.elapsedMs} ms`);
      props.onApplySearchResult(res);
      props.onClose();
    } catch (e) {
      setGseStatus(`Error: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function runWlmExtract() {
    const ver = wlmVersion();
    const maxC = wlmMaxCorpus().trim() ? Number(wlmMaxCorpus()) : null;
    const list = await engineClient.extractWordList(ver, {
      books: [wlmBookA()],
      chapter: null,
      verse_ids: null,
      min_freq: null,
      max_freq: null,
      max_corpus_freq: maxC,
      pos_code: wlmPos() || null,
      limit: 500,
    });
    const bname = props.books.find((b) => b.id === wlmBookA())?.name ?? `Book ${wlmBookA()}`;
    setWlmItems(list);
    setWlmSummary(`${list.length} unique words in ${bname} (${ver})`);
  }

  async function runWlmSetOp(op: 'difference' | 'intersection' | 'union') {
    const ver = wlmVersion();
    const a = await engineClient.extractWordList(ver, {
      books: [wlmBookA()],
      chapter: null,
      verse_ids: null,
      min_freq: null,
      max_freq: null,
      max_corpus_freq: null,
      pos_code: wlmPos() || null,
      limit: 5000,
    });
    const b = await engineClient.extractWordList(ver, {
      books: [wlmBookB()],
      chapter: null,
      verse_ids: null,
      min_freq: null,
      max_freq: null,
      max_corpus_freq: null,
      pos_code: wlmPos() || null,
      limit: 5000,
    });
    const res = await engineClient.combineWordLists(a, b, op);
    const nameA = props.books.find((x) => x.id === wlmBookA())?.name ?? '';
    const nameB = props.books.find((x) => x.id === wlmBookB())?.name ?? '';
    const opLabel = op === 'difference' ? 'NOT in' : op === 'intersection' ? 'SHARED with' : 'UNION';
    setWlmItems(res.slice(0, 500));
    setWlmSummary(`${res.length} lemmas in ${nameA} ${opLabel} ${nameB} (${ver})`);
  }

  function exportWlmCsv() {
    const rows = [
      'Lemma,Strong,Morph,Gloss,RangeFreq,CorpusFreq,SampleRef',
      ...wlmItems().map(
        (x) =>
          `"${x.lemma}","${x.strong}","${x.morph_sample}","${x.gloss.replace(/"/g, '""')}",${x.range_count},${x.corpus_count},"${x.sample_ref}"`
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `scriptureworks-wordlist-${wlmVersion().toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function loadChapterDeck() {
    const { book, chapter } = unpackVerseId(props.activeVerseId);
    const ver = book <= 39 ? 'WLC' : 'N1904';
    const items = await engineClient.extractWordList(ver, {
      books: [book],
      chapter,
      verse_ids: null,
      min_freq: null,
      max_freq: null,
      max_corpus_freq: null,
      pos_code: null,
      limit: 80,
    });
    setDeck(items.filter((x) => x.gloss));
    setCardIdx(0);
    setFlipped(false);
    setKnownCount(0);
  }

  function startFlashcardsFromWlm() {
    const items = wlmItems().filter((x) => x.gloss);
    if (items.length === 0) return;
    setDeck(items.slice(0, 100));
    setCardIdx(0);
    setFlipped(false);
    setKnownCount(0);
    props.onOpenModal('flashcards');
  }

  function saveCurrentHitsToVlm() {
    const sr = props.searchResult;
    if (!sr || sr.hits.length === 0) return;
    const checked = props.checkedHits;
    const picked = checked.size > 0 ? sr.hits.filter((h) => checked.has(h.verse_id)) : sr.hits;
    const name = newListName().trim() || `${sr.version_code}: ${sr.query}`;
    const next: SavedVerseList = {
      id: `${Date.now()}`,
      name,
      version: sr.version_code,
      verseIds: picked.map((h) => h.verse_id),
      refs: picked.map((h) => h.reference),
    };
    persistSavedLists([next, ...savedLists()]);
    setNewListName('');
  }

  async function runVlmSetOp(op: 'union' | 'intersection' | 'difference') {
    const la = savedLists().find((x) => x.id === vlmSelA());
    const lb = savedLists().find((x) => x.id === vlmSelB());
    if (!la || !lb) return;
    const combined = await engineClient.combineVerseLists(la.verseIds, lb.verseIds, op);
    setVlmCombined(combined);
  }

  async function loadSynopsis(id: string) {
    setSynId(id);
    const cols = await engineClient.getSynopsis(id, 'BSB', props.displayOpts);
    setSynCols(cols);
  }

  async function updatePalette(q: string) {
    setPalQuery(q);
    if (q.trim().length < 2) {
      setPalLex([]);
      setPalEnts([]);
      return;
    }
    const [lx, en] = await Promise.all([
      engineClient.searchLexicons(q, 8),
      engineClient.searchEntities(q, 8),
    ]);
    setPalLex(lx);
    setPalEnts(en);
  }

  const matchingBooks = () => {
    const q = palQuery().trim().toLowerCase();
    if (!q) return props.books.slice(0, 8);
    return props.books.filter(
      (b) => b.name.toLowerCase().includes(q) || b.usfm.toLowerCase().includes(q)
    ).slice(0, 6);
  };

  const currentCard = () => deck()[cardIdx()] ?? null;

  return (
    <>
      {/* 1. GRAPHICAL SEARCH ENGINE (GSE) */}
      <ModalDialog
        open={props.modal === 'gse'}
        title="Graphical Search Engine (GSE)"
        subtitle="Build visual multi-word grammatical, proximity, and Case/Gender/Number/Lemma agreement queries — executed in Rust WASM."
        wide
        onClose={props.onClose}
      >
        <div style={{ 'margin-bottom': '12px' }}>
          <div class="lex-title">Scholarly Construction Presets (One-Click Load)</div>
          <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '6px' }}>
            <For each={props.gsePresets}>
              {(p) => (
                <button
                  type="button"
                  class="btn"
                  title={p.description}
                  onClick={() => setGseQuery(structuredClone(p.query))}
                >
                  {p.title}
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="gse-toolbar">
          <label>
            Version:{' '}
            <select
              class="browse-select"
              value={gseQuery().version_code}
              onChange={(e) => setGseQuery((q) => ({ ...q, version_code: e.currentTarget.value }))}
            >
              <For each={props.textPacks.filter((p) => p.has_morphology)}>
                {(p) => <option value={p.code}>{p.code} — {p.title}</option>}
              </For>
            </select>
          </label>
          <button
            type="button"
            class="btn"
            onClick={() =>
              setGseQuery((q) => {
                const nextId = q.nodes.length;
                return {
                  ...q,
                  nodes: [
                    ...q.nodes,
                    { id: nextId, label: `Node ${nextId + 1}`, lemma: null, exact_surface: null, strong: null, morph_pattern: null, domain: null },
                  ],
                  edges: [
                    ...q.edges,
                    {
                      from: Math.max(0, nextId - 1),
                      to: nextId,
                      ordered: true,
                      min_dist: 1,
                      max_dist: 3,
                      agree_case: false,
                      agree_gender: false,
                      agree_number: false,
                      agree_person: false,
                      agree_tense: false,
                      agree_lemma: false,
                      forbid_between_morph: null,
                    },
                  ],
                };
              })
            }
          >
            + Add Word Node
          </button>
          <button type="button" class="btn btn-primary" onClick={() => void runGseNow()}>
            ▶ Run GSE Query
          </button>
          <span class="pane-meta">{gseStatus()}</span>
        </div>

        <div class="gse-nodes-grid">
          <For each={gseQuery().nodes}>
            {(node, idx) => (
              <div class="gse-node-card">
                <div style={{ display: 'flex', 'justify-content': 'space-between', 'margin-bottom': '6px' }}>
                  <strong>Node {node.id + 1}: {node.label}</strong>
                  <Show when={gseQuery().nodes.length > 1}>
                    <button
                      type="button"
                      class="btn"
                      style={{ padding: '1px 5px', 'font-size': '11px' }}
                      onClick={() =>
                        setGseQuery((q) => ({
                          ...q,
                          nodes: q.nodes.filter((_, i) => i !== idx()),
                          edges: q.edges.filter((ed) => ed.from !== node.id && ed.to !== node.id),
                        }))
                      }
                    >
                      ✕
                    </button>
                  </Show>
                </div>
                <div class="gse-fields">
                  <input
                    class="mini-input"
                    placeholder="Lemma (e.g. καί, agapaw, br))"
                    value={node.lemma ?? ''}
                    onInput={(e) => {
                      const val = e.currentTarget.value || null;
                      setGseQuery((q) => ({
                        ...q,
                        nodes: q.nodes.map((n, i) => (i === idx() ? { ...n, lemma: val } : n)),
                      }));
                    }}
                  />
                  <input
                    class="mini-input"
                    placeholder="Morph (e.g. vpa*, vm*, n*s*, vqp3ms)"
                    value={node.morph_pattern ?? ''}
                    onInput={(e) => {
                      const val = e.currentTarget.value || null;
                      setGseQuery((q) => ({
                        ...q,
                        nodes: q.nodes.map((n, i) => (i === idx() ? { ...n, morph_pattern: val } : n)),
                      }));
                    }}
                  />
                  <input
                    class="mini-input"
                    placeholder="Strong's (e.g. G26, H3068)"
                    value={node.strong ?? ''}
                    onInput={(e) => {
                      const val = e.currentTarget.value || null;
                      setGseQuery((q) => ({
                        ...q,
                        nodes: q.nodes.map((n, i) => (i === idx() ? { ...n, strong: val } : n)),
                      }));
                    }}
                  />
                </div>
              </div>
            )}
          </For>
        </div>

        <Show when={gseQuery().edges.length > 0}>
          <div style={{ 'margin-top': '12px' }}>
            <div class="lex-title">Constraints &amp; Grammatical Agreement Rules</div>
            <For each={gseQuery().edges}>
              {(edge, idx) => (
                <div class="gse-edge-row">
                  <strong>Node {edge.from + 1} → Node {edge.to + 1}</strong>
                  <label>
                    <input
                      type="checkbox"
                      checked={edge.ordered}
                      onChange={(e) => {
                        const v = e.currentTarget.checked;
                        setGseQuery((q) => ({
                          ...q,
                          edges: q.edges.map((ed, i) => (i === idx() ? { ...ed, ordered: v } : ed)),
                        }));
                      }}
                    />{' '}
                    Ordered
                  </label>
                  <label>
                    Max dist:{' '}
                    <input
                      type="number"
                      min="1"
                      max="25"
                      style={{ width: '48px' }}
                      value={edge.max_dist}
                      onInput={(e) => {
                        const v = Number(e.currentTarget.value) || 1;
                        setGseQuery((q) => ({
                          ...q,
                          edges: q.edges.map((ed, i) => (i === idx() ? { ...ed, max_dist: v } : ed)),
                        }));
                      }}
                    />
                  </label>
                  <label><input type="checkbox" checked={edge.agree_case} onChange={(e) => { const v = e.currentTarget.checked; setGseQuery((q) => ({ ...q, edges: q.edges.map((ed, i) => (i === idx() ? { ...ed, agree_case: v } : ed)) })); }} /> Same Case</label>
                  <label><input type="checkbox" checked={edge.agree_gender} onChange={(e) => { const v = e.currentTarget.checked; setGseQuery((q) => ({ ...q, edges: q.edges.map((ed, i) => (i === idx() ? { ...ed, agree_gender: v } : ed)) })); }} /> Same Gender</label>
                  <label><input type="checkbox" checked={edge.agree_number} onChange={(e) => { const v = e.currentTarget.checked; setGseQuery((q) => ({ ...q, edges: q.edges.map((ed, i) => (i === idx() ? { ...ed, agree_number: v } : ed)) })); }} /> Same Number</label>
                  <label><input type="checkbox" checked={edge.agree_lemma} onChange={(e) => { const v = e.currentTarget.checked; setGseQuery((q) => ({ ...q, edges: q.edges.map((ed, i) => (i === idx() ? { ...ed, agree_lemma: v } : ed)) })); }} /> Same Lemma/Root</label>
                </div>
              )}
            </For>
          </div>
        </Show>
      </ModalDialog>

      {/* 2. WORD LIST MANAGER (WLM) */}
      <ModalDialog
        open={props.modal === 'wlm'}
        title="Word List Manager (WLM)"
        subtitle="Extract passage vocabulary, discover hapax legomena, compare books via set operations, export CSV, or launch Flashcards."
        wide
        onClose={props.onClose}
      >
        <div class="gse-toolbar">
          <select class="browse-select" value={wlmVersion()} onChange={(e) => setWlmVersion(e.currentTarget.value)}>
            <For each={props.textPacks.filter((p) => p.has_morphology)}>
              {(p) => <option value={p.code}>{p.code}</option>}
            </For>
          </select>
          <select class="browse-select" value={wlmBookA()} onChange={(e) => setWlmBookA(Number(e.currentTarget.value))}>
            <For each={props.books}>
              {(b) => <option value={b.id}>Book A: {b.name}</option>}
            </For>
          </select>
          <select class="browse-select" value={wlmPos()} onChange={(e) => setWlmPos(e.currentTarget.value)}>
            <option value="">All POS</option>
            <option value="verb">Verbs</option>
            <option value="noun">Nouns</option>
            <option value="adj">Adjectives</option>
            <option value="prep">Prepositions</option>
          </select>
          <input
            class="mini-input"
            style={{ width: '130px' }}
            placeholder="Max corpus freq (1=hapax)"
            value={wlmMaxCorpus()}
            onInput={(e) => setWlmMaxCorpus(e.currentTarget.value)}
          />
          <button type="button" class="btn btn-primary" onClick={() => void runWlmExtract()}>
            Extract Book A
          </button>
          <button type="button" class="btn" onClick={() => { setWlmMaxCorpus('1'); void runWlmExtract(); }}>
            Hapax Legomena
          </button>
        </div>

        <div class="gse-toolbar" style={{ 'margin-top': '6px' }}>
          <select class="browse-select" value={wlmBookB()} onChange={(e) => setWlmBookB(Number(e.currentTarget.value))}>
            <For each={props.books}>
              {(b) => <option value={b.id}>Book B: {b.name}</option>}
            </For>
          </select>
          <button type="button" class="btn" onClick={() => void runWlmSetOp('difference')}>A − B (Unique to A)</button>
          <button type="button" class="btn" onClick={() => void runWlmSetOp('intersection')}>A ∩ B (Shared)</button>
          <button type="button" class="btn" onClick={() => void runWlmSetOp('union')}>A ∪ B (Combined)</button>
          <button type="button" class="btn" onClick={exportWlmCsv} disabled={wlmItems().length === 0}>Export CSV</button>
          <button type="button" class="btn btn-primary" onClick={startFlashcardsFromWlm} disabled={wlmItems().length === 0}>
            Drill in Flashcards →
          </button>
        </div>

        <div class="pane-meta" style={{ margin: '8px 0' }}>{wlmSummary()}</div>

        <table class="forms-table">
          <thead>
            <tr>
              <th>Lemma</th>
              <th>Strong</th>
              <th>Gloss</th>
              <th>Range</th>
              <th>Corpus</th>
              <th>First Ref</th>
            </tr>
          </thead>
          <tbody>
            <For each={wlmItems()}>
              {(it) => (
                <tr
                  onClick={() => {
                    props.onJumpVerse(it.sample_verse_id);
                    props.onClose();
                  }}
                >
                  <td class={wlmVersion() === 'WLC' ? 'text-heb' : 'text-grc'} style={{ 'font-size': '16px', 'font-weight': 600 }}>
                    {it.lemma}
                  </td>
                  <td><Badge variant="soft" mono>{it.strong || '—'}</Badge></td>
                  <td>{it.gloss}</td>
                  <td style={{ 'font-family': 'var(--font-mono)' }}>{it.range_count}</td>
                  <td style={{ 'font-family': 'var(--font-mono)' }}>{it.corpus_count}</td>
                  <td class="result-ref">{it.sample_ref}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </ModalDialog>

      {/* 3. VERSE LIST MANAGER (VLM) */}
      <ModalDialog
        open={props.modal === 'vlm'}
        title="Verse List Manager (VLM)"
        subtitle="Save search results (or checked hits) into reusable lists and combine them with RoaringBitmap set operations."
        onClose={props.onClose}
      >
        <div class="gse-toolbar">
          <input
            class="mini-input"
            style={{ flex: 1 }}
            value={newListName()}
            onInput={(e) => setNewListName(e.currentTarget.value)}
            placeholder="Name for current search results / checked hits…"
          />
          <button type="button" class="btn btn-primary" onClick={saveCurrentHitsToVlm} disabled={!props.searchResult}>
            Save Current ({props.checkedHits.size || props.searchResult?.hits.length || 0} verses)
          </button>
        </div>

        <Show when={savedLists().length >= 2}>
          <div class="gse-toolbar" style={{ 'margin-top': '8px' }}>
            <select class="browse-select" value={vlmSelA()} onChange={(e) => setVlmSelA(e.currentTarget.value)}>
              <option value="">List A…</option>
              <For each={savedLists()}>{(l) => <option value={l.id}>{l.name} ({l.verseIds.length})</option>}</For>
            </select>
            <select class="browse-select" value={vlmSelB()} onChange={(e) => setVlmSelB(e.currentTarget.value)}>
              <option value="">List B…</option>
              <For each={savedLists()}>{(l) => <option value={l.id}>{l.name} ({l.verseIds.length})</option>}</For>
            </select>
            <button type="button" class="btn" onClick={() => void runVlmSetOp('intersection')}>A ∩ B</button>
            <button type="button" class="btn" onClick={() => void runVlmSetOp('union')}>A ∪ B</button>
            <button type="button" class="btn" onClick={() => void runVlmSetOp('difference')}>A − B</button>
          </div>
        </Show>

        <Show when={vlmCombined().length > 0}>
          <div class="domain-drawer" style={{ 'margin-top': '8px' }}>
            <strong>Combined Result: {vlmCombined().length} verses</strong> — click any verse to jump:
            <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px', 'margin-top': '6px' }}>
              <For each={vlmCombined().slice(0, 40)}>
                {(vid) => {
                  const p = unpackVerseId(vid);
                  const usfm = props.books.find((b) => b.id === p.book)?.usfm ?? p.book;
                  return (
                    <button type="button" class="bridge-chip" onClick={() => { props.onJumpVerse(vid); props.onClose(); }}>
                      {usfm} {p.chapter}:{p.verse}
                    </button>
                  );
                }}
              </For>
            </div>
          </div>
        </Show>

        <div style={{ 'margin-top': '12px' }}>
          <For each={savedLists()}>
            {(l) => (
              <div class="parallel-card" style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center' }}>
                <div>
                  <strong>{l.name}</strong>
                  <div class="pane-meta">{l.version} · {l.verseIds.length} verses ({l.refs.slice(0, 5).join(', ')}{l.refs.length > 5 ? '…' : ''})</div>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => {
                      if (l.verseIds[0]) props.onJumpVerse(l.verseIds[0]);
                      props.onClose();
                    }}
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    class="btn"
                    onClick={() => persistSavedLists(savedLists().filter((x) => x.id !== l.id))}
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}
          </For>
        </div>
      </ModalDialog>

      {/* 4. GOSPEL & OT-IN-NT SYNOPSIS WINDOW */}
      <ModalDialog
        open={props.modal === 'synopsis'}
        title="Synopsis & OT-in-NT Harmony"
        subtitle="Compare Synoptic Gospel pericopes or Old Testament quotations (Hebrew WLC + Greek LXX + Greek NT) side-by-side."
        wide
        onClose={props.onClose}
      >
        <div class="gse-toolbar">
          <select
            class="browse-select"
            style={{ 'min-width': '300px' }}
            value={synId()}
            onChange={(e) => void loadSynopsis(e.currentTarget.value)}
          >
            <For each={props.synopsisCatalog}>
              {(p) => <option value={p.id}>[{p.category}] {p.title}</option>}
            </For>
          </select>
          <label>
            <input
              type="checkbox"
              checked={synShowOrig()}
              onChange={(e) => setSynShowOrig(e.currentTarget.checked)}
            />{' '}
            Show Original Languages (WLC / LXX / N1904)
          </label>
        </div>

        <div class="synopsis-grid" style={{ 'grid-template-columns': `repeat(${Math.max(1, synCols().length)}, minmax(240px, 1fr))` }}>
          <For each={synCols()}>
            {(col) => (
              <div class="synopsis-col">
                <div class="lex-title">{col.label}</div>
                <For each={col.verses}>
                  {(v) => (
                    <div
                      class="verse-block"
                      onClick={() => { props.onJumpVerse(v.verse_id); props.onClose(); }}
                    >
                      <span class="verse-num">{unpackVerseId(v.verse_id).verse}</span>
                      <span class="text-eng" style={{ 'font-size': '14px' }}>{v.plain_text}</span>
                    </div>
                  )}
                </For>
                <Show when={synShowOrig() && col.original_verses.length > 0}>
                  <div style={{ 'border-top': '1px dashed var(--border)', 'margin-top': '8px', 'padding-top': '8px' }}>
                    <For each={col.original_verses}>
                      {(ov) => (
                        <div style={{ 'margin-bottom': '6px', display: 'flex', 'align-items': 'baseline', gap: '6px' }}>
                          <Badge variant="outline" mono>{ov.pack_code}</Badge>
                          <span
                            class={ov.language === 'heb' ? 'text-heb select-text' : 'text-grc select-text'}
                            style={{ 'font-size': ov.language === 'heb' ? '18px' : '15px' }}
                          >
                            {ov.plain_text}
                          </span>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </div>
      </ModalDialog>

      {/* 5. VOCABULARY FLASHCARDS */}
      <ModalDialog
        open={props.modal === 'flashcards'}
        title="Original-Language Vocabulary Flashcards"
        subtitle="Drill Greek & Hebrew vocabulary directly from your active chapter or Word List Manager."
        onClose={props.onClose}
      >
        <div class="gse-toolbar" style={{ 'justify-content': 'space-between' }}>
          <span class="pane-meta">
            Card {Math.min(cardIdx() + 1, deck().length)} / {deck().length} · Mastered: {knownCount()}
          </span>
          <button type="button" class="btn" onClick={() => void loadChapterDeck()}>
            Load Current Chapter Vocab
          </button>
        </div>

        <Show
          when={currentCard()}
          fallback={<div style={{ padding: '24px', 'text-align': 'center', color: 'var(--text-muted)' }}>No cards in deck.</div>}
        >
          {(card) => (
            <div class="flashcard" onClick={() => setFlipped((f) => !f)}>
              <div class="pane-meta">{card().strong} · Corpus freq: {card().corpus_count} · {card().sample_ref}</div>
              <div
                class={card().strong.startsWith('H') ? 'text-heb' : 'text-grc'}
                style={{ 'font-size': '38px', 'font-weight': 700, margin: '18px 0' }}
              >
                {card().lemma}
              </div>
              <Show
                when={flipped()}
                fallback={<div class="pane-meta">Click card to reveal gloss &amp; parsing</div>}
              >
                <div style={{ 'font-size': '20px', color: 'var(--accent-emerald)', 'font-weight': 700 }}>
                  {card().gloss}
                </div>
                <div class="pane-meta" style={{ 'margin-top': '6px' }}>{card().morph_sample}</div>
              </Show>
            </div>
          )}
        </Show>

        <div style={{ display: 'flex', 'justify-content': 'center', gap: '8px', 'margin-top': '12px' }}>
          <button
            type="button"
            class="btn"
            onClick={() => {
              setFlipped(false);
              setCardIdx((i) => (i + 1) % Math.max(1, deck().length));
            }}
          >
            Review Again
          </button>
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => {
              setKnownCount((k) => k + 1);
              setFlipped(false);
              setCardIdx((i) => (i + 1) % Math.max(1, deck().length));
            }}
          >
            Got It ✓
          </button>
        </div>
      </ModalDialog>

      {/* 6. EXEGETICAL REPORT GENERATOR / COPY CENTER */}
      <ModalDialog
        open={props.modal === 'report'}
        title="Exegetical Report Generator & Copy Center"
        subtitle="Publication-ready Markdown dossier: original texts, translations, word-by-word parsing table, TSK cross-refs, people/places, and Church Fathers."
        wide
        onClose={props.onClose}
      >
        <div class="gse-toolbar" style={{ 'margin-bottom': '8px' }}>
          <button
            type="button"
            class="btn btn-primary"
            onClick={() => {
              void navigator.clipboard.writeText(reportMd());
              setReportCopied(true);
            }}
          >
            {reportCopied() ? 'Copied to Clipboard ✓' : 'Copy Markdown'}
          </button>
          <button
            type="button"
            class="btn"
            onClick={() => {
              const blob = new Blob([reportMd()], { type: 'text/markdown' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `exegesis-dossier.md`;
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            Download .md
          </button>
        </div>
        <pre class="report-pre select-text">{reportMd()}</pre>
      </ModalDialog>

      {/* 7. GLOBAL QUICK FINDER / COMMAND PALETTE (Cmd+K) */}
      <ModalDialog
        open={props.modal === 'palette'}
        title="Quick Finder (Cmd/Ctrl+K)"
        subtitle="Jump to any Book, Verse, Lexicon Headword, Biblical Person/Place, GSE Preset, Synopsis Pericope, or Tool."
        onClose={props.onClose}
      >
        <input
          ref={palInputRef}
          class="mini-input"
          style={{ width: '100%', 'font-size': '14px', padding: '8px 10px', 'margin-bottom': '10px' }}
          value={palQuery()}
          onInput={(e) => void updatePalette(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && palQuery().trim()) {
              props.onRunCommand(palQuery().trim());
              props.onClose();
            }
          }}
          placeholder="Type a reference (rom 8:28), English gloss (grace, covenant), person/place (David, Capernaum), or tool…"
        />

        <div class="lex-title">Power Tools</div>
        <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '6px', 'margin-bottom': '10px' }}>
          <button type="button" class="btn btn-primary" onClick={() => props.onOpenModal('thematics')}>Thematic Formations Graph</button>
          <button type="button" class="btn" onClick={() => props.onOpenModal('atlas')}>Biblical Atlas</button>
          <button type="button" class="btn" onClick={() => props.onOpenModal('phrasing')}>Phrasing &amp; Arcing Studio</button>
          <button type="button" class="btn" onClick={() => props.onOpenModal('manuscripts')}>Deep-Zoom Manuscripts</button>
          <button type="button" class="btn" onClick={() => props.onOpenModal('gse')}>Graphical Search (GSE)</button>
          <button type="button" class="btn" onClick={() => props.onOpenModal('wlm')}>Word List Manager</button>
          <button type="button" class="btn" onClick={() => props.onOpenModal('vlm')}>Verse List Manager</button>
          <button type="button" class="btn" onClick={() => props.onOpenModal('synopsis')}>Gospel &amp; OT-in-NT Synopsis</button>
          <button type="button" class="btn" onClick={() => props.onOpenModal('flashcards')}>Vocab Flashcards</button>
          <button type="button" class="btn" onClick={() => props.onOpenModal('report')}>Exegetical Dossier</button>
          <button type="button" class="btn" onClick={() => props.onOpenModal('perf')}>Performance Telemetry</button>
        </div>

        <Show when={palLex().length > 0}>
          <div class="lex-title">Lexicon Matches (UBS &amp; Abbott-Smith)</div>
          <For each={palLex()}>
            {(h) => (
              <div
                class="result-item"
                onClick={() => {
                  props.onRunCommand(`.${h.entry.headword}`, h.language === 'heb' ? 'WLC' : 'N1904');
                  props.onClose();
                }}
              >
                <span class={h.language === 'heb' ? 'text-heb' : 'text-grc'} style={{ 'font-size': '16px', 'font-weight': 700 }}>
                  {h.entry.headword}
                </span>
                <span style={{ color: 'var(--accent-emerald)' }}>{h.entry.summary}</span>
                <span class="pane-meta" style={{ 'margin-left': 'auto' }}>{h.lexicon_code}</span>
              </div>
            )}
          </For>
        </Show>

        <Show when={palEnts().length > 0}>
          <div class="lex-title" style={{ 'margin-top': '8px' }}>People &amp; Places (STEPBible TIPNR)</div>
          <For each={palEnts()}>
            {(ent) => (
              <div
                class="result-item"
                onClick={() => {
                  if (ent.verses[0]) props.onJumpVerse(ent.verses[0]);
                  props.onClose();
                }}
              >
                <div>
                  <strong>{ent.name}</strong> <Badge variant="soft">{ent.kind}</Badge>
                  <div class="result-snippet">{ent.description} ({ent.verses.length} refs)</div>
                </div>
              </div>
            )}
          </For>
        </Show>

        <div class="lex-title" style={{ 'margin-top': '8px' }}>Books</div>
        <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
          <For each={matchingBooks()}>
            {(b) => (
              <button
                type="button"
                class="bridge-chip"
                onClick={() => {
                  props.onJumpVerse(packVerseId(b.id, 1, 1));
                  props.onClose();
                }}
              >
                {b.name}
              </button>
            )}
          </For>
        </div>
      </ModalDialog>

      {/* 8. LIVE PERFORMANCE TELEMETRY & PACK INVENTORY */}
      <ModalDialog
        open={props.modal === 'perf'}
        title="Performance Telemetry & Loaded Packs"
        subtitle={
          isTauriDesktop()
            ? 'All indexing, searching, hover parsing, and diffing execute off the UI thread in the native Rust core.'
            : 'All indexing, searching, hover parsing, and diffing execute off the UI thread in Rust WebAssembly.'
        }
        wide
        onClose={props.onClose}
      >
        <div class="stat-grid" style={{ 'grid-template-columns': 'repeat(3, 1fr)', 'margin-bottom': '12px' }}>
          <StatTile label={isTauriDesktop() ? 'Core Boot (Native Rust)' : 'Core Boot (OPFS / WASM)'} value={`${props.bootMs} ms`} />
          <StatTile label="Loaded .spack Modules" value={props.allManifests.length} />
          <StatTile
            label={isTauriDesktop() ? 'Avg Live Native Op' : 'Avg Live Worker Op'}
            value={
              props.perfLog.length > 0
                ? `${(props.perfLog.reduce((a, b) => a + b.ms, 0) / props.perfLog.length).toFixed(2)} ms`
                : '0.00 ms'
            }
          />
        </div>

        <div class="lex-title">{isTauriDesktop() ? 'Recent Live Native Rust Operations' : 'Recent Live WASM Worker Operations'}</div>
        <table class="forms-table" style={{ 'margin-bottom': '14px' }}>
          <thead>
            <tr>
              <th>Operation</th>
              <th style={{ 'text-align': 'right' }}>Worker Time</th>
            </tr>
          </thead>
          <tbody>
            <For each={props.perfLog.slice(0, 14)}>
              {(m) => (
                <tr>
                  <td style={{ 'font-family': 'var(--font-mono)' }}>{m.op}</td>
                  <td style={{ 'text-align': 'right', 'font-family': 'var(--font-mono)', color: m.ms <= 5 ? 'var(--accent-emerald)' : 'var(--accent-warm)' }}>
                    {m.ms.toFixed(2)} ms
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>

        <div class="atlas-license-callout" style={{ 'margin-bottom': '12px' }}>
          <strong>Software License:</strong> ScriptureWorks source code is{' '}
          <a href="https://opensource.org/licenses/MIT" target="_blank" rel="noopener noreferrer">
            MIT-licensed
          </a>{' '}
          (zero AGPL code copied). Bundled texts, lexicons, and historical geography datasets remain governed by their
          respective open and non-commercial licenses listed below.
        </div>

        <div class="lex-title">Loaded Primary Source Packs &amp; Open Licenses</div>
        <table class="forms-table" style={{ 'margin-bottom': '14px' }}>
          <thead>
            <tr>
              <th>Code</th>
              <th>Title</th>
              <th>Kind</th>
              <th>License</th>
            </tr>
          </thead>
          <tbody>
            <For each={props.allManifests}>
              {(mf) => (
                <tr>
                  <td><Badge variant="outline" mono>{mf.code}</Badge></td>
                  <td>{mf.title}</td>
                  <td>{mf.kind}</td>
                  <td>{mf.license}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>

        <div class="lex-title">Bundled Reference, Geography &amp; Corpus Packs</div>
        <table class="forms-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Title &amp; Attribution</th>
              <th>Kind</th>
              <th>License</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><Badge variant="outline" mono>HG-GEO</Badge></td>
              <td>
                <a href="https://historyglobe.app" target="_blank" rel="noopener noreferrer">
                  History Globe
                </a>{' '}
                Historical Geography (1,271 places, borders 3500 BC–AD 1300, 62 journeys, 329 events, 60 battles, 773
                ancient writer notes) — Vadym Arnaut; OpenBible.info; STEPBible TIPNR; Cliopatria; Itiner-e;
                RiverATLAS; Pleiades (CC BY 3.0 US); Wikidata (CC0); Natural Earth (PD)
              </td>
              <td>Atlas &amp; Geography</td>
              <td>
                <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">
                  CC BY 4.0
                </a>
              </td>
            </tr>
            <tr>
              <td><Badge variant="outline" mono>HG-TEXT</Badge></td>
              <td>
                History Globe Place Articles (746) &amp; Answered Questions (200) — Vadym Arnaut (stored separately,
                displayed 100% verbatim &amp; unchanged; EU TDM reserved)
              </td>
              <td>Historical Articles</td>
              <td>
                <a href="https://creativecommons.org/licenses/by-nc-nd/4.0/" target="_blank" rel="noopener noreferrer">
                  CC BY-NC-ND 4.0 (Unchanged · Non-Commercial)
                </a>
              </td>
            </tr>
            <tr>
              <td><Badge variant="outline" mono>GLAUX</Badge></td>
              <td>GLAUx Distributional Greek L1 Field DAG (3.71M tokens)</td>
              <td>Distributional Semantics</td>
              <td>CC BY-NC-SA 4.0</td>
            </tr>
            <tr>
              <td><Badge variant="outline" mono>IIIF</Badge></td>
              <td>IIIF Manuscript Folio Index (Vaticanus, Sinaiticus, Bezae, DSS, NTVMR)</td>
              <td>Manuscript Links</td>
              <td>Open / Library Terms</td>
            </tr>
          </tbody>
        </table>
      </ModalDialog>

      {/* 9. FULL-SCREEN DEEP-ZOOM IIIF MANUSCRIPT STUDIO */}
      <ModalDialog
        open={props.modal === 'manuscripts'}
        title="Deep-Zoom Manuscript Explorer (IIIF)"
        subtitle="Explore 4th–5th century Greek biblical codices (Codex Vaticanus B/03 & Codex Bezae D/05) synced to your active passage."
        wide
        onClose={props.onClose}
      >
        <ManuscriptViewer
          activeVerseId={props.activeVerseId}
          parallelVerses={props.parallelVerses}
        />
      </ModalDialog>

      {/* 10. INTERACTIVE PHRASING & ARCING STUDIO */}
      <ModalDialog
        open={props.modal === 'phrasing'}
        title="Phrasing & Arcing Studio"
        subtitle="Auto-seeded from MACULA syntax trees — indent clauses, tag logical relations, add sermon notes, and export SVG slides or Markdown."
        wide
        onClose={props.onClose}
      >
        <PhrasingStudio
          verseId={props.activeVerseId}
          reference={(() => {
            const p = unpackVerseId(props.activeVerseId);
            const b = props.books.find((x) => x.id === p.book)?.name ?? 'Book';
            return `${b} ${p.chapter}:${p.verse}`;
          })()}
          syntax={props.verseSyntax}
          parallelVerses={props.parallelVerses}
        />
      </ModalDialog>

      {/* 10B. THEMATIC FORMATIONS GRAPH STUDIO (LEMKE / SFL + GLAUx DAG) */}
      <ModalDialog
        open={props.modal === 'thematics'}
        title="Thematic Formations & Distributional Graph Studio"
        subtitle="Bible-wide SFL Participant–Process–Quality semantic networks with bilingual Greek/Hebrew + English glosses, GLAUx 3.71M L1 Field DAG abstraction, and verse provenance."
        wide
        onClose={props.onClose}
      >
        <ThematicGraphStudio
          activeVersion={props.activeVersion}
          activeVerseId={props.activeVerseId}
          books={props.books}
          searchResult={props.searchResult}
          initialView={props.thematicsInitialView ?? undefined}
          initialSeedLemma={props.thematicsSeedLemma ?? undefined}
          onJumpVerse={props.onJumpVerse}
          onRunCommand={props.onRunCommand}
          onClose={props.onClose}
        />
      </ModalDialog>

      {/* 11. BIBLICAL ATLAS, 3D TOPOGRAPHY & GEOGRAPHY */}
      <ModalDialog
        open={props.modal === 'atlas'}
        title="Biblical Atlas & 3D Topography"
        subtitle="Real-elevation 3D WebGL topography & shaded relief (AWS Terrain Tiles / SRTM / ETOPO1), 1,271 places, borders 3500 BC–AD 1300, 62 journeys & articles."
        wide
        onClose={props.onClose}
      >
        <Show when={props.modal === 'atlas'}>
          <BiblicalAtlas
            activeVerseId={props.activeVerseId}
            books={props.books}
            verseEntities={props.verseHub?.entities ?? []}
            reference={(() => {
              const p = unpackVerseId(props.activeVerseId);
              const b = props.books.find((x) => x.id === p.book)?.name ?? 'Book';
              return `${b} ${p.chapter}:${p.verse}`;
            })()}
            initialPlaceQuery={props.atlasPlaceQuery}
            initialTab={props.atlasInitialTab}
            initialMode={props.atlasInitialMode}
            onJumpVerse={(vid) => {
              props.onJumpVerse(vid);
            }}
            onRunCommand={(cmd, ver) => props.onRunCommand(cmd, ver)}
            onSearchPlace={(name) => {
              props.onRunCommand(`.${name}`, 'BSB');
              props.onClose();
            }}
          />
        </Show>
      </ModalDialog>

      {/* 12. SHARE & REVIEW SCRIPTUREWORKS */}
      <ShareReviewModal open={props.modal === 'share'} onClose={props.onClose} />

      {/* 13. LIVE UPDATES & OVER-THE-AIR ENGINE */}
      <UpdatesModal
        open={props.modal === 'updates'}
        state={props.updateState}
        onStateChange={props.onUpdateStateChange}
        onClose={props.onClose}
      />

      {/* 14. FREE USE BIBLE API LIBRARY (1,518 TRANSLATIONS & 26 COMMENTARIES) */}
      <FreeBibleLibraryModal
        open={props.modal === 'library'}
        onClose={props.onClose}
        books={props.books}
        activeVerseId={props.activeVerseId}
        pinnedTranslations={props.pinnedFreeTranslations}
        onToggleTranslation={props.onToggleFreeTranslation}
        pinnedCommentaries={props.pinnedCommentaryIds}
        onToggleCommentary={props.onToggleCommentary}
      />
    </>
  );
}
