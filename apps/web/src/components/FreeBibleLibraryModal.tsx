import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import { BookOpen, Check, Database, Download, Globe, Plus, RefreshCw, Trash2 } from 'lucide-solid';
import { ModalDialog } from './ModalDialog';
import { Badge, SegmentTabs } from './ui';
import {
  RECOMMENDED_FREE_TRANSLATIONS,
  clearFreeBibleCache,
  fetchAvailableCommentaries,
  fetchAvailableTranslations,
  getFreeBibleCacheStats,
  prefetchBookOffline,
  type FreeBibleCommentaryMeta,
  type FreeBibleTranslationMeta,
  type PinnedFreeTranslation,
} from '../worker/freeBibleApi';
import { chaptersInBook, unpackVerseId, type BookMeta } from '../types';

interface FreeBibleLibraryModalProps {
  open: boolean;
  onClose: () => void;
  books: BookMeta[];
  activeVerseId: number;
  pinnedTranslations: PinnedFreeTranslation[];
  onToggleTranslation: (tr: PinnedFreeTranslation) => void;
  pinnedCommentaries: string[];
  onToggleCommentary: (id: string) => void;
}

export function FreeBibleLibraryModal(props: FreeBibleLibraryModalProps) {
  const [tab, setTab] = createSignal<'translations' | 'commentaries'>('translations');
  const [translations, setTranslations] = createSignal<FreeBibleTranslationMeta[]>([]);
  const [commentaries, setCommentaries] = createSignal<FreeBibleCommentaryMeta[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [errorMsg, setErrorMsg] = createSignal('');
  const [query, setQuery] = createSignal('');
  const [langFilter, setLangFilter] = createSignal<'all' | 'eng'>('eng');
  const [cacheStats, setCacheStats] = createSignal<{ entries: number; approxKb: number }>({
    entries: 0,
    approxKb: 0,
  });
  const [prefetchMsg, setPrefetchMsg] = createSignal('');

  async function refreshCacheStats() {
    setCacheStats(await getFreeBibleCacheStats());
  }

  async function loadCatalogs() {
    setLoading(true);
    setErrorMsg('');
    try {
      const [trRes, comRes] = await Promise.all([
        fetchAvailableTranslations(),
        fetchAvailableCommentaries(),
      ]);
      setTranslations(trRes.translations);
      setCommentaries(comRes.commentaries);
      await refreshCacheStats();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Could not load catalog (${err.message}). Previously cached chapters still work offline.`
          : 'Could not load catalog.'
      );
    } finally {
      setLoading(false);
    }
  }

  createEffect(() => {
    if (props.open) {
      if (translations().length === 0 || commentaries().length === 0) {
        void loadCatalogs();
      } else {
        void refreshCacheStats();
      }
    }
  });

  const pinnedTrIds = createMemo(() => new Set(props.pinnedTranslations.map((t) => t.id)));
  const pinnedComIds = createMemo(() => new Set(props.pinnedCommentaries));

  const filteredTranslations = createMemo(() => {
    const q = query().trim().toLowerCase();
    const lf = langFilter();
    return translations()
      .filter((t) => {
        if (lf === 'eng' && t.language !== 'eng') return false;
        if (!q) return true;
        return (
          t.id.toLowerCase().includes(q) ||
          (t.shortName || '').toLowerCase().includes(q) ||
          (t.name || '').toLowerCase().includes(q) ||
          (t.englishName || '').toLowerCase().includes(q) ||
          (t.languageName || '').toLowerCase().includes(q) ||
          (t.languageEnglishName || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 120);
  });

  const filteredCommentaries = createMemo(() => {
    const q = query().trim().toLowerCase();
    return commentaries().filter((c) => {
      if (!q) return true;
      return (
        c.id.toLowerCase().includes(q) ||
        (c.name || '').toLowerCase().includes(q) ||
        (c.englishName || '').toLowerCase().includes(q)
      );
    });
  });

  const currentBookMeta = createMemo(() => {
    const { book } = unpackVerseId(props.activeVerseId);
    const meta = props.books.find((b) => b.id === book);
    return {
      usfm: meta?.usfm ?? 'JHN',
      name: meta?.name ?? 'John',
      chapters: chaptersInBook(book),
    };
  });

  async function handlePrefetchBook(tr: PinnedFreeTranslation) {
    const bk = currentBookMeta();
    setPrefetchMsg(`Caching ${tr.shortName} ${bk.name} (0/${bk.chapters})…`);
    await prefetchBookOffline(tr, bk.usfm, bk.chapters, (done, total) => {
      setPrefetchMsg(`Caching ${tr.shortName} ${bk.name} (${done}/${total} chapters)…`);
    });
    await refreshCacheStats();
    setPrefetchMsg(`Cached all ${bk.chapters} chapters of ${bk.name} (${tr.shortName}) offline in IndexedDB!`);
  }

  async function handleClearCache() {
    await clearFreeBibleCache();
    await refreshCacheStats();
    setPrefetchMsg('Cleared local Free Use Bible API cache.');
  }

  return (
    <ModalDialog
      open={props.open}
      title="Free Use Bible API Library (1,518 Translations & 26 Commentaries)"
      subtitle="Powered by bible.helloao.org · Every fetched chapter & commentary is cached permanently offline in IndexedDB + Cloudflare Edge."
      wide
      onClose={props.onClose}
    >
      <div class="fbl-shell">
        <div class="fbl-toolbar">
          <SegmentTabs
            ariaLabel="Library section"
            value={tab()}
            onChange={(v) => setTab(v as 'translations' | 'commentaries')}
            options={[
              { value: 'translations', label: `Translations (${translations().length || 1518})` },
              { value: 'commentaries', label: `Commentaries (${commentaries().length || 26})` },
            ]}
          />

          <div class="fbl-cache-pill">
            <Database size={12} />
            <span>
              {cacheStats().entries} cached offline ({cacheStats().approxKb} KB)
            </span>
            <button
              type="button"
              class="btn btn-xs btn-ghost"
              title="Clear local IndexedDB cache"
              onClick={() => void handleClearCache()}
            >
              <Trash2 size={11} />
            </button>
          </div>
        </div>

        <Show when={errorMsg()}>
          <div class="fbl-banner fbl-banner-warn">{errorMsg()}</div>
        </Show>
        <Show when={prefetchMsg()}>
          <div class="fbl-banner fbl-banner-ok" role="status">
            {prefetchMsg()}
          </div>
        </Show>

        {/* TRANSLATIONS TAB */}
        <Show when={tab() === 'translations'}>
          <div class="fbl-section-label">Quick-Pin Scholarly &amp; Classic English Translations</div>
          <div class="fbl-quick-row">
            <For each={RECOMMENDED_FREE_TRANSLATIONS}>
              {(tr) => {
                const active = () => pinnedTrIds().has(tr.id);
                return (
                  <button
                    type="button"
                    class={`btn btn-xs ${active() ? 'btn-primary' : ''}`}
                    onClick={() => props.onToggleTranslation(tr)}
                    title={tr.name}
                  >
                    {active() ? <Check size={11} /> : <Plus size={11} />}
                    {tr.shortName}
                  </button>
                );
              }}
            </For>
          </div>

          <Show when={props.pinnedTranslations.length > 0}>
            <div class="fbl-pinned-box">
              <div class="fbl-section-label">
                Pinned in Parallel View &amp; Versions Tab ({props.pinnedTranslations.length})
              </div>
              <div class="fbl-pinned-list">
                <For each={props.pinnedTranslations}>
                  {(tr) => (
                    <div class="fbl-pinned-row">
                      <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                        <Badge variant="accent" mono>{tr.shortName}</Badge>
                        <span>{tr.name}</span>
                      </div>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          class="btn btn-xs"
                          onClick={() => void handlePrefetchBook(tr)}
                          title={`Download & cache every chapter of ${currentBookMeta().name} offline`}
                        >
                          <Download size={11} /> Cache {currentBookMeta().usfm} Offline
                        </button>
                        <button
                          type="button"
                          class="btn btn-xs btn-ghost"
                          onClick={() => props.onToggleTranslation(tr)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            </div>
          </Show>

          <div class="fbl-search-bar">
            <input
              type="search"
              class="search-input"
              style={{ flex: 1 }}
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              placeholder="Search 1,518 translations across 1,169 languages (e.g., LEB, Luther, Reina-Valera, Swahili, Greek, Latin)…"
            />
            <SegmentTabs
              ariaLabel="Language filter"
              value={langFilter()}
              onChange={(v) => setLangFilter(v as 'all' | 'eng')}
              options={[
                { value: 'eng', label: 'English (53)' },
                { value: 'all', label: 'All Languages' },
              ]}
            />
            <button
              type="button"
              class="btn btn-xs"
              onClick={() => void loadCatalogs()}
              disabled={loading()}
            >
              <RefreshCw size={12} />
            </button>
          </div>

          <div class="fbl-list">
            <Show
              when={!loading() || translations().length > 0}
              fallback={<div class="pane-meta">Loading 1,518 free Bible translations…</div>}
            >
              <For each={filteredTranslations()}>
                {(tr) => {
                  const isPinned = () => pinnedTrIds().has(tr.id);
                  const pinnedObj: PinnedFreeTranslation = {
                    id: tr.id,
                    shortName: tr.shortName || tr.id.toUpperCase(),
                    name: tr.englishName || tr.name,
                    language: tr.language,
                    isRtl: tr.textDirection === 'rtl',
                  };
                  return (
                    <div class="fbl-item">
                      <div class="fbl-item-main">
                        <div class="fbl-item-head">
                          <Badge variant="outline" mono>{tr.shortName || tr.id}</Badge>
                          <strong>{tr.englishName || tr.name}</strong>
                          <span class="pane-meta">
                            <Globe size={10} /> {tr.languageEnglishName || tr.languageName || tr.language}
                          </span>
                        </div>
                        <div class="pane-meta">
                          ID: <code>{tr.id}</code> · {tr.numberOfBooks ?? '?'} books ·{' '}
                          {tr.totalNumberOfChapters ?? '?'} chapters
                        </div>
                      </div>
                      <button
                        type="button"
                        class={`btn btn-xs ${isPinned() ? 'btn-primary' : ''}`}
                        onClick={() => props.onToggleTranslation(pinnedObj)}
                      >
                        {isPinned() ? <Check size={12} /> : <Plus size={12} />}
                        {isPinned() ? 'Pinned' : 'Add Parallel'}
                      </button>
                    </div>
                  );
                }}
              </For>
            </Show>
          </div>
        </Show>

        {/* COMMENTARIES TAB */}
        <Show when={tab() === 'commentaries'}>
          <div class="fbl-search-bar">
            <input
              type="search"
              class="search-input"
              style={{ flex: 1 }}
              value={query()}
              onInput={(e) => setQuery(e.currentTarget.value)}
              placeholder="Filter 26 free commentaries (Keil & Delitzsch, Tyndale, Calvin, Catena Aurea, Lightfoot, Gill, Tischendorf)…"
            />
          </div>
          <div class="pane-meta" style={{ 'margin-bottom': '6px' }}>
            Enabled commentaries load automatically in the <strong>Fathers / Commentaries</strong> tab
            of the Analysis Pane and cache offline as you read.
          </div>
          <div class="fbl-list">
            <For each={filteredCommentaries()}>
              {(c) => {
                const enabled = () => pinnedComIds().has(c.id);
                return (
                  <div class="fbl-item">
                    <div class="fbl-item-main">
                      <div class="fbl-item-head">
                        <BookOpen size={13} />
                        <strong>{c.name}</strong>
                      </div>
                      <div class="pane-meta">
                        <code>{c.id}</code> · {c.numberOfBooks ?? '?'} books ·{' '}
                        {c.totalNumberOfChapters ?? '?'} chapters
                      </div>
                    </div>
                    <button
                      type="button"
                      class={`btn btn-xs ${enabled() ? 'btn-primary' : ''}`}
                      onClick={() => props.onToggleCommentary(c.id)}
                    >
                      {enabled() ? <Check size={12} /> : <Plus size={12} />}
                      {enabled() ? 'Active' : 'Enable'}
                    </button>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </ModalDialog>
  );
}
