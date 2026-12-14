import { For, Show, createEffect, createMemo, createSignal, untrack } from 'solid-js';
import {
  BookMarked,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  Feather,
  Link2,
  MessageSquarePlus,
  Pencil,
  Sparkles,
  Trash2,
  Unlink,
  X,
} from 'lucide-solid';
import { Badge, SegmentTabs } from './ui';
import { isTauriDesktop } from '../worker/client';
import type {
  TokenView,
  TranslationNote,
  TranslationNoteTag,
  TranslationWordLink,
  UserTranslationStore,
  UserTranslationVerse,
  VerseView,
} from '../types';

export interface TranslationStudioProps {
  activeVerseId: number;
  reference: string;
  originalVerse: VerseView | null;
  store: UserTranslationStore;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onHide: () => void;
  onSaveVerse: (entry: UserTranslationVerse) => void;
  onDeleteVerse: (verseId: number) => void;
  onJumpVerse: (verseId: number) => void;
  hoveredOrigTokenKey: string | null;
  linkedOrigTokenIds: Set<number>;
  onHoverOrigToken: (packCode: string, tokenId: number) => void;
  onHighlightLinkedOrigTokens: (tokenIds: number[]) => void;
  isReaderView?: boolean;
  onToggleReaderView?: () => void;
  editRequestTick?: number;
}

interface TextSeg {
  kind: 'word' | 'sep';
  text: string;
  start: number;
  end: number;
  wordIdx: number; // -1 for sep
}

const NOTE_TAGS: { id: TranslationNoteTag; label: string }[] = [
  { id: 'lexical', label: 'Lexical' },
  { id: 'syntax', label: 'Syntax' },
  { id: 'textual', label: 'Textual' },
  { id: 'theology', label: 'Theology' },
  { id: 'note', label: 'Note' },
];

export function tokenizeTranslation(text: string): TextSeg[] {
  const segs: TextSeg[] = [];
  const re = /([\p{L}\p{N}’'-]+)|([^\p{L}\p{N}’'-]+)/gu;
  let m: RegExpExecArray | null;
  let wIdx = 0;
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const raw = m[0];
    const end = start + raw.length;
    if (m[1]) {
      segs.push({ kind: 'word', text: raw, start, end, wordIdx: wIdx++ });
    } else {
      segs.push({ kind: 'sep', text: raw, start, end, wordIdx: -1 });
    }
  }
  return segs;
}

export function buildTranslationMarkdown(store: UserTranslationStore): string {
  const entries = Object.values(store)
    .filter((v) => v.text.trim().length > 0)
    .sort((a, b) => a.verseId - b.verseId);
  if (entries.length === 0) {
    return '# My Scripture Translation\n\nNo translated verses yet.\n';
  }
  const lines: string[] = ['# My Scripture Translation', ''];
  for (const v of entries) {
    const status = v.confirmed ? '' : ' *(draft)*';
    lines.push(`## ${v.reference}${status}`);
    lines.push('');
    lines.push(v.text.trim());
    lines.push('');
    if (v.links.length > 0) {
      const segs = tokenizeTranslation(v.text).filter((s) => s.kind === 'word');
      const pairs = v.links
        .filter((l) => l.transWordIdxs.length > 0)
        .map((l) => {
          const words = l.transWordIdxs
            .slice()
            .sort((a, b) => a - b)
            .map((i) => segs[i]?.text)
            .filter(Boolean)
            .join(' ');
          return `${l.origSurface} → “${words}”`;
        });
      if (pairs.length > 0) {
        lines.push(`*Word Links:* ${pairs.join(' · ')}`);
        lines.push('');
      }
    }
    if (v.notes.length > 0) {
      lines.push('**Notes:**');
      for (const n of v.notes) {
        lines.push(`- **[${n.tag}]** “${n.quote}” — ${n.body}`);
      }
      lines.push('');
    }
  }
  return lines.join('\n');
}

/** Trigger a browser download of the user's personal translation store as Markdown or JSON. */
export function exportTranslationFile(store: UserTranslationStore, fmt: 'md' | 'json'): void {
  const content =
    fmt === 'md'
      ? buildTranslationMarkdown(store)
      : JSON.stringify(store, null, 2);
  const blob = new Blob([content], {
    type: fmt === 'md' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fmt === 'md' ? 'my-scripture-translation.md' : 'my-scripture-translation.json';
  a.click();
  URL.revokeObjectURL(url);
}

function normalizeEngWord(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/(ing|ed|es|s)$/, '');
}

function computeSelectionOffsets(root: HTMLElement, range: Range): { start: number; end: number } | null {
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }
  let offset = 0;
  let start = -1;
  let end = -1;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const len = node.textContent?.length ?? 0;
    if (node === range.startContainer) {
      start = offset + range.startOffset;
    }
    if (node === range.endContainer) {
      end = offset + range.endOffset;
      break;
    }
    offset += len;
  }
  if (start < 0 || end <= start) return null;
  return { start, end };
}

export function TranslationStudio(props: TranslationStudioProps) {
  const currentEntry = createMemo<UserTranslationVerse | null>(
    () => props.store[String(props.activeVerseId)] ?? null
  );

  const [draft, setDraft] = createSignal('');
  const [editing, setEditing] = createSignal(true);
  const [viewMode, setViewMode] = createSignal<'read' | 'link' | 'interlinear'>('read');
  const [selectedOrigIdx, setSelectedOrigIdx] = createSignal<number | null>(null);
  const [hoveredWordIdx, setHoveredWordIdx] = createSignal<number | null>(null);

  // Selection-to-annotate state (ONLY active in Confirmed Read mode!)
  const [pendingSel, setPendingSel] = createSignal<{
    start: number;
    end: number;
    quote: string;
    x: number;
    y: number;
  } | null>(null);
  const [noteComposer, setNoteComposer] = createSignal<{
    editId: string | null;
    start: number;
    end: number;
    quote: string;
    tag: TranslationNoteTag;
    body: string;
  } | null>(null);
  const [activeNoteId, setActiveNoteId] = createSignal<string | null>(null);

  let cardRef: HTMLDivElement | undefined;
  let confirmedTextRef: HTMLDivElement | undefined;
  let textareaRef: HTMLTextAreaElement | undefined;
  let catalogBtnRef: HTMLButtonElement | undefined;
  let catalogPopoverRef: HTMLDivElement | undefined;

  // Sync local editor state ONLY when navigating to a different verse (not on link/note saves!)
  let lastSyncedVerseId = -1;
  createEffect(() => {
    const vid = props.activeVerseId;
    if (vid === lastSyncedVerseId) return;
    lastSyncedVerseId = vid;
    const existing = untrack(() => props.store[String(vid)] ?? null);
    if (existing && existing.text.trim()) {
      setDraft(existing.text);
      setEditing(!existing.confirmed);
    } else {
      setDraft('');
      setEditing(true);
    }
    setPendingSel(null);
    setNoteComposer(null);
    setActiveNoteId(null);
    setSelectedOrigIdx(null);
    setHoveredWordIdx(null);
    setViewMode('read');
  });

  let lastEditTick = untrack(() => props.editRequestTick ?? 0);
  createEffect(() => {
    const tick = props.editRequestTick ?? 0;
    if (tick === lastEditTick) return;
    lastEditTick = tick;
    const existing = untrack(() => currentEntry());
    setDraft(existing?.text ?? '');
    setEditing(true);
    setPendingSel(null);
    setNoteComposer(null);
    requestAnimationFrame(() => textareaRef?.focus());
  });

  const translatedList = createMemo(() =>
    Object.values(props.store)
      .filter((v) => v.text.trim().length > 0)
      .sort((a, b) => a.verseId - b.verseId)
  );

  const origTokens = createMemo<TokenView[]>(() => props.originalVerse?.tokens ?? []);
  const origPackCode = createMemo(() => props.originalVerse?.pack_code ?? 'N1904');
  const isOrigRtl = createMemo(() => props.originalVerse?.is_rtl ?? false);

  const confirmedText = createMemo(() => currentEntry()?.text ?? '');
  const segments = createMemo(() => tokenizeTranslation(confirmedText()));
  const wordSegments = createMemo(() => segments().filter((s) => s.kind === 'word'));

  const links = createMemo<TranslationWordLink[]>(() => currentEntry()?.links ?? []);
  const notes = createMemo<TranslationNote[]>(() => currentEntry()?.notes ?? []);

  // Map translation wordIdx -> linked original token indices
  const origIdxsForTransWord = createMemo(() => {
    const map = new Map<number, number[]>();
    for (const l of links()) {
      for (const wi of l.transWordIdxs) {
        const arr = map.get(wi) ?? [];
        if (!arr.includes(l.origTokenIdx)) arr.push(l.origTokenIdx);
        map.set(wi, arr);
      }
    }
    return map;
  });

  // Map origTokenIdx -> linked translation word indices
  const transWordsForOrigIdx = createMemo(() => {
    const map = new Map<number, number[]>();
    for (const l of links()) {
      map.set(l.origTokenIdx, l.transWordIdxs);
    }
    return map;
  });

  // Which translation word indices should highlight because the user hovered an original token in the Browse pane?
  const highlightedTransWordsFromBrowse = createMemo(() => {
    const set = new Set<number>();
    const hKey = props.hoveredOrigTokenKey;
    const ov = props.originalVerse;
    if (!hKey || !ov) return set;
    const [pCode, tidStr] = hKey.split(':');
    if (pCode !== ov.pack_code) return set;
    const tid = Number(tidStr);
    const idx = ov.tokens.findIndex((t) => t.token_id === tid);
    if (idx < 0) return set;
    const linked = transWordsForOrigIdx().get(idx);
    if (linked) {
      for (const wi of linked) set.add(wi);
    }
    return set;
  });

  // Which original token indices should highlight because the user hovered a word in their translation?
  const highlightedOrigIdxs = createMemo(() => {
    const set = new Set<number>();
    const wi = hoveredWordIdx();
    if (wi !== null) {
      for (const oi of origIdxsForTransWord().get(wi) ?? []) set.add(oi);
    }
    const sel = selectedOrigIdx();
    if (sel !== null) set.add(sel);
    return set;
  });

  // Push highlighted original token IDs back up to App so the Browse pane highlights them live!
  createEffect(() => {
    const ov = props.originalVerse;
    const wi = hoveredWordIdx();
    if (!ov || wi === null) {
      props.onHighlightLinkedOrigTokens([]);
      return;
    }
    const oIdxs = origIdxsForTransWord().get(wi) ?? [];
    const tids = oIdxs.map((i) => ov.tokens[i]?.token_id).filter((id): id is number => id !== undefined);
    props.onHighlightLinkedOrigTokens(tids);
  });

  function confirmAndSave() {
    const trimmed = draft().trim();
    if (!trimmed) {
      props.onDeleteVerse(props.activeVerseId);
      setEditing(true);
      return;
    }
    const prev = currentEntry();
    const textChanged = prev ? prev.text !== trimmed : true;
    const newSegCount = tokenizeTranslation(trimmed).filter((s) => s.kind === 'word').length;

    // Preserve valid word links & notes if text didn't shrink past them
    const keptLinks: TranslationWordLink[] = (prev?.links ?? [])
      .map((l) => ({
        ...l,
        transWordIdxs: l.transWordIdxs.filter((i) => i < newSegCount),
      }))
      .filter((l) => l.transWordIdxs.length > 0);

    const keptNotes: TranslationNote[] = textChanged
      ? (prev?.notes ?? []).filter(
          (n) => n.end <= trimmed.length && trimmed.slice(n.start, n.end) === n.quote
        )
      : prev?.notes ?? [];

    props.onSaveVerse({
      verseId: props.activeVerseId,
      reference: props.reference,
      text: trimmed,
      confirmed: true,
      updatedAt: Date.now(),
      links: keptLinks,
      notes: keptNotes,
    });
    setEditing(false);
    setPendingSel(null);
    setNoteComposer(null);
  }

  function seedFromGlosses() {
    const toks = origTokens();
    if (toks.length === 0) return;
    const seeded = toks
      .map((t) => (t.gloss || '').split(/[;,/]/)[0]?.trim())
      .filter(Boolean)
      .join(' ');
    if (seeded) {
      setDraft(seeded.charAt(0).toUpperCase() + seeded.slice(1));
      textareaRef?.focus();
    }
  }

  function toggleLinkWord(origIdx: number, wordIdx: number) {
    const entry = currentEntry();
    const tok = origTokens()[origIdx];
    if (!entry || !tok) return;

    const existing = entry.links.find((l) => l.origTokenIdx === origIdx);
    let nextLinks: TranslationWordLink[];
    if (existing) {
      const has = existing.transWordIdxs.includes(wordIdx);
      const nextIdxs = has
        ? existing.transWordIdxs.filter((i) => i !== wordIdx)
        : [...existing.transWordIdxs, wordIdx].sort((a, b) => a - b);
      if (nextIdxs.length === 0) {
        nextLinks = entry.links.filter((l) => l.origTokenIdx !== origIdx);
      } else {
        nextLinks = entry.links.map((l) =>
          l.origTokenIdx === origIdx ? { ...l, transWordIdxs: nextIdxs } : l
        );
      }
    } else {
      nextLinks = [
        ...entry.links,
        {
          id: `lnk-${origIdx}-${Date.now()}`,
          origTokenIdx: origIdx,
          origSurface: tok.surface,
          origLemma: tok.lemma,
          transWordIdxs: [wordIdx],
        },
      ];
    }
    props.onSaveVerse({ ...entry, links: nextLinks, updatedAt: Date.now() });
  }

  function autoLinkWords() {
    const entry = currentEntry();
    const toks = origTokens();
    const words = wordSegments();
    if (!entry || toks.length === 0 || words.length === 0) return;

    const usedWords = new Set<number>();
    const newLinks: TranslationWordLink[] = [];

    toks.forEach((tok, origIdx) => {
      const glossParts = (tok.gloss || '')
        .toLowerCase()
        .split(/[\s,;/()]+/)
        .map(normalizeEngWord)
        .filter((w) => w.length >= 2);
      if (glossParts.length === 0) return;

      const matched: number[] = [];
      for (const w of words) {
        if (usedWords.has(w.wordIdx)) continue;
        const nw = normalizeEngWord(w.text);
        if (nw.length >= 2 && glossParts.includes(nw)) {
          matched.push(w.wordIdx);
          usedWords.add(w.wordIdx);
          break;
        }
      }
      if (matched.length > 0) {
        newLinks.push({
          id: `lnk-${origIdx}-${Date.now()}`,
          origTokenIdx: origIdx,
          origSurface: tok.surface,
          origLemma: tok.lemma,
          transWordIdxs: matched,
        });
      }
    });

    props.onSaveVerse({ ...entry, links: newLinks, updatedAt: Date.now() });
  }

  function clearAllLinks() {
    const entry = currentEntry();
    if (!entry) return;
    props.onSaveVerse({ ...entry, links: [], updatedAt: Date.now() });
  }

  function handleConfirmedSelection() {
    if (editing() || viewMode() !== 'read') return;
    const root = confirmedTextRef;
    const card = cardRef;
    if (!root || !card) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setPendingSel(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const offsets = computeSelectionOffsets(root, range);
    if (!offsets) {
      setPendingSel(null);
      return;
    }
    const rawText = confirmedText();
    // Trim leading/trailing whitespace from selection cleanly
    let { start, end } = offsets;
    while (start < end && /\s/.test(rawText[start])) start++;
    while (end > start && /\s/.test(rawText[end - 1])) end--;
    const quote = rawText.slice(start, end);
    if (!quote) {
      setPendingSel(null);
      return;
    }
    const rect = range.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    setPendingSel({
      start,
      end,
      quote,
      x: Math.max(12, Math.min(cardRect.width - 170, rect.left - cardRect.left + rect.width / 2 - 72)),
      y: Math.max(4, rect.top - cardRect.top - 36),
    });
  }

  function openNewNoteFromSelection() {
    const sel = pendingSel();
    if (!sel) return;
    setNoteComposer({
      editId: null,
      start: sel.start,
      end: sel.end,
      quote: sel.quote,
      tag: 'lexical',
      body: '',
    });
    setPendingSel(null);
    try {
      window.getSelection()?.removeAllRanges();
    } catch {}
  }

  function saveNoteComposer() {
    const comp = noteComposer();
    const entry = currentEntry();
    if (!comp || !entry || !comp.body.trim()) return;
    let nextNotes: TranslationNote[];
    if (comp.editId) {
      nextNotes = entry.notes.map((n) =>
        n.id === comp.editId ? { ...n, tag: comp.tag, body: comp.body.trim(), updatedAt: Date.now() } : n
      );
      setActiveNoteId(comp.editId);
    } else {
      const id = `tn-${Date.now()}`;
      nextNotes = [
        ...entry.notes,
        {
          id,
          start: comp.start,
          end: comp.end,
          quote: comp.quote,
          tag: comp.tag,
          body: comp.body.trim(),
          updatedAt: Date.now(),
        },
      ].sort((a, b) => a.start - b.start);
      setActiveNoteId(id);
    }
    props.onSaveVerse({ ...entry, notes: nextNotes, updatedAt: Date.now() });
    setNoteComposer(null);
  }

  function deleteNote(noteId: string) {
    const entry = currentEntry();
    if (!entry) return;
    props.onSaveVerse({
      ...entry,
      notes: entry.notes.filter((n) => n.id !== noteId),
      updatedAt: Date.now(),
    });
    if (activeNoteId() === noteId) setActiveNoteId(null);
  }

  function closeCatalogPopover() {
    try {
      (catalogPopoverRef as any)?.hidePopover?.();
    } catch {}
  }

  function handleCatalogBeforeToggle(e: ToggleEvent) {
    const pop = catalogPopoverRef;
    if (!pop) return;
    if (CSS.supports('position-area: block-end')) return;

    if (e.newState !== 'open') {
      pop.style.position = '';
      pop.style.inset = '';
      pop.style.margin = '';
      pop.style.left = '';
      pop.style.top = '';
      return;
    }

    const anchor = catalogBtnRef;
    if (!anchor) return;
    const place = () => {
      const aRect = anchor.getBoundingClientRect();
      const pRect = pop.getBoundingClientRect();
      const pw = pRect.width > 0 ? pRect.width : Math.min(320, window.innerWidth - 16);
      const ph = pRect.height > 0 ? pRect.height : Math.min(360, window.innerHeight - 24);
      const left = Math.max(8, Math.min(window.innerWidth - pw - 8, aRect.right - pw));
      const fitsBelow = aRect.bottom + 6 + ph <= window.innerHeight - 8;
      const top = fitsBelow
        ? aRect.bottom + 6
        : Math.max(8, aRect.top - ph - 6);
      pop.style.position = 'fixed';
      pop.style.inset = 'auto';
      pop.style.margin = '0';
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
    };
    place();
    requestAnimationFrame(place);
  }

  function exportTranslation(fmt: 'md' | 'json') {
    exportTranslationFile(props.store, fmt);
  }

  // Find which annotation(s) cover a given segment [start, end]
  function noteForSegment(seg: TextSeg): TranslationNote | undefined {
    return notes().find((n) => seg.start < n.end && seg.end > n.start);
  }

  return (
    <div ref={cardRef} class={`trans-studio ${props.collapsed ? 'trans-studio-collapsed' : ''}`}>
      {/* STUDIO HEADER */}
      <div class="trans-studio-head">
        <div class="trans-head-left">
          <Feather size={14} class="trans-head-icon" />
          <span class="trans-head-title">My Translation</span>
          <Badge variant="outline">{props.reference}</Badge>
          <Show when={currentEntry()?.confirmed && !editing()}>
            <Badge variant="accent">Confirmed</Badge>
          </Show>
          <Show when={props.collapsed && currentEntry()?.text}>
            <span class="trans-collapsed-preview">{currentEntry()!.text}</span>
          </Show>
        </div>

        <div class="trans-head-actions">
          <Show when={props.onToggleReaderView}>
            <button
              type="button"
              class={`btn btn-xs ${props.isReaderView ? 'active' : ''}`}
              aria-pressed={props.isReaderView}
              onClick={() => props.onToggleReaderView?.()}
              title="View your translation front and centre with Greek/Hebrew context"
            >
              <BookOpen size={12} /> Mine
            </button>
          </Show>

          <button
            ref={catalogBtnRef}
            type="button"
            class="btn btn-xs trans-catalog-trigger"
            {...({ popovertarget: 'trans-catalog-popover' } as any)}
            title="Browse all your translated verses & export"
          >
            <BookMarked size={12} /> {translatedList().length}
          </button>
          <div
            ref={catalogPopoverRef}
            id="trans-catalog-popover"
            class="trans-catalog-popover"
            {...({ popover: 'auto' } as any)}
            onBeforeToggle={handleCatalogBeforeToggle as any}
          >
            <div class="dropdown-section-label">
              Your Translation ({translatedList().length} {translatedList().length === 1 ? 'verse' : 'verses'})
            </div>
            <Show
              when={translatedList().length > 0}
              fallback={
                <div class="pane-meta" style={{ padding: '6px 8px' }}>
                  Translate verses as you study—each confirmed verse appears here.
                </div>
              }
            >
              <For each={translatedList()}>
                {(item) => (
                  <button
                    type="button"
                    class={`dropdown-item ${item.verseId === props.activeVerseId ? 'active' : ''}`}
                    onClick={() => {
                      props.onJumpVerse(item.verseId);
                      closeCatalogPopover();
                    }}
                  >
                    <span class="dropdown-item-label">
                      {item.reference}
                      <Show when={item.notes.length > 0}>
                        {' '}· {item.notes.length} note{item.notes.length === 1 ? '' : 's'}
                      </Show>
                    </span>
                    <span class="dropdown-item-desc" style={{ 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }}>
                      {item.text}
                    </span>
                  </button>
                )}
              </For>
            </Show>
            <Show when={props.onToggleReaderView}>
              <div class="dropdown-divider" />
              <div style={{ padding: '2px 4px 4px' }}>
                <button
                  type="button"
                  class="btn btn-xs btn-primary"
                  style={{ width: '100%' }}
                  onClick={() => {
                    if (!props.isReaderView) props.onToggleReaderView?.();
                    closeCatalogPopover();
                  }}
                >
                  <BookOpen size={12} /> Open My Translation View
                </button>
              </div>
            </Show>
            <div class="dropdown-divider" />
            <div style={{ display: 'flex', gap: '4px', padding: '4px 6px' }}>
              <button
                type="button"
                class="btn btn-xs"
                style={{ flex: 1 }}
                onClick={() => {
                  exportTranslation('md');
                  closeCatalogPopover();
                }}
              >
                <Download size={11} /> Export .md
              </button>
              <button
                type="button"
                class="btn btn-xs"
                style={{ flex: 1 }}
                onClick={() => {
                  exportTranslation('json');
                  closeCatalogPopover();
                }}
              >
                JSON
              </button>
            </div>
            <Show when={isTauriDesktop()}>
              <div class="pane-meta" style={{ padding: '2px 8px 4px', 'font-size': '0.67rem' }}>
                Auto-synced to your Markdown Vault (My Translation.md)
              </div>
            </Show>
          </div>

          <button
            type="button"
            class="btn btn-xs btn-icon"
            onClick={props.onToggleCollapsed}
            title={props.collapsed ? 'Expand My Translation studio' : 'Collapse My Translation studio'}
            aria-label={props.collapsed ? 'Expand My Translation studio' : 'Collapse My Translation studio'}
          >
            <Show when={props.collapsed} fallback={<ChevronUp size={13} />}>
              <ChevronDown size={13} />
            </Show>
          </button>
          <button
            type="button"
            class="btn btn-xs btn-icon"
            onClick={props.onHide}
            title="Hide My Translation (re-open anytime from the top bar)"
            aria-label="Hide My Translation"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* STUDIO BODY */}
      <Show when={!props.collapsed}>
        <div class="trans-studio-body">
          {/* MODE A: DRAFTING / EDITING (Clean textarea, no annotation popups while writing!) */}
          <Show when={editing()}>
            <div class="trans-draft-wrap">
              <Show when={origTokens().length > 0}>
                <div class={`trans-orig-strip ${isOrigRtl() ? 'rtl' : ''}`}>
                  <For each={origTokens()}>
                    {(tok) => (
                      <button
                        type="button"
                        class="trans-orig-gloss-chip"
                        onPointerEnter={() => props.onHoverOrigToken(origPackCode(), tok.token_id)}
                        onClick={() => {
                          const g = (tok.gloss || '').split(/[;,/]/)[0]?.trim();
                          if (g) {
                            setDraft((prev) => (prev ? `${prev.trimEnd()} ${g}` : g));
                            textareaRef?.focus();
                          }
                        }}
                        title={`${tok.surface} (${tok.lemma}) — ${tok.gloss || tok.morph_code}. Click to insert gloss`}
                      >
                        <span class={isOrigRtl() ? 'text-heb' : 'text-grc'} style={{ 'font-size': isOrigRtl() ? '1rem' : '0.86rem', 'line-height': 1.2 }}>
                          {tok.surface}
                        </span>
                        <Show when={tok.gloss}>
                          <span class="trans-orig-chip-gloss">{tok.gloss.split(/[;,]/)[0]}</span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </Show>

              <textarea
                ref={textareaRef}
                class="trans-draft-input"
                rows={2}
                value={draft()}
                onInput={(e) => setDraft(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    confirmAndSave();
                  }
                }}
                placeholder={`Draft your own translation of ${props.reference}… (⌘Enter to Confirm & Save so you can link words & annotate)`}
              />

              <div class="trans-draft-footer">
                <div style={{ display: 'flex', gap: '6px', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
                  <button
                    type="button"
                    class="btn btn-xs btn-primary"
                    onClick={confirmAndSave}
                    disabled={!draft().trim()}
                  >
                    <Check size={12} /> Confirm &amp; Save
                  </button>
                  <Show when={!draft().trim() && origTokens().length > 0}>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={seedFromGlosses}
                      title="Fill a rough starting draft from the original Greek/Hebrew token glosses"
                    >
                      <Sparkles size={11} /> Seed from Glosses
                    </button>
                  </Show>
                  <Show when={currentEntry()?.confirmed}>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => {
                        setDraft(currentEntry()?.text ?? '');
                        setEditing(false);
                      }}
                    >
                      Cancel
                    </button>
                  </Show>
                </div>
                <span class="pane-meta">
                  Drafting mode — select/edit freely. Confirm to link words &amp; add notes.
                </span>
              </div>
            </div>
          </Show>

          {/* MODE B: CONFIRMED (Read & Select-to-Annotate | Link Words | My Interlinear) */}
          <Show when={!editing() && currentEntry()}>
            {(entry) => (
              <div class="trans-confirmed-wrap">
                {/* Floating "+ Add Note" selection pill (only in Confirmed Read mode!) */}
                <Show when={pendingSel()}>
                  {(sel) => (
                    <button
                      type="button"
                      class="trans-sel-pill"
                      style={{ left: `${sel().x}px`, top: `${sel().y}px` }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={openNewNoteFromSelection}
                    >
                      <MessageSquarePlus size={12} />
                      <span>Add Note</span>
                    </button>
                  )}
                </Show>

                <div class="trans-confirmed-toolbar">
                  <SegmentTabs
                    ariaLabel="Translation view mode"
                    value={viewMode()}
                    onChange={(m) => {
                      setViewMode(m);
                      setPendingSel(null);
                    }}
                    options={[
                      { value: 'read', label: 'Read & Annotate' },
                      {
                        value: 'link',
                        label: `Link Words${links().length > 0 ? ` (${links().length})` : ''}`,
                      },
                      { value: 'interlinear', label: 'My Interlinear' },
                    ]}
                  />
                  <div style={{ display: 'flex', gap: '5px', 'align-items': 'center' }}>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => {
                        setDraft(entry().text);
                        setEditing(true);
                        setPendingSel(null);
                        setNoteComposer(null);
                      }}
                      title="Return to drafting mode to edit wording"
                    >
                      <Pencil size={11} /> Edit
                    </button>
                  </div>
                </div>

                {/* SUB-VIEW 1: READ & SELECT-TO-ANNOTATE */}
                <Show when={viewMode() === 'read'}>
                  <div
                    ref={confirmedTextRef}
                    class="trans-confirmed-text select-text"
                    onMouseUp={handleConfirmedSelection}
                    onKeyUp={handleConfirmedSelection}
                  >
                    <For each={segments()}>
                      {(seg) => {
                        const linkedOrigs = () =>
                          seg.kind === 'word' ? origIdxsForTransWord().get(seg.wordIdx) ?? [] : [];
                        const isLinked = () => linkedOrigs().length > 0;
                        const isBrowseHighlighted = () =>
                          seg.kind === 'word' && highlightedTransWordsFromBrowse().has(seg.wordIdx);
                        const coveredNote = () => noteForSegment(seg);
                        const isActiveNote = () =>
                          coveredNote() !== undefined && coveredNote()!.id === activeNoteId();

                        return (
                          <span
                            class={[
                              seg.kind === 'word' ? 'trans-word' : '',
                              isLinked() ? 'trans-word-linked' : '',
                              isBrowseHighlighted() ? 'trans-word-cross-hl' : '',
                              coveredNote() ? 'trans-word-annotated' : '',
                              isActiveNote() ? 'trans-word-annotated-active' : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                            onPointerEnter={() => {
                              if (seg.kind !== 'word') return;
                              setHoveredWordIdx(seg.wordIdx);
                              const oIdxs = linkedOrigs();
                              if (oIdxs.length > 0) {
                                const firstTok = origTokens()[oIdxs[0]];
                                if (firstTok) props.onHoverOrigToken(origPackCode(), firstTok.token_id);
                              }
                            }}
                            onPointerLeave={() => {
                              if (seg.kind === 'word' && hoveredWordIdx() === seg.wordIdx) {
                                setHoveredWordIdx(null);
                              }
                            }}
                            onClick={() => {
                              const n = coveredNote();
                              if (n && (!window.getSelection() || window.getSelection()!.isCollapsed)) {
                                setActiveNoteId((cur) => (cur === n.id ? null : n.id));
                              }
                            }}
                            title={
                              isLinked()
                                ? `Linked to ${linkedOrigs()
                                    .map((i) => origTokens()[i]?.surface)
                                    .filter(Boolean)
                                    .join(' + ')}`
                                : coveredNote()
                                ? `[${coveredNote()!.tag}] ${coveredNote()!.body}`
                                : undefined
                            }
                          >
                            {seg.text}
                          </span>
                        );
                      }}
                    </For>
                  </div>

                  <div class="trans-hint-row">
                    <span class="pane-meta">
                      Highlight any phrase above to add a note · Hover linked words to inspect original {origPackCode()}
                    </span>
                  </div>

                  {/* INLINE NOTE COMPOSER */}
                  <Show when={noteComposer()}>
                    {(comp) => (
                      <div class="trans-note-composer">
                        <div class="trans-note-composer-head">
                          <span class="trans-note-quote">“{comp().quote}”</span>
                          <div class="trans-tag-row">
                            <For each={NOTE_TAGS}>
                              {(t) => (
                                <button
                                  type="button"
                                  class={`trans-tag-btn ${comp().tag === t.id ? 'active' : ''}`}
                                  onClick={() =>
                                    setNoteComposer((c) => (c ? { ...c, tag: t.id } : null))
                                  }
                                >
                                  {t.label}
                                </button>
                              )}
                            </For>
                          </div>
                        </div>
                        <textarea
                          class="trans-note-textarea"
                          rows={2}
                          value={comp().body}
                          onInput={(e) =>
                            setNoteComposer((c) => (c ? { ...c, body: e.currentTarget.value } : null))
                          }
                          onKeyDown={(e) => {
                            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                              e.preventDefault();
                              saveNoteComposer();
                            }
                          }}
                          placeholder="Why did you render this phrase this way? (Lexical nuance, syntax, manuscript variant…)"
                        />
                        <div style={{ display: 'flex', gap: '6px', 'justify-content': 'flex-end' }}>
                          <button type="button" class="btn btn-xs" onClick={() => setNoteComposer(null)}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            class="btn btn-xs btn-primary"
                            onClick={saveNoteComposer}
                            disabled={!comp().body.trim()}
                          >
                            Save Note
                          </button>
                        </div>
                      </div>
                    )}
                  </Show>

                  {/* ATTACHED SPAN ANNOTATIONS LIST */}
                  <Show when={notes().length > 0}>
                    <div class="trans-notes-list">
                      <For each={notes()}>
                        {(n) => (
                          <div
                            class={`trans-note-card ${activeNoteId() === n.id ? 'active' : ''}`}
                            onClick={() => setActiveNoteId(n.id)}
                          >
                            <div class="trans-note-card-head">
                              <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'min-width': 0 }}>
                                <Badge variant="soft">{n.tag}</Badge>
                                <span class="trans-note-quote">“{n.quote}”</span>
                              </div>
                              <div style={{ display: 'flex', gap: '3px' }}>
                                <button
                                  type="button"
                                  class="btn btn-xs btn-icon"
                                  title="Edit note"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setNoteComposer({
                                      editId: n.id,
                                      start: n.start,
                                      end: n.end,
                                      quote: n.quote,
                                      tag: n.tag,
                                      body: n.body,
                                    });
                                  }}
                                >
                                  <Pencil size={11} />
                                </button>
                                <button
                                  type="button"
                                  class="btn btn-xs btn-icon"
                                  title="Delete note"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    deleteNote(n.id);
                                  }}
                                >
                                  <Trash2 size={11} />
                                </button>
                              </div>
                            </div>
                            <div class="trans-note-body">{n.body}</div>
                          </div>
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>

                {/* SUB-VIEW 2: DYNAMIC INTERLINEAR WORD LINKER */}
                <Show when={viewMode() === 'link'}>
                  <div class="trans-linker-wrap">
                    <div class="trans-linker-bar">
                      <span class="pane-meta">
                        <Show
                          when={selectedOrigIdx() !== null}
                          fallback={`1. Click an original ${origPackCode()} word below, then click your translation word(s) to link them.`}
                        >
                          Linking{' '}
                          <strong class={isOrigRtl() ? 'text-heb' : 'text-grc'}>
                            {origTokens()[selectedOrigIdx()!]?.surface}
                          </strong>{' '}
                          — click one or more of your translation words below to toggle link.
                        </Show>
                      </span>
                      <div style={{ display: 'flex', gap: '5px' }}>
                        <button type="button" class="btn btn-xs" onClick={autoLinkWords} title="Auto-match words using token glosses">
                          <Sparkles size={11} /> Auto-Link
                        </button>
                        <Show when={links().length > 0}>
                          <button type="button" class="btn btn-xs" onClick={clearAllLinks} title="Remove all links for this verse">
                            <Unlink size={11} /> Clear
                          </button>
                        </Show>
                      </div>
                    </div>

                    <div class="trans-linker-label">Original ({origPackCode()})</div>
                    <div class={`trans-linker-chips ${isOrigRtl() ? 'rtl' : ''}`}>
                      <For each={origTokens()}>
                        {(tok, idx) => {
                          const linkedCount = () => transWordsForOrigIdx().get(idx())?.length ?? 0;
                          const isSelected = () => selectedOrigIdx() === idx();
                          const isHighlighted = () => highlightedOrigIdxs().has(idx());
                          return (
                            <button
                              type="button"
                              class={[
                                'trans-link-chip',
                                isSelected() ? 'selected' : '',
                                linkedCount() > 0 ? 'linked' : '',
                                isHighlighted() ? 'highlighted' : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              onPointerEnter={() => props.onHoverOrigToken(origPackCode(), tok.token_id)}
                              onClick={() => setSelectedOrigIdx((cur) => (cur === idx() ? null : idx()))}
                            >
                              <span class={isOrigRtl() ? 'text-heb' : 'text-grc'} style={{ 'font-size': isOrigRtl() ? '1.05rem' : '0.9rem', 'line-height': 1.2 }}>
                                {tok.surface}
                              </span>
                              <Show when={tok.gloss}>
                                <span class="trans-link-sub">{tok.gloss.split(/[;,]/)[0]}</span>
                              </Show>
                              <Show when={linkedCount() > 0}>
                                <span class="trans-link-badge">
                                  <Link2 size={9} /> {linkedCount()}
                                </span>
                              </Show>
                            </button>
                          );
                        }}
                      </For>
                    </div>

                    <div class="trans-linker-label">Your Translation Words</div>
                    <div class="trans-linker-chips">
                      <For each={wordSegments()}>
                        {(w) => {
                          const linkedOrigs = () => origIdxsForTransWord().get(w.wordIdx) ?? [];
                          const isLinkedToSelected = () =>
                            selectedOrigIdx() !== null && linkedOrigs().includes(selectedOrigIdx()!);
                          return (
                            <button
                              type="button"
                              class={[
                                'trans-link-chip trans-link-word-chip',
                                linkedOrigs().length > 0 ? 'linked' : '',
                                isLinkedToSelected() ? 'selected' : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              onPointerEnter={() => setHoveredWordIdx(w.wordIdx)}
                              onPointerLeave={() => setHoveredWordIdx(null)}
                              onClick={() => {
                                const oi = selectedOrigIdx();
                                if (oi !== null) {
                                  toggleLinkWord(oi, w.wordIdx);
                                } else if (linkedOrigs().length > 0) {
                                  setSelectedOrigIdx(linkedOrigs()[0]);
                                }
                              }}
                              title={
                                selectedOrigIdx() !== null
                                  ? `Click to ${isLinkedToSelected() ? 'unlink from' : 'link to'} ${origTokens()[selectedOrigIdx()!]?.surface}`
                                  : linkedOrigs().length > 0
                                  ? `Linked to ${linkedOrigs().map((i) => origTokens()[i]?.surface).join(', ')}`
                                  : 'Select an original token above first'
                              }
                            >
                              <span>{w.text}</span>
                              <Show when={linkedOrigs().length > 0}>
                                <span class={`trans-link-sub ${isOrigRtl() ? 'text-heb' : 'text-grc'}`}>
                                  {linkedOrigs()
                                    .map((i) => origTokens()[i]?.surface)
                                    .filter(Boolean)
                                    .join(' + ')}
                                </span>
                              </Show>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                </Show>

                {/* SUB-VIEW 3: MY CUSTOM INTERLINEAR STACK */}
                <Show when={viewMode() === 'interlinear'}>
                  <div class={`interlinear-row ${isOrigRtl() ? 'rtl' : ''}`} style={{ 'margin-top': '4px' }}>
                    <For each={origTokens()}>
                      {(tok, idx) => {
                        const myWords = () => {
                          const wIdxs = transWordsForOrigIdx().get(idx()) ?? [];
                          return wIdxs
                            .slice()
                            .sort((a, b) => a - b)
                            .map((wi) => wordSegments()[wi]?.text)
                            .filter(Boolean)
                            .join(' ');
                        };
                        return (
                          <div
                            class={`interlinear-card ${myWords() ? 'trans-il-linked' : ''}`}
                            onPointerEnter={() => props.onHoverOrigToken(origPackCode(), tok.token_id)}
                            onClick={() => {
                              setSelectedOrigIdx(idx());
                              setViewMode('link');
                            }}
                            title="Hover to inspect · Click to edit word link"
                          >
                            <span
                              class={`il-surface ${isOrigRtl() ? 'text-heb' : 'text-grc'} ${tok.morph_color}`}
                              style={{ 'font-size': isOrigRtl() ? '1.2rem' : '0.98rem', 'line-height': 1.3 }}
                            >
                              {tok.surface}
                            </span>
                            <Show when={tok.morph_code}>
                              <span class="il-morph">{tok.morph_code}</span>
                            </Show>
                            <span class={myWords() ? 'trans-il-myword' : 'il-gloss'}>
                              {myWords() || tok.gloss || '—'}
                            </span>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                  <Show when={links().length === 0}>
                    <div class="pane-meta" style={{ 'margin-top': '6px' }}>
                      Switch to <strong>Link Words</strong> (or click any card) to bind your translation phrases directly to each original word.
                    </div>
                  </Show>
                </Show>
              </div>
            )}
          </Show>
        </div>
      </Show>
    </div>
  );
}
