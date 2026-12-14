import { For, Show, createMemo, createSignal } from 'solid-js';
import { Download, Eye, EyeOff, Feather, Pencil, Plus } from 'lucide-solid';
import { Badge, SegmentTabs } from './ui';
import { exportTranslationFile, tokenizeTranslation } from './TranslationStudio';
import {
  formatTokenAfter,
  unpackVerseId,
  type ChapterView,
  type TokenView,
  type UserTranslationStore,
  type UserTranslationVerse,
  type VerseView,
} from '../types';

export interface MyTranslationViewProps {
  origChapter: ChapterView | null;
  store: UserTranslationStore;
  activeVerseId: number;
  hoveredOrigTokenKey: string | null;
  linkedOrigTokenIds: Set<number>;
  onSelectVerse: (verseId: number, openEditor?: boolean) => void;
  onJumpVerse: (verseId: number) => void;
  onHoverOrigToken: (packCode: string, tokenId: number) => void;
  onHighlightLinkedOrigTokens: (tokenIds: number[]) => void;
  onContextMenuToken: (e: MouseEvent, packCode: string, token: TokenView, verseText: string) => void;
}

export function MyTranslationView(props: MyTranslationViewProps) {
  const [scope, setScope] = createSignal<'chapter' | 'all'>('chapter');
  const [showSourceUnderTranslated, setShowSourceUnderTranslated] = createSignal(true);
  const [localHoveredWord, setLocalHoveredWord] = createSignal<{
    verseId: number;
    wordIdx: number;
  } | null>(null);

  const allTranslated = createMemo<UserTranslationVerse[]>(() =>
    Object.values(props.store)
      .filter((v) => v.text.trim().length > 0)
      .sort((a, b) => a.verseId - b.verseId)
  );

  const chapterTranslatedCount = createMemo(() => {
    const ch = props.origChapter;
    if (!ch) return 0;
    let count = 0;
    for (const vv of ch.verses) {
      if (props.store[String(vv.verse_id)]?.text.trim()) count++;
    }
    return count;
  });

  // Quick-jump chips when the current chapter has no translated verses yet
  const quickJumpPassages = createMemo(() => {
    const seen = new Set<string>();
    const out: UserTranslationVerse[] = [];
    for (const item of allTranslated()) {
      const { book, chapter } = unpackVerseId(item.verseId);
      const key = `${book}:${chapter}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= 6) break;
    }
    return out;
  });

  // Group all translated verses by book+chapter for the "All Translated" view
  const groupedTranslated = createMemo(() => {
    const groups: { key: string; title: string; items: UserTranslationVerse[] }[] = [];
    const byKey = new Map<string, { key: string; title: string; items: UserTranslationVerse[] }>();
    for (const item of allTranslated()) {
      const { book, chapter } = unpackVerseId(item.verseId);
      const key = `${book}:${chapter}`;
      let grp = byKey.get(key);
      if (!grp) {
        const title = item.reference.replace(/:\d+$/, '').trim() || `Book ${book} Ch ${chapter}`;
        grp = { key, title, items: [] };
        byKey.set(key, grp);
        groups.push(grp);
      }
      grp.items.push(item);
    }
    return groups;
  });

  function renderOrigTokens(
    vv: VerseView,
    linkedOrigSet?: () => Set<number>,
    onHoverChanged?: (packCode: string, tokenId: number) => void
  ) {
    const langCls = vv.language === 'heb' ? 'text-heb' : vv.language === 'grc' ? 'text-grc' : 'text-eng';
    return (
      <span class={langCls}>
        <For each={vv.tokens}>
          {(tok, idx) => {
            const isHovered = () => props.hoveredOrigTokenKey === `${vv.pack_code}:${tok.token_id}`;
            const isLinkedHl = () =>
              props.linkedOrigTokenIds.has(tok.token_id) || Boolean(linkedOrigSet && linkedOrigSet().has(idx()));
            return (
              <>
                <span
                  class={`tok ${tok.morph_color} ${isHovered() ? 'hovered' : ''} ${isLinkedHl() ? 'trans-linked-hl' : ''}`}
                  onPointerEnter={() => {
                    props.onHoverOrigToken(vv.pack_code, tok.token_id);
                    onHoverChanged?.(vv.pack_code, tok.token_id);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onHoverOrigToken(vv.pack_code, tok.token_id);
                    props.onSelectVerse(vv.verse_id, false);
                  }}
                  onContextMenu={(e) => props.onContextMenuToken(e, vv.pack_code, tok, vv.plain_text)}
                >
                  {tok.surface}
                </span>
                {formatTokenAfter(vv.language, tok.after)}
              </>
            );
          }}
        </For>
      </span>
    );
  }

  return (
    <div class="mytrans-view">
      {/* HEADER BAR */}
      <div class="mytrans-header">
        <div class="mytrans-header-left">
          <Feather size={14} class="trans-head-icon" />
          <span class="mytrans-title">
            <Show when={scope() === 'chapter' && props.origChapter} fallback="My Translation — All Verses">
              {(ch) => (
                <>
                  My Translation — {ch().book_name} {ch().chapter}
                </>
              )}
            </Show>
          </span>
          <Show when={scope() === 'chapter' && props.origChapter}>
            {(ch) => (
              <Badge variant={chapterTranslatedCount() > 0 ? 'accent' : 'outline'} mono>
                {chapterTranslatedCount()} / {ch().verses.length} translated
              </Badge>
            )}
          </Show>
          <Show when={scope() === 'all'}>
            <Badge variant="accent" mono>
              {allTranslated().length} {allTranslated().length === 1 ? 'verse' : 'verses'}
            </Badge>
          </Show>
        </div>

        <div class="mytrans-header-actions">
          <SegmentTabs
            ariaLabel="Translation reader scope"
            value={scope()}
            onChange={setScope}
            options={[
              { value: 'chapter', label: 'Chapter' },
              { value: 'all', label: `All Translated (${allTranslated().length})` },
            ]}
          />

          <Show when={scope() === 'chapter'}>
            <button
              type="button"
              class={`btn btn-xs ${showSourceUnderTranslated() ? 'active' : ''}`}
              aria-pressed={showSourceUnderTranslated()}
              onClick={() => setShowSourceUnderTranslated((v) => !v)}
              title="Toggle muted Greek/Hebrew source line underneath your translated verses"
            >
              <Show when={showSourceUnderTranslated()} fallback={<EyeOff size={12} />}>
                <Eye size={12} />
              </Show>
              <span>Source under mine</span>
            </button>
          </Show>

          <button
            type="button"
            class="btn btn-xs"
            onClick={() => exportTranslationFile(props.store, 'md')}
            disabled={allTranslated().length === 0}
            title="Export your translation to Markdown"
          >
            <Download size={12} /> Export .md
          </button>
        </div>
      </div>

      {/* SCOPE 1: CHAPTER VIEW (User translation front and centre + greyed-out Greek/Hebrew context) */}
      <Show when={scope() === 'chapter'}>
        <Show
          when={chapterTranslatedCount() === 0 && quickJumpPassages().length > 0}
        >
          <div class="mytrans-jump-strip">
            <span class="pane-meta">Your translated passages:</span>
            <div class="mytrans-jump-chips">
              <For each={quickJumpPassages()}>
                {(item) => (
                  <button
                    type="button"
                    class="example-chip"
                    onClick={() => props.onJumpVerse(item.verseId)}
                    title={item.text}
                  >
                    {item.reference}
                  </button>
                )}
              </For>
            </div>
          </div>
        </Show>

        <Show
          when={props.origChapter}
          fallback={
            <div class="pane-meta" style={{ padding: '16px 4px' }}>
              Loading original-language chapter context…
            </div>
          }
        >
          {(ch) => (
            <div class="mytrans-stream">
              <For each={ch().verses}>
                {(vv) => {
                  const vnum = unpackVerseId(vv.verse_id).verse;
                  const entry = () => {
                    const item = props.store[String(vv.verse_id)];
                    return item && item.text.trim().length > 0 ? item : null;
                  };
                  const isActive = () => props.activeVerseId === vv.verse_id;

                  return (
                    <Show
                      when={entry()}
                      fallback={
                        <div
                          data-verse-id={vv.verse_id}
                          class={`mytrans-verse-untranslated ${vv.is_rtl ? 'rtl' : ''} ${isActive() ? 'active' : ''}`}
                          onClick={() => props.onSelectVerse(vv.verse_id, true)}
                        >
                          <span class="mytrans-vnum-muted">{vnum}</span>
                          <div class={`mytrans-orig-line ${vv.is_rtl ? 'rtl' : ''}`}>
                            {renderOrigTokens(vv)}
                          </div>
                          <span class="mytrans-translate-cta">
                            <Plus size={11} /> Translate
                          </span>
                        </div>
                      }
                    >
                      {(tr) => {
                        const segs = createMemo(() => tokenizeTranslation(tr().text));
                        const origByTransWord = createMemo(() => {
                          const map = new Map<number, number[]>();
                          for (const l of tr().links) {
                            for (const wi of l.transWordIdxs) {
                              const arr = map.get(wi) ?? [];
                              if (!arr.includes(l.origTokenIdx)) arr.push(l.origTokenIdx);
                              map.set(wi, arr);
                            }
                          }
                          return map;
                        });
                        const transByOrigIdx = createMemo(() => {
                          const map = new Map<number, number[]>();
                          for (const l of tr().links) {
                            map.set(l.origTokenIdx, l.transWordIdxs);
                          }
                          return map;
                        });

                        const hoveredOrigSet = createMemo(() => {
                          const set = new Set<number>();
                          const lw = localHoveredWord();
                          if (lw && lw.verseId === vv.verse_id) {
                            for (const oi of origByTransWord().get(lw.wordIdx) ?? []) set.add(oi);
                          }
                          return set;
                        });

                        const highlightedTransFromOrig = createMemo(() => {
                          const set = new Set<number>();
                          const hKey = props.hoveredOrigTokenKey;
                          if (!hKey) return set;
                          const [pCode, tidStr] = hKey.split(':');
                          if (pCode !== vv.pack_code) return set;
                          const tid = Number(tidStr);
                          const oIdx = vv.tokens.findIndex((t) => t.token_id === tid);
                          if (oIdx < 0) return set;
                          for (const wi of transByOrigIdx().get(oIdx) ?? []) set.add(wi);
                          return set;
                        });

                        return (
                          <div
                            data-verse-id={vv.verse_id}
                            class={`mytrans-verse-translated ${isActive() ? 'active' : ''}`}
                            onClick={() => props.onSelectVerse(vv.verse_id, false)}
                          >
                            <div class="mytrans-verse-head">
                              <div style={{ display: 'flex', 'align-items': 'center', gap: '7px' }}>
                                <span class="mytrans-vnum">{vnum}</span>
                                <span class="result-ref">{tr().reference}</span>
                                <Show when={!tr().confirmed}>
                                  <Badge variant="outline">Draft</Badge>
                                </Show>
                                <Show when={tr().notes.length > 0}>
                                  <Badge variant="soft">
                                    {tr().notes.length} note{tr().notes.length === 1 ? '' : 's'}
                                  </Badge>
                                </Show>
                              </div>
                              <button
                                type="button"
                                class="btn btn-xs mytrans-edit-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  props.onSelectVerse(vv.verse_id, true);
                                }}
                                title="Edit this verse in My Translation studio"
                              >
                                <Pencil size={11} /> Edit
                              </button>
                            </div>

                            <div class="mytrans-trans-text select-text">
                              <For each={segs()}>
                                {(seg) => {
                                  const linkedOrigs = () =>
                                    seg.kind === 'word' ? origByTransWord().get(seg.wordIdx) ?? [] : [];
                                  const isLinked = () => linkedOrigs().length > 0;
                                  const note = () =>
                                    tr().notes.find((n) => seg.start < n.end && seg.end > n.start);
                                  const isCrossHl = () =>
                                    seg.kind === 'word' && highlightedTransFromOrig().has(seg.wordIdx);
                                  return (
                                    <span
                                      class={[
                                        seg.kind === 'word' ? 'trans-word' : '',
                                        isLinked() ? 'trans-word-linked' : '',
                                        isCrossHl() ? 'trans-word-cross-hl' : '',
                                        note() ? 'trans-word-annotated' : '',
                                      ]
                                        .filter(Boolean)
                                        .join(' ')}
                                      onPointerEnter={() => {
                                        if (seg.kind !== 'word') return;
                                        setLocalHoveredWord({ verseId: vv.verse_id, wordIdx: seg.wordIdx });
                                        const oIdxs = linkedOrigs();
                                        const tids = oIdxs
                                          .map((i) => vv.tokens[i]?.token_id)
                                          .filter((id): id is number => id !== undefined);
                                        props.onHighlightLinkedOrigTokens(tids);
                                        if (tids.length > 0) {
                                          props.onHoverOrigToken(vv.pack_code, tids[0]);
                                        }
                                      }}
                                      onPointerLeave={() => {
                                        const lw = localHoveredWord();
                                        if (lw && lw.verseId === vv.verse_id && lw.wordIdx === seg.wordIdx) {
                                          setLocalHoveredWord(null);
                                          props.onHighlightLinkedOrigTokens([]);
                                        }
                                      }}
                                      title={
                                        isLinked()
                                          ? `Linked to ${linkedOrigs()
                                              .map((i) => vv.tokens[i]?.surface)
                                              .filter(Boolean)
                                              .join(' + ')}`
                                          : note()
                                          ? `[${note()!.tag}] ${note()!.body}`
                                          : undefined
                                      }
                                    >
                                      {seg.text}
                                    </span>
                                  );
                                }}
                              </For>
                            </div>

                            <Show when={showSourceUnderTranslated()}>
                              <div class={`mytrans-orig-line mytrans-orig-under ${vv.is_rtl ? 'rtl' : ''}`}>
                                <span class="mytrans-orig-tag">{vv.pack_code}</span>
                                {renderOrigTokens(vv, hoveredOrigSet)}
                              </div>
                            </Show>
                          </div>
                        );
                      }}
                    </Show>
                  );
                }}
              </For>
            </div>
          )}
        </Show>
      </Show>

      {/* SCOPE 2: ALL TRANSLATED VERSES GROUPED BY BOOK & CHAPTER */}
      <Show when={scope() === 'all'}>
        <Show
          when={groupedTranslated().length > 0}
          fallback={
            <div class="mytrans-empty">
              <Feather size={20} style={{ color: 'var(--muted-foreground)' }} />
              <div class="empty-state-title">No translated verses yet</div>
              <div class="empty-state-desc">
                Switch back to <strong>Chapter</strong> or click any verse in the studio above to draft your own translation.
              </div>
              <button type="button" class="btn btn-xs btn-primary" onClick={() => setScope('chapter')}>
                View Current Chapter
              </button>
            </div>
          }
        >
          <div class="mytrans-all-list">
            <For each={groupedTranslated()}>
              {(grp) => (
                <section class="mytrans-all-group">
                  <div class="mytrans-all-group-head">
                    <span class="pill-label">{grp.title}</span>
                    <span class="pane-meta">
                      {grp.items.length} {grp.items.length === 1 ? 'verse' : 'verses'}
                    </span>
                  </div>
                  <For each={grp.items}>
                    {(item) => (
                      <button
                        type="button"
                        class={`mytrans-all-card ${item.verseId === props.activeVerseId ? 'active' : ''}`}
                        onClick={() => {
                          setScope('chapter');
                          props.onJumpVerse(item.verseId);
                        }}
                      >
                        <div class="mytrans-all-card-head">
                          <span class="result-ref">{item.reference}</span>
                          <div style={{ display: 'flex', gap: '5px', 'align-items': 'center' }}>
                            <Show when={!item.confirmed}>
                              <Badge variant="outline">Draft</Badge>
                            </Show>
                            <Show when={item.notes.length > 0}>
                              <Badge variant="soft">
                                {item.notes.length} note{item.notes.length === 1 ? '' : 's'}
                              </Badge>
                            </Show>
                          </div>
                        </div>
                        <div class="mytrans-trans-text">{item.text}</div>
                        <Show when={item.notes.length > 0}>
                          <div class="mytrans-all-notes-summary">
                            {item.notes.map((n) => `[${n.tag}] “${n.quote}”`).join(' · ')}
                          </div>
                        </Show>
                      </button>
                    )}
                  </For>
                </section>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}
