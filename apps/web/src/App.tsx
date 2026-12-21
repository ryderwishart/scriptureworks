import { For, Show, batch, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import {
  BookCopy,
  Bookmark,
  ChevronDown,
  CloudDownload,
  Columns2,
  Columns3,
  Feather,
  FileText,
  GitCompare,
  Globe,
  GraduationCap,
  History,
  Layers,
  ListFilter,
  MapPin,
  Network,
  Palette,
  PanelLeft,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  ScrollText,
  Search,
  Share2,
  Sparkles,
  SplitSquareVertical,
  SunMoon,
  Type,
  Wrench,
  X,
  Zap,
} from 'lucide-solid';
import { AnalysisPane } from './components/AnalysisPane';
import { BiblicalAtlas } from './components/BiblicalAtlas';
import { BookChapterPicker } from './components/BookChapterPicker';
import { ManuscriptViewer } from './components/ManuscriptViewer';
import { PassageMapWidget } from './components/PassageMapWidget';
import { buildHgIndexes, matchVerseTokensToPlaces } from './lib/historyGlobe';
import {
  CREATOR_URL,
  ReviewNudgeBanner,
  dismissReviewNudgeForever,
  recordStudyAction,
  recordStudySession,
  snoozeReviewNudge,
} from './components/ShareReviewModal';
import { SmartAutocomplete } from './components/SmartAutocomplete';
import { SyntaxViewer } from './components/SyntaxViewer';
import { ToolModals } from './components/ToolModals';
import { MyTranslationView } from './components/MyTranslationView';
import { TranslationStudio, buildTranslationMarkdown } from './components/TranslationStudio';
import { VersionSelect } from './components/VersionSelect';
import { Badge, EmptyState, Kbd, SegmentTabs } from './components/ui';
import {
  engineClient,
  isTauriDesktop,
  isTauriMacOS,
  subscribeMenuEvents,
  subscribeVerseSync,
  type LoadProgress,
} from './worker/client';
import {
  applyUpdateAndRestart,
  checkForUpdates,
  confirmOtaBoot,
  dismissUpdateBanner,
  getUpdateState,
  startLiveUpdateMonitor,
  subscribeUpdateState,
  updateLabel,
} from './worker/updaterClient';
import {
  fetchFreeTranslationParallelVerses,
  loadPinnedCommentaryIds,
  loadPinnedFreeTranslations,
  savePinnedCommentaryIds,
  savePinnedFreeTranslations,
  type FreeBibleFootnote,
  type PinnedFreeTranslation,
} from './worker/freeBibleApi';
import {
  chaptersInBook,
  formatTokenAfter,
  packVerseId,
  unpackVerseId,
  type ActiveModal,
  type AnalysisTab,
  type AutocompleteItem,
  type AutocompleteResponse,
  type BookMeta,
  type BrowseMode,
  type ChapterView,
  type CollationWitnessView,
  type DisplayOptions,
  type GsePreset,
  type HistoryGlobeArticlesPack,
  type HistoryGlobeDataPack,
  type NlPlan,
  type PackManifest,
  type PerfMetric,
  type SearchResult,
  type SynopsisPericope,
  type TokenAnalysis,
  type TokenView,
  type UpdateStatus,
  type UserTranslationStore,
  type UserTranslationVerse,
  type VerseHubData,
  type VerseSyntax,
  type VerseView,
} from './types';

interface PassageTab {
  id: string;
  label: string;
  verseId: number;
  version: string;
}

const FONT_SCALES = [
  { id: 'small', label: 'A−', px: '14px', title: 'Text Size: Small (14px)' },
  { id: 'default', label: 'A', px: null, title: 'Text Size: Default (16px)' },
  { id: 'large', label: 'A+', px: '18px', title: 'Text Size: Large (18px)' },
  { id: 'extra-large', label: 'A++', px: '20px', title: 'Text Size: Extra Large (20px)' },
] as const;

function toggleColorScheme() {
  const meta = document.querySelector('meta[name="color-scheme"]') as HTMLMetaElement | null;
  if (!meta) return;
  const sysDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem('color-scheme');
  } catch {}
  const currentRendered = stored === 'dark' || stored === 'light' ? stored : sysDark ? 'dark' : 'light';
  const target = currentRendered === 'dark' ? 'light' : 'dark';
  const sysCurrent = sysDark ? 'dark' : 'light';
  try {
    if (target === sysCurrent) {
      localStorage.removeItem('color-scheme');
      meta.content = 'light dark';
    } else {
      localStorage.setItem('color-scheme', target);
      meta.content = target;
    }
  } catch {
    meta.content = target;
  }
}

export function App() {
  const urlParams = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
  const popoutKind = urlParams.get('popout') as null | 'manuscripts' | 'syntax' | 'atlas';
  const initialPopoutVerse = Number(urlParams.get('verse')) || packVerseId(43, 3, 16);

  const [ready, setReady] = createSignal(false);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [progress, setProgress] = createSignal<LoadProgress>({
    tier: 'core',
    loaded: 0,
    total: 7,
    code: '',
    title: isTauriDesktop() ? 'Initializing native Rust engine…' : 'Initializing Rust WASM engine…',
  });
  const [bgTotal, setBgTotal] = createSignal(0);
  const [bootMs, setBootMs] = createSignal(0);
  const [perfLog, setPerfLog] = createSignal<PerfMetric[]>([]);
  const [fontScaleIdx, setFontScaleIdx] = createSignal(1);

  const [textPacks, setTextPacks] = createSignal<PackManifest[]>([]);
  const [allManifests, setAllManifests] = createSignal<PackManifest[]>([]);
  const [books, setBooks] = createSignal<BookMeta[]>([]);
  const [gsePresets, setGsePresets] = createSignal<GsePreset[]>([]);
  const [synopsisCatalog, setSynopsisCatalog] = createSignal<SynopsisPericope[]>([]);

  const [passageTabs, setPassageTabs] = createSignal<PassageTab[]>([
    { id: 't1', label: 'JHN 3:16', verseId: packVerseId(43, 3, 16), version: 'N1904' },
    { id: 't2', label: 'GEN 1:1', verseId: packVerseId(1, 1, 1), version: 'WLC' },
    { id: 't3', label: 'ROM 8:1', verseId: packVerseId(45, 8, 1), version: 'N1904' },
  ]);
  const [activeTabId, setActiveTabId] = createSignal('t1');

  const [searchVersion, setSearchVersion] = createSignal('N1904');
  const [displayVersions, setDisplayVersions] = createSignal<string[]>(['N1904', 'BSB', 'WEB', 'KJV']);
  const [activeVerseId, setActiveVerseId] = createSignal<number>(initialPopoutVerse);
  const [browseMode, setBrowseMode] = createSignal<BrowseMode>('multi');
  const [fourColumn, setFourColumn] = createSignal(false);
  const [showSearchRail, setShowSearchRail] = createSignal(false);
  const [showReviewNudge, setShowReviewNudge] = createSignal(false);
  const [openMenu, setOpenMenu] = createSignal<
    null | 'versions' | 'tools' | 'view' | 'smart' | 'search-ver' | 'book-picker'
  >(null);
  const [acResponse, setAcResponse] = createSignal<AutocompleteResponse | null>(null);
  const [acHighlight, setAcHighlight] = createSignal<number>(-1);
  const [nlPlan, setNlPlan] = createSignal<NlPlan | null>(null);
  const [fatherAuthorOverride, setFatherAuthorOverride] = createSignal<string | null>(null);
  const [morphColors, setMorphColors] = createSignal(false);
  const [activeModal, setActiveModal] = createSignal<ActiveModal>(null);
  const [atlasPlaceQuery, setAtlasPlaceQuery] = createSignal<string | null>(null);
  const [atlasInitialTab, setAtlasInitialTab] = createSignal<'place' | 'article' | 'ancient' | 'tours' | 'timeline' | null>(null);
  const [atlasInitialMode, setAtlasInitialMode] = createSignal<'3d' | 'offline' | 'online' | null>(null);
  const [thematicsInitialView, setThematicsInitialView] = createSignal<'formations' | 'neighborhood' | null>(null);
  const [thematicsSeedLemma, setThematicsSeedLemma] = createSignal<string | null>(null);
  const [hgData, setHgData] = createSignal<HistoryGlobeDataPack | null>(null);
  const [hgArticles, setHgArticles] = createSignal<HistoryGlobeArticlesPack | null>(null);
  const hgIndexes = createMemo(() => {
    const d = hgData();
    return d ? buildHgIndexes(d) : null;
  });
  const [hoveredPlaceId, setHoveredPlaceId] = createSignal<string | null>(null);
  const [focusedPlaceId, setFocusedPlaceId] = createSignal<string | null>(null);

  let prevChapterKey = '';
  createEffect(() => {
    const u = unpackVerseId(activeVerseId());
    const key = `${u.book}:${u.chapter}`;
    if (prevChapterKey && prevChapterKey !== key) {
      setFocusedPlaceId(null);
    }
    prevChapterKey = key;
  });

  const [displayOpts, setDisplayOpts] = createSignal<DisplayOptions>({
    show_hebrew_vowels: true,
    show_hebrew_cantillation: false,
    show_greek_accents: true,
    diff_against_first: true,
  });

  const [cmdInput, setCmdInput] = createSignal('');
  const [statusMsg, setStatusMsg] = createSignal('Esc → Command Line · ⌘K → Quick Finder · Shift → Freeze Analysis');
  const [limitLabel, setLimitLabel] = createSignal<string | null>(null);
  const [limitBooks, setLimitBooks] = createSignal<number[] | null>(null);
  const [searchResult, setSearchResult] = createSignal<SearchResult | null>(null);
  const [checkedHits, setCheckedHits] = createSignal<Set<number>>(new Set());
  const [history, setHistory] = createSignal<string[]>([
    '.agapaw kosmos',
    '.pisteuw@vpa*',
    '.br) )lhym',
    '.faith works;4',
    "'son of man",
    'jn 3:16',
    'gen 1:1',
  ]);
  const [showHistory, setShowHistory] = createSignal(false);

  const [chapterView, setChapterView] = createSignal<ChapterView | null>(null);
  const [origChapterView, setOrigChapterView] = createSignal<ChapterView | null>(null);
  const [transEditTick, setTransEditTick] = createSignal(0);
  const [parallelVerses, setParallelVerses] = createSignal<VerseView[]>([]);
  const [pinnedFreeTranslations, setPinnedFreeTranslations] = createSignal<PinnedFreeTranslation[]>(
    loadPinnedFreeTranslations()
  );
  const [pinnedCommentaryIds, setPinnedCommentaryIds] = createSignal<string[]>(
    loadPinnedCommentaryIds()
  );
  const [freeParallelVerses, setFreeParallelVerses] = createSignal<
    (VerseView & { fromCache: boolean; freeApiId: string; footnotes: FreeBibleFootnote[] })[]
  >([]);
  const [verseHub, setVerseHub] = createSignal<VerseHubData | null>(null);
  const [verseSyntax, setVerseSyntax] = createSignal<VerseSyntax | null>(null);
  const [verseCollation, setVerseCollation] = createSignal<CollationWitnessView[]>([]);
  const [origActiveVerse, setOrigActiveVerse] = createSignal<VerseView | null>(null);

  // User's Personal Translation Studio state (persisted in localStorage + Desktop Markdown Vault)
  const [showTranslationStudio, setShowTranslationStudio] = createSignal<boolean>((() => {
    try {
      const v = localStorage.getItem('sw-trans-visible');
      return v === null ? true : v === '1';
    } catch {
      return true;
    }
  })());
  const [translationCollapsed, setTranslationCollapsed] = createSignal<boolean>((() => {
    try {
      return localStorage.getItem('sw-trans-collapsed') === '1';
    } catch {
      return false;
    }
  })());
  const [translationStore, setTranslationStore] = createSignal<UserTranslationStore>((() => {
    try {
      const raw = localStorage.getItem('sw-my-translation-v1');
      return raw ? (JSON.parse(raw) as UserTranslationStore) : {};
    } catch {
      return {};
    }
  })());
  const [linkedOrigTokenIds, setLinkedOrigTokenIds] = createSignal<Set<number>>(new Set());
  const [justHidTransTip, setJustHidTransTip] = createSignal(false);
  let hideTipTimer: number | undefined;

  function persistTranslationStore(next: UserTranslationStore) {
    setTranslationStore(next);
    const json = JSON.stringify(next, null, 2);
    try {
      localStorage.setItem('sw-my-translation-v1', json);
    } catch {}
    if (isTauriDesktop()) {
      void engineClient.vaultWriteTranslation(json, buildTranslationMarkdown(next));
    }
  }

  function saveUserTranslationVerse(entry: UserTranslationVerse) {
    const next = { ...translationStore(), [String(entry.verseId)]: entry };
    persistTranslationStore(next);
    setStatusMsg(`Saved your translation of ${entry.reference}`);
  }

  function deleteUserTranslationVerse(vid: number) {
    const next = { ...translationStore() };
    delete next[String(vid)];
    persistTranslationStore(next);
  }

  function toggleTranslationStudioVisible() {
    const next = !showTranslationStudio();
    setShowTranslationStudio(next);
    if (next && translationCollapsed()) setTranslationCollapsed(false);
    try {
      localStorage.setItem('sw-trans-visible', next ? '1' : '0');
      if (next) localStorage.setItem('sw-trans-collapsed', '0');
    } catch {}
  }

  function toggleTranslationStudioCollapsed() {
    const next = !translationCollapsed();
    setTranslationCollapsed(next);
    try {
      localStorage.setItem('sw-trans-collapsed', next ? '1' : '0');
    } catch {}
  }

  const translatedVerseCount = () =>
    Object.values(translationStore()).filter((v) => v.text.trim().length > 0).length;
  const [highlights, setHighlights] = createSignal<Record<string, string>>((() => {
    try {
      const raw = localStorage.getItem('sw-highlights-v1');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  })());
  const [packVersionBump, setPackVersionBump] = createSignal(0);

  function setVerseHighlight(vid: number, color: string | null) {
    setHighlights((prev) => {
      const next = { ...prev };
      if (color) next[String(vid)] = color;
      else delete next[String(vid)];
      try {
        localStorage.setItem('sw-highlights-v1', JSON.stringify(next));
      } catch {}
      return next;
    });
  }

  const [shiftFrozen, setShiftFrozen] = createSignal(false);
  const [hoveredKey, setHoveredKey] = createSignal<string | null>(null);
  const [analysis, setAnalysis] = createSignal<TokenAnalysis | null>(null);
  const [col3Tab, setCol3Tab] = createSignal<AnalysisTab>('analysis');
  const [col4Tab, setCol4Tab] = createSignal<AnalysisTab>('use');

  const [ctxToken, setCtxToken] = createSignal<{ packCode: string; token: TokenView; verseText: string } | null>(null);
  const [updateState, setUpdateState] = createSignal<UpdateStatus | null>(null);
  const [restartingUpdate, setRestartingUpdate] = createSignal(false);

  let cmdInputRef: HTMLInputElement | undefined;
  let menuAnchorRef: HTMLSpanElement | undefined;
  let ctxPopoverRef: HTMLDivElement | undefined;
  let hoverRaf = 0;

  function cycleFontScale() {
    const next = (fontScaleIdx() + 1) % FONT_SCALES.length;
    setFontScaleIdx(next);
    const entry = FONT_SCALES[next];
    if (entry.px) document.documentElement.style.fontSize = entry.px;
    else document.documentElement.style.removeProperty('font-size');
    try {
      localStorage.setItem('sw-font-size', entry.id);
    } catch {}
  }

  onMount(async () => {
    if (isTauriDesktop()) {
      document.documentElement.classList.add('is-tauri');
      if (isTauriMacOS()) {
        document.documentElement.classList.add('is-tauri-macos');
      }
    }

    let unlistenMenu: (() => void) | null = null;
    let unlistenSync: (() => void) | null = null;
    let unlistenUpdates: (() => void) | null = null;
    let stopUpdateMonitor: (() => void) | null = null;
    if (popoutKind) {
      void subscribeVerseSync((vid) => setActiveVerseId(vid)).then((fn) => {
        unlistenSync = fn;
      });
    } else {
      void getUpdateState()
        .then((st) => setUpdateState(st))
        .catch(() => {});
      void subscribeUpdateState((st) => setUpdateState(st)).then((fn) => {
        unlistenUpdates = fn;
      });
      stopUpdateMonitor = startLiveUpdateMonitor((st) => setUpdateState(st));
      void subscribeMenuEvents((action) => {
        if (action === 'focus-cmd') {
          cmdInputRef?.focus();
          cmdInputRef?.select();
        } else if (action === 'theme') {
          toggleColorScheme();
        } else if (action === 'font-scale') {
          cycleFontScale();
        } else if (action === 'updates') {
          setActiveModal('updates');
          void checkForUpdates(true).then(setUpdateState).catch(() => {});
        } else if (action === 'popout-manuscripts') {
          void engineClient.openDetachedWindow('manuscripts', activeVerseId());
        } else if (action === 'popout-syntax') {
          void engineClient.openDetachedWindow('syntax', activeVerseId());
        } else if (action === 'popout-atlas') {
          void engineClient.openDetachedWindow('atlas', activeVerseId());
        } else if (
          action === 'palette' ||
          action === 'gse' ||
          action === 'wlm' ||
          action === 'vlm' ||
          action === 'synopsis' ||
          action === 'flashcards' ||
          action === 'report' ||
          action === 'perf' ||
          action === 'share'
        ) {
          setActiveModal(action);
        }
      }).then((fn) => {
        unlistenMenu = fn;
      });
    }

    try {
      const savedFs = localStorage.getItem('sw-font-size');
      const found = FONT_SCALES.findIndex((f) => f.id === savedFs);
      if (found >= 0) setFontScaleIdx(found);
    } catch {}

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftFrozen(true);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpenMenu(null);
        setActiveModal((m) => (m === 'palette' ? null : 'palette'));
        return;
      }
      if (e.key === 'Escape') {
        if (openMenu() !== null) {
          setOpenMenu(null);
          return;
        }
        if (activeModal() !== null) return;
        if (ctxPopoverRef?.matches(':popover-open')) return;
        try {
          if (document.querySelector('[popover]:popover-open, [popover].\\:popover-open')) return;
        } catch {
          if (document.getElementById('trans-catalog-popover')?.matches(':popover-open')) return;
        }
        e.preventDefault();
        cmdInputRef?.focus();
        cmdInputRef?.select();
      }
    };
    const onPointerDownGlobal = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.popover-anchor') && !target?.closest('.cmdline-anchor')) {
        setOpenMenu(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftFrozen(false);
    };
    const onBlur = () => setShiftFrozen(false);
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'color-scheme') {
        const meta = document.querySelector('meta[name="color-scheme"]') as HTMLMetaElement | null;
        if (meta) meta.content = e.newValue === 'dark' || e.newValue === 'light' ? e.newValue : 'light dark';
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('storage', onStorage);
    window.addEventListener('pointerdown', onPointerDownGlobal);
    onCleanup(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pointerdown', onPointerDownGlobal);
      unlistenMenu?.();
      unlistenSync?.();
      unlistenUpdates?.();
      stopUpdateMonitor?.();
    });

    try {
      const initData = await engineClient.init({
        onProgress: (p) => setProgress(p),
        onPackReady: (ev) => {
          batch(() => {
            setTextPacks(ev.textPacks);
            setAllManifests(ev.allManifests);
            setPackVersionBump((n) => n + 1);
          });
        },
        onAllReady: () => {
          setStatusMsg(`All ${allManifests().length} scholarly packs ready`);
        },
        onPerf: (m) => {
          setPerfLog((prev) => [m, ...prev].slice(0, 40));
        },
      });
      batch(() => {
        setTextPacks(initData.textPacks);
        setAllManifests(initData.allManifests);
        setBooks(initData.books);
        setGsePresets(initData.gsePresets);
        setSynopsisCatalog(initData.synopsisCatalog);
        setBootMs(initData.bootMs);
        setBgTotal(initData.bgTotal);
        setReady(true);
      });

      setStatusMsg(`Core ready in ${initData.bootMs}ms · Hover any word to inspect`);

      // Non-blocking load of History Globe offline geography & verbatim articles for passage map & text linking
      if (!popoutKind) {
        void engineClient.getHistoryGlobeData().then((d) => {
          if (d) setHgData(d);
        });
        void engineClient.getHistoryGlobeArticles().then((a) => {
          if (a) setHgArticles(a);
        });
      }

      // Confirm healthy OTA UI boot to cancel rollback watchdog
      if (!popoutKind && isTauriDesktop()) {
        void confirmOtaBoot().then((st) => {
          if (st) setUpdateState(st);
        });
      }

      // Hydrate user's personal translation from Desktop Markdown Vault if present
      if (isTauriDesktop()) {
        void engineClient.vaultReadTranslation().then((raw) => {
          if (!raw) return;
          try {
            const disk = JSON.parse(raw) as UserTranslationStore;
            setTranslationStore((prev) => ({ ...disk, ...prev }));
          } catch {}
        });
      }

      if (!popoutKind) {
        const initialCmd = urlParams.get('q')?.trim();
        if (initialCmd) {
          setCmdInput(initialCmd);
          void runCommand(initialCmd);
        }
        if (recordStudySession()) {
          window.setTimeout(() => {
            if (activeModal() === null) setShowReviewNudge(true);
          }, 9000);
        }
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  });

  let browseSyncGen = 0;
  createEffect(() => {
    if (!ready()) return;
    const vid = activeVerseId();
    const { book, chapter, verse } = unpackVerseId(vid);
    const sv = searchVersion();
    const dvs = displayVersions();
    const opts = displayOpts();
    const _bump = packVersionBump();
    void _bump;
    const gen = ++browseSyncGen;

    const usfm = books().find((b) => b.id === book)?.usfm ?? `B${book}`;
    setPassageTabs((tabs) =>
      tabs.map((t) =>
        t.id === activeTabId() ? { ...t, verseId: vid, version: sv, label: `${usfm} ${chapter}:${verse}` } : t
      )
    );

    if (!popoutKind && isTauriDesktop()) {
      void engineClient.broadcastActiveVerse(vid);
    }

    void (async () => {
      const origCode = book <= 39 ? 'WLC' : 'N1904';
      const needSeparateOrig = !dvs.includes(origCode);
      const [par, hub, syn, coll, separateOrig] = await Promise.all([
        engineClient.getParallelVerse(dvs, vid, opts),
        engineClient.getVerseHub(origCode, vid, 'BSB'),
        engineClient.getSyntax(vid),
        engineClient.getCollation(vid),
        needSeparateOrig ? engineClient.getParallelVerse([origCode], vid, opts) : Promise.resolve([]),
      ]);
      if (gen !== browseSyncGen) return;
      setParallelVerses(par);
      setVerseHub(hub);
      setVerseSyntax(syn);
      setVerseCollation(coll);
      const origMatch =
        par.find((v) => v.pack_code === origCode) ??
        separateOrig[0] ??
        par.find((v) => v.has_morphology) ??
        null;
      setOrigActiveVerse(origMatch);

      const needOrigCh = sv !== origCode;
      const [ch, origCh] = await Promise.all([
        engineClient.getChapter(sv, book, chapter, opts),
        needOrigCh ? engineClient.getChapter(origCode, book, chapter, opts) : Promise.resolve(null),
      ]);
      if (gen !== browseSyncGen) return;
      let resolvedCh = ch;
      if (!resolvedCh || resolvedCh.verses.length === 0) {
        resolvedCh =
          origCh && origCh.verses.length > 0
            ? origCh
            : (await engineClient.getChapter(origCode, book, chapter, opts)) ??
              (await engineClient.getChapter('BSB', book, chapter, opts));
        if (gen !== browseSyncGen) return;
      }
      setChapterView(resolvedCh);
      const resolvedOrig =
        resolvedCh?.pack_code === origCode
          ? resolvedCh
          : origCh && origCh.verses.length > 0
          ? origCh
          : resolvedCh;
      setOrigChapterView(resolvedOrig ?? null);
    })();
  });

  function scheduleHoverInspect(packCode: string, tokenId: number) {
    if (shiftFrozen()) return;
    const key = `${packCode}:${tokenId}`;
    if (hoveredKey() === key) return;
    setHoveredKey(key);
    if (hoverRaf) cancelAnimationFrame(hoverRaf);
    hoverRaf = requestAnimationFrame(async () => {
      const res = await engineClient.inspect(packCode, tokenId, 60);
      if (res) setAnalysis(res);
    });
  }

  function openContextMenu(e: MouseEvent, packCode: string, token: TokenView, verseText: string) {
    e.preventDefault();
    setCtxToken({ packCode, token, verseText });
    if (!ctxPopoverRef || !menuAnchorRef) return;
    const x = e.clientX;
    const y = e.clientY;
    if (CSS.supports('anchor-name: --a')) {
      menuAnchorRef.style.left = `${x}px`;
      menuAnchorRef.style.top = `${y}px`;
      try {
        (ctxPopoverRef as any).showPopover({ source: menuAnchorRef });
      } catch {
        ctxPopoverRef.showPopover();
      }
    } else {
      ctxPopoverRef.style.left = `${Math.min(x, window.innerWidth - 230)}px`;
      ctxPopoverRef.style.top = `${Math.min(y, window.innerHeight - 240)}px`;
      ctxPopoverRef.showPopover();
    }
  }

  function jumpToVerseSmart(vid: number) {
    const { book } = unpackVerseId(vid);
    batch(() => {
      if (book <= 39 && (searchVersion() === 'N1904' || searchVersion() === 'SRGNT')) {
        setSearchVersion('WLC');
        setDisplayVersions((d) => {
          const filtered = d.filter((x) => x !== 'N1904' && x !== 'SRGNT');
          const next = filtered.includes('WLC') ? filtered : ['WLC', ...filtered];
          return textPacks().some((p) => p.code === 'LXX') && !next.includes('LXX')
            ? [next[0], 'LXX', ...next.slice(1)]
            : next;
        });
      } else if (book >= 40 && (searchVersion() === 'WLC' || searchVersion() === 'LXX')) {
        setSearchVersion('N1904');
        setDisplayVersions((d) => {
          const filtered = d.filter((x) => x !== 'WLC' && x !== 'LXX');
          return filtered.includes('N1904') ? filtered : ['N1904', ...filtered];
        });
      }
      setActiveVerseId(vid);
    });
    requestAnimationFrame(() => {
      const el = document.querySelector(`.verse-block[data-verse-id="${vid}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    });
  }

  async function runCommand(raw: string, explicitVersion?: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;

    setOpenMenu(null);
    setHistory((h) => [trimmed, ...h.filter((x) => x !== trimmed)].slice(0, 25));
    try {
      // Tier-1 Natural Language → ScriptureWorks Query Expander (deterministic, <0.5ms)
      if (!explicitVersion) {
        const plan = await engineClient.expandNaturalLanguage(trimmed, searchVersion());
        if (plan) {
          setNlPlan(plan);
          const act = plan.action;
          if (act.kind === 'Search') {
            setSearchVersion(act.version_code);
            const res = await engineClient.search(
              act.version_code,
              act.query,
              act.limit_books ?? limitBooks(),
              400
            );
            batch(() => {
              setSearchResult(res);
              setCheckedHits(new Set<number>());
              setShowSearchRail(true);
              if (res.hits.length > 0) jumpToVerseSmart(res.hits[0].verse_id);
              setStatusMsg(`Expanded → [${res.version_code}] ${act.query} · ${res.total_verses} verses in ${res.elapsedMs ?? 0}ms`);
            });
            return;
          }
          if (act.kind === 'Gse') {
            const res = await engineClient.runGse(act.query, 400);
            batch(() => {
              setSearchResult(res);
              setSearchVersion(res.version_code);
              setCheckedHits(new Set<number>());
              setShowSearchRail(true);
              if (res.hits.length > 0) jumpToVerseSmart(res.hits[0].verse_id);
              setStatusMsg(`Expanded GSE → ${res.total_verses} verses (${res.total_hits} hits) in ${res.elapsedMs ?? 0}ms`);
            });
            return;
          }
          if (act.kind === 'JumpAndTab') {
            const tabMap: Record<string, AnalysisTab> = {
              commentary: 'fathers',
              fathers: 'fathers',
              xrefs: 'xrefs',
              variants: 'mss',
              mss: 'mss',
            };
            const targetTab = tabMap[act.tab] ?? 'analysis';
            batch(() => {
              jumpToVerseSmart(act.verse_id);
              setCol3Tab(targetTab);
              setFatherAuthorOverride(act.author_filter);
              setStatusMsg(plan.summary);
            });
            return;
          }
          if (act.kind === 'OpenTool') {
            const modalMap: Record<string, ActiveModal> = {
              wlm: 'wlm',
              synopsis: 'synopsis',
              flashcards: 'flashcards',
              report: 'report',
              gse: 'gse',
              vlm: 'vlm',
            };
            const targetModal = modalMap[act.tool] ?? null;
            if (targetModal) setActiveModal(targetModal);
            setStatusMsg(plan.summary);
            return;
          }
        }
      }

      setNlPlan(null);
      const action = await engineClient.parseCommand(trimmed);
      if (typeof action === 'string') {
        if (action === 'DisplayClear') {
          setDisplayVersions([searchVersion()]);
          setStatusMsg(`Cleared parallel display (showing ${searchVersion()})`);
        } else if (action === 'ClearLimit') {
          setLimitLabel(null);
          setLimitBooks(null);
          setStatusMsg('Search limits cleared');
        }
        return;
      }

      if ('Navigate' in action) {
        jumpToVerseSmart(action.Navigate.verse_id);
        setStatusMsg(`Jumped to ${trimmed.toUpperCase()}`);
      } else if ('SwitchVersion' in action) {
        const code = action.SwitchVersion.code;
        batch(() => {
          setSearchVersion(code);
          if (!displayVersions().includes(code)) {
            setDisplayVersions((d) => [code, ...d]);
          }
          setStatusMsg(`Search version: ${code}`);
        });
      } else if ('DisplayAdd' in action) {
        const code = action.DisplayAdd.code;
        if (!displayVersions().includes(code)) {
          setDisplayVersions((d) => [...d, code]);
        }
        setStatusMsg(`Added ${code} to parallel display`);
      } else if ('DisplayRemove' in action) {
        const code = action.DisplayRemove.code;
        setDisplayVersions((d) => {
          const next = d.filter((x) => x !== code);
          return next.length > 0 ? next : d;
        });
        setStatusMsg(`Removed ${code}`);
      } else if ('SetLimit' in action) {
        setLimitLabel(action.SetLimit.range_label);
        setLimitBooks(action.SetLimit.books);
        setStatusMsg(`Search limit: ${action.SetLimit.range_label} (${action.SetLimit.books.length} books)`);
      } else if ('Search' in action) {
        let targetVer = explicitVersion ?? searchVersion();
        if (!explicitVersion) {
          if (/\.[Hh]\d+/.test(trimmed) || /\b[Hh]\d+/.test(trimmed)) targetVer = 'WLC';
          else if (/\.[Gg]\d+/.test(trimmed) || /\b[Gg]\d+/.test(trimmed)) targetVer = 'N1904';
        }
        setSearchVersion(targetVer);
        const res = await engineClient.search(targetVer, trimmed, limitBooks(), 400);
        batch(() => {
          setSearchResult(res);
          setCheckedHits(new Set<number>());
          setShowSearchRail(true);
          if (res.hits.length > 0) jumpToVerseSmart(res.hits[0].verse_id);
          setStatusMsg(`[${res.version_code}] ${res.total_verses} verses (${res.total_hits} hits) in ${res.elapsedMs ?? 0}ms`);
        });
        if (!popoutKind && recordStudyAction() && activeModal() === null) {
          setShowReviewNudge(true);
        }
      }
    } catch (err) {
      setStatusMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const matchedTokensForVerse = (verseId: number): Set<number> => {
    const sr = searchResult();
    if (!sr) return new Set();
    const hit = sr.hits.find((h) => h.verse_id === verseId);
    return new Set(hit?.matched_token_ids ?? []);
  };

  function toggleDisplayVersion(code: string) {
    setDisplayVersions((prev) => {
      if (prev.includes(code)) return prev.length > 1 ? prev.filter((x) => x !== code) : prev;
      return [...prev, code];
    });
  }

  function toggleFreeTranslation(tr: PinnedFreeTranslation) {
    setPinnedFreeTranslations((prev) => {
      const exists = prev.some((x) => x.id === tr.id);
      const next = exists ? prev.filter((x) => x.id !== tr.id) : [...prev, tr];
      savePinnedFreeTranslations(next);
      return next;
    });
  }

  function toggleFreeCommentary(id: string) {
    setPinnedCommentaryIds((prev) => {
      const exists = prev.includes(id);
      const next = exists ? prev.filter((x) => x !== id) : [...prev, id];
      savePinnedCommentaryIds(next);
      return next;
    });
  }

  let freeApiGen = 0;
  createEffect(() => {
    if (!ready()) return;
    const pinned = pinnedFreeTranslations();
    const vid = activeVerseId();
    const { book, chapter, verse } = unpackVerseId(vid);
    const meta = books().find((b) => b.id === book);
    if (!meta || pinned.length === 0) {
      setFreeParallelVerses([]);
      return;
    }
    const gen = ++freeApiGen;
    void fetchFreeTranslationParallelVerses(pinned, meta.usfm, meta.name, chapter, verse, vid).then(
      (rows) => {
        if (gen === freeApiGen) setFreeParallelVerses(rows);
      }
    );
  });

  let acGen = 0;
  function handleSmartInput(val: string) {
    setCmdInput(val);
    setAcHighlight(-1);
    setOpenMenu('smart');
    const trimmed = val.trim();
    const cleaned = trimmed.replace(/^[./'*]+/, '');
    if (cleaned.length < 2 && !trimmed.includes('@')) {
      setAcResponse(null);
      return;
    }
    const gen = ++acGen;
    void engineClient.autocomplete(trimmed, searchVersion()).then((res) => {
      if (gen !== acGen) return;
      setAcResponse(res);
    });
  }

  const flatAcItems = (): AutocompleteItem[] => {
    const secs = acResponse()?.sections ?? [];
    const out: AutocompleteItem[] = [];
    for (const s of secs) {
      for (const it of s.items) out.push(it);
    }
    return out;
  };

  async function pickAutocompleteItem(item: AutocompleteItem) {
    setOpenMenu(null);
    setAcHighlight(-1);
    if (item.action_kind === 'jump') {
      const vid = Number(item.action_value);
      if (Number.isFinite(vid) && vid > 0) {
        jumpToVerseSmart(vid);
        setStatusMsg(`Jumped to ${item.title}`);
      }
      return;
    }
    if (item.action_kind === 'gse_preset') {
      const preset = gsePresets().find((p) => p.id === item.action_value);
      if (preset) {
        const res = await engineClient.runGse(preset.query, 400);
        batch(() => {
          setSearchResult(res);
          setSearchVersion(res.version_code);
          setCheckedHits(new Set<number>());
          setShowSearchRail(true);
          if (res.hits.length > 0) jumpToVerseSmart(res.hits[0].verse_id);
          setStatusMsg(`GSE [${preset.title}] → ${res.total_verses} verses (${res.total_hits} hits) in ${res.elapsedMs ?? 0}ms`);
        });
      }
      return;
    }
    if (item.action_kind === 'tool') {
      setActiveModal(item.action_value as ActiveModal);
      return;
    }
    if (item.action_kind === 'synopsis') {
      setActiveModal('synopsis');
      return;
    }
    // Default: run BibleWorks command (e.g., lemma search, wording search, morph search, or scope)
    setCmdInput(item.action_value);
    await runCommand(item.action_value, item.target_version ?? undefined);
  }

  function stepChapter(delta: number) {
    const { book, chapter } = unpackVerseId(activeVerseId());
    const maxCh = chaptersInBook(book);
    if (chapter + delta >= 1 && chapter + delta <= maxCh) {
      setActiveVerseId(packVerseId(book, chapter + delta, 1));
    } else if (chapter + delta > maxCh && book < 66) {
      jumpToVerseSmart(packVerseId(book + 1, 1, 1));
    } else if (chapter + delta < 1 && book > 1) {
      jumpToVerseSmart(packVerseId(book - 1, chaptersInBook(book - 1), 1));
    }
  }

  function stepVerse(delta: number) {
    const ch = chapterView();
    const cur = activeVerseId();
    if (ch && ch.verses.length > 0) {
      const idx = ch.verses.findIndex((v) => v.verse_id === cur);
      if (idx >= 0) {
        const target = ch.verses[idx + delta];
        if (target) {
          setActiveVerseId(target.verse_id);
          return;
        }
      }
    }
    stepChapter(delta);
  }

  function addPassageTab() {
    const id = `t${Date.now()}`;
    const vid = activeVerseId();
    const p = unpackVerseId(vid);
    const usfm = books().find((b) => b.id === p.book)?.usfm ?? 'GEN';
    batch(() => {
      setPassageTabs((t) => [...t, { id, label: `${usfm} ${p.chapter}:${p.verse}`, verseId: vid, version: searchVersion() }]);
      setActiveTabId(id);
    });
  }

  const curRefParts = () => unpackVerseId(activeVerseId());
  const curRefDisplay = () => {
    const p = curRefParts();
    const b = books().find((x) => x.id === p.book);
    return `${b?.name ?? `Book ${p.book}`} ${p.chapter}:${p.verse}`;
  };

  if (popoutKind) {
    return (
      <Show
        when={ready()}
        fallback={
          <div class="loading-screen">
            <div class="loading-card">
              <div class="brand">ScriptureWorks</div>
              <div class="loading-detail">Syncing detached {popoutKind} window…</div>
            </div>
          </div>
        }
      >
        <div class="popout-shell">
          <header class="popout-header">
            <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
              <span>ScriptureWorks</span>
              <Badge variant="accent">
                {popoutKind === 'manuscripts'
                  ? 'Manuscript Folio Explorer'
                  : popoutKind === 'syntax'
                  ? 'Syntax & Discourse'
                  : 'Biblical Atlas'}
              </Badge>
            </div>
            <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
              <Badge variant="soft">Synced · {curRefDisplay()}</Badge>
            </div>
          </header>
          <main class="popout-body">
            <Show when={popoutKind === 'manuscripts'}>
              <ManuscriptViewer activeVerseId={activeVerseId()} parallelVerses={parallelVerses()} />
            </Show>
            <Show when={popoutKind === 'syntax'}>
              <SyntaxViewer syntax={verseSyntax()} reference={curRefDisplay()} expanded />
            </Show>
            <Show when={popoutKind === 'atlas'}>
              <BiblicalAtlas
                activeVerseId={activeVerseId()}
                books={books()}
                verseEntities={verseHub()?.entities ?? []}
                reference={curRefDisplay()}
                initialPlaceQuery={atlasPlaceQuery()}
                onJumpVerse={(vid) => {
                  jumpToVerseSmart(vid);
                }}
                onSearchPlace={() => {}}
              />
            </Show>
          </main>
        </div>
      </Show>
    );
  }

  return (
    <Show
      when={ready()}
      fallback={
        <div class="loading-screen">
          <div class="loading-card">
            <div class="brand" style={{ 'justify-content': 'center', 'font-size': '1rem', 'margin-bottom': '8px' }}>
              <span class="brand-mark">λ</span>
              <span>ScriptureWorks</span>
            </div>
            <Show
              when={!loadError()}
              fallback={<div style={{ color: 'var(--destructive)' }}>Error loading packs: {loadError()}</div>}
            >
              <div style={{ color: 'var(--muted-foreground)', 'font-size': '0.82rem' }}>
                Loading Core Engine ({progress().loaded}/{progress().total}) — {progress().code || 'Rust WASM'}…
              </div>
              <div class="progress-bar">
                <div
                  class="progress-fill"
                  style={{ width: `${Math.round((progress().loaded / Math.max(1, progress().total)) * 100)}%` }}
                />
              </div>
              <div class="pane-meta">
                {progress().title} · {isTauriDesktop() ? 'Bundled locally (Native Rust)' : 'Cached locally in OPFS'}
              </div>
            </Show>
          </div>
        </div>
      }
    >
      <div class="app-shell">
        {/* CALM SINGLE-ROW HEADER (Progressive Disclosure: Brand + Smart Bar + Mode + Versions/Tools/View Popovers) */}
        <header class="topbar" data-tauri-drag-region>
          <div class="brand" data-tauri-drag-region title="Free, open-source exegesis workbench inspired by BibleWorks">
            <span class="brand-mark">λ</span>
            <span data-tauri-drag-region>ScriptureWorks</span>
          </div>

          {/* UNIFIED SMART BAR: Natural Language + Live Autocomplete + Verse Jump + BibleWorks Syntax */}
          <div class="cmdline-anchor">
            <form
              class="cmdline-wrap"
              onSubmit={(e) => {
                e.preventDefault();
                const items = flatAcItems();
                const hi = acHighlight();
                if (openMenu() === 'smart' && hi >= 0 && hi < items.length) {
                  void pickAutocompleteItem(items[hi]);
                  return;
                }
                void runCommand(cmdInput());
              }}
            >
              <VersionSelect
                packs={textPacks()}
                value={searchVersion()}
                open={openMenu() === 'search-ver'}
                onToggle={() => setOpenMenu((m) => (m === 'search-ver' ? null : 'search-ver'))}
                onSelect={(v) => {
                  batch(() => {
                    setSearchVersion(v);
                    if (!displayVersions().includes(v)) setDisplayVersions((d) => [v, ...d]);
                    setOpenMenu(null);
                  });
                }}
              />
              <Sparkles size={13} class="cmdline-spark" />
              <input
                ref={cmdInputRef}
                class="cmdline-input"
                type="text"
                value={cmdInput()}
                onFocus={() => {
                  setOpenMenu('smart');
                  if (cmdInput().trim().length >= 2 && !acResponse()) {
                    handleSmartInput(cmdInput());
                  }
                }}
                onInput={(e) => handleSmartInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (openMenu() !== 'smart') return;
                  const items = flatAcItems();
                  if (items.length === 0) return;
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setAcHighlight((i) => (i + 1) % items.length);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setAcHighlight((i) => (i <= 0 ? items.length - 1 : i - 1));
                  } else if (e.key === 'Tab') {
                    const target = items[acHighlight() >= 0 ? acHighlight() : 0];
                    if (target && target.action_kind === 'command') {
                      e.preventDefault();
                      handleSmartInput(target.action_value);
                    }
                  }
                }}
                placeholder="Type to filter lemmas, grammar, wording, passages — or ask in plain English…"
                aria-label="Smart Search and Command Line"
              />
              <button
                type="button"
                class="cmdline-kbd-btn"
                onClick={() => {
                  setOpenMenu(null);
                  setActiveModal('palette');
                }}
                title="Open Quick Finder (Cmd/Ctrl+K)"
              >
                <Kbd>⌘K</Kbd>
              </button>
            </form>

            {/* LIVE CATEGORIZED AUTOCOMPLETE & SUGGESTIONS DROPDOWN */}
            <Show when={openMenu() === 'smart'}>
              <SmartAutocomplete
                query={cmdInput()}
                response={acResponse()}
                highlightIdx={acHighlight()}
                history={history()}
                onHighlight={setAcHighlight}
                onPickItem={(it) => void pickAutocompleteItem(it)}
                onRunPrompt={(cmd, ver) => {
                  setCmdInput(cmd);
                  void runCommand(cmd, ver);
                }}
              />
            </Show>
          </div>

          {/* CALM RIGHT CONTROLS: Mode + Versions Popover + Tools Popover + View Popover */}
          <div class="toolbar-group">
            <SegmentTabs
              ariaLabel="Browse mode"
              value={browseMode()}
              onChange={setBrowseMode}
              options={[
                { value: 'single', label: 'Single' },
                { value: 'multi', label: 'Parallel' },
                { value: 'interlinear', label: 'Interlinear' },
                { value: 'translation', label: 'Mine', title: 'My Translation — view your own translation front and centre' },
              ]}
            />

            {/* MY TRANSLATION TOPBAR BUTTON WITH CALM HOVER TOOLTIP */}
            <div class={`trans-topbar-anchor ${justHidTransTip() && !showTranslationStudio() ? 'show-tip' : ''}`}>
              <button
                type="button"
                class={`btn ${showTranslationStudio() ? 'active' : ''}`}
                aria-pressed={showTranslationStudio()}
                onClick={toggleTranslationStudioVisible}
                aria-label="Write your own translation"
              >
                <Feather size={13} />
                <Show when={translatedVerseCount() > 0}>
                  <span class="trans-topbar-count">{translatedVerseCount()}</span>
                </Show>
              </button>
              <div class="trans-topbar-tooltip" role="tooltip">
                {showTranslationStudio()
                  ? 'Hide My Translation studio'
                  : 'Write your own translation here'}
              </div>
            </div>

            {/* THEMATIC FORMATIONS GRAPH QUICK LAUNCH */}
            <button
              type="button"
              class={`btn ${activeModal() === 'thematics' ? 'active' : ''}`}
              onClick={() => setActiveModal('thematics')}
              title="Thematic Formations Graph — SFL Participant–Process–Quality semantic networks"
            >
              <Network size={13} />
              <span>Thematics</span>
            </button>

            {/* VERSIONS & TEXT DISPLAY POPOVER */}
            <div class="popover-anchor">
              <button
                type="button"
                class={`btn ${openMenu() === 'versions' ? 'active' : ''}`}
                aria-expanded={openMenu() === 'versions'}
                onClick={() => setOpenMenu((m) => (m === 'versions' ? null : 'versions'))}
                title="Choose Bible versions, diacritics, parallel diff, and morphology colors"
              >
                <Layers size={13} />
                <span>
                  {displayVersions()[0] ?? searchVersion()}
                  {displayVersions().length > 1 ? ` +${displayVersions().length - 1}` : ''}
                </span>
                <Show when={displayOpts().diff_against_first || morphColors()}>
                  <span class="dot-indicator" aria-hidden="true" />
                </Show>
                <ChevronDown size={11} />
              </button>

              <Show when={openMenu() === 'versions'}>
                <div class="dropdown-panel dropdown-right" style={{ width: '296px' }}>
                  <div class="dropdown-section-label">Original Languages</div>
                  <div class="popover-pill-grid">
                    <For each={textPacks().filter((p) => p.has_morphology)}>
                      {(p) => (
                        <button
                          type="button"
                          class={`ver-pill ${displayVersions().includes(p.code) ? 'displayed' : ''} ${searchVersion() === p.code ? 'search-ver' : ''}`}
                          onClick={() => toggleDisplayVersion(p.code)}
                          title={`${p.title} (${p.license})`}
                        >
                          {p.code}
                        </button>
                      )}
                    </For>
                  </div>

                  <div class="dropdown-section-label" style={{ 'margin-top': '10px' }}>English Translations</div>
                  <div class="popover-pill-grid">
                    <For each={textPacks().filter((p) => !p.has_morphology)}>
                      {(p) => (
                        <button
                          type="button"
                          class={`ver-pill ${displayVersions().includes(p.code) ? 'displayed' : ''} ${searchVersion() === p.code ? 'search-ver' : ''}`}
                          onClick={() => toggleDisplayVersion(p.code)}
                          title={`${p.title} (${p.license})`}
                        >
                          {p.code}
                        </button>
                      )}
                    </For>
                  </div>

                  <div class="dropdown-divider" />
                  <button
                    type="button"
                    class="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      setActiveModal('library');
                    }}
                  >
                    <span class="dropdown-item-head">
                      <Globe size={13} /> Free Bible Library (1,518+)
                    </span>
                    <span class="dropdown-item-desc">
                      {pinnedFreeTranslations().length > 0
                        ? `${pinnedFreeTranslations().length} pinned · cached offline`
                        : 'Add LEB, Brenton LXX, JPS, Geneva & more'}
                    </span>
                  </button>

                  <div class="dropdown-divider" />
                  <div class="dropdown-section-label">Text Display</div>
                  <div class="popover-toggle-list">
                    <label class="popover-toggle-row">
                      <span><GitCompare size={13} /> Parallel Diff Highlighting</span>
                      <input
                        type="checkbox"
                        checked={displayOpts().diff_against_first}
                        onChange={() => setDisplayOpts((o) => ({ ...o, diff_against_first: !o.diff_against_first }))}
                      />
                    </label>
                    <label class="popover-toggle-row">
                      <span><Palette size={13} /> Morphology Color Coding</span>
                      <input
                        type="checkbox"
                        checked={morphColors()}
                        onChange={() => setMorphColors((v) => !v)}
                      />
                    </label>
                    <label class="popover-toggle-row">
                      <span>Hebrew Vowel Points (Niqqud)</span>
                      <input
                        type="checkbox"
                        checked={displayOpts().show_hebrew_vowels}
                        onChange={() => setDisplayOpts((o) => ({ ...o, show_hebrew_vowels: !o.show_hebrew_vowels }))}
                      />
                    </label>
                    <label class="popover-toggle-row">
                      <span>Greek Accents &amp; Breathings</span>
                      <input
                        type="checkbox"
                        checked={displayOpts().show_greek_accents}
                        onChange={() => setDisplayOpts((o) => ({ ...o, show_greek_accents: !o.show_greek_accents }))}
                      />
                    </label>
                  </div>
                </div>
              </Show>
            </div>

            {/* LIVE UPDATE PILL (Downloading progress or Ready -> Restart) */}
            <Show when={updateState()?.status === 'downloading' && !updateState()?.dismissed}>
              <button
                type="button"
                class="update-pill is-downloading"
                onClick={() => setActiveModal('updates')}
                title={updateState()?.detail || 'Downloading update in background…'}
              >
                <CloudDownload size={12} />
                <span class="tabular-nums">
                  Updating{updateState()!.progressPct > 0 ? ` ${updateState()!.progressPct}%` : '…'}
                </span>
              </button>
            </Show>
            <Show when={updateState()?.status === 'ready' && !updateState()?.dismissed}>
              <div class="update-pill is-ready" role="status">
                <button
                  type="button"
                  class="update-pill-info"
                  onClick={() => setActiveModal('updates')}
                  title={updateState()?.notes || 'View update details'}
                >
                  <span class="update-ready-dot" aria-hidden="true" />
                  <span>
                    {updateLabel(updateState()!)} {updateState()?.targetVersion || 'update ready'}
                  </span>
                </button>
                <button
                  type="button"
                  class="update-pill-restart"
                  disabled={restartingUpdate()}
                  onClick={() => {
                    setRestartingUpdate(true);
                    void applyUpdateAndRestart().catch((err) => {
                      setRestartingUpdate(false);
                      setStatusMsg(err instanceof Error ? err.message : String(err));
                    });
                  }}
                >
                  <RefreshCw size={11} class={restartingUpdate() ? 'spin' : ''} />
                  {restartingUpdate() ? 'Restarting…' : isTauriDesktop() ? 'Restart' : 'Reload'}
                </button>
                <button
                  type="button"
                  class="update-pill-close"
                  aria-label="Ignore this update"
                  title="Ignore this version until a newer release"
                  onClick={() => void dismissUpdateBanner(updateState()!).then(setUpdateState)}
                >
                  <X size={11} />
                </button>
              </div>
            </Show>

            {/* STUDY TOOLS POPOVER */}
            <div class="popover-anchor">
              <button
                type="button"
                class={`btn ${openMenu() === 'tools' ? 'active' : ''}`}
                aria-expanded={openMenu() === 'tools'}
                onClick={() => setOpenMenu((m) => (m === 'tools' ? null : 'tools'))}
                title="Exegesis Power Tools"
              >
                <Wrench size={13} /> Tools <ChevronDown size={11} />
              </button>

              <Show when={openMenu() === 'tools'}>
                <div class="dropdown-panel dropdown-right" style={{ width: '250px' }}>
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('manuscripts'); }}>
                    <span class="dropdown-item-head"><ScrollText size={13} /> Deep-Zoom Manuscripts</span>
                    <span class="dropdown-item-desc">Vaticanus (B/03) &amp; Bezae (D/05) IIIF folios</span>
                  </button>
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('phrasing'); }}>
                    <span class="dropdown-item-head"><SplitSquareVertical size={13} /> Phrasing &amp; Arcing Studio</span>
                    <span class="dropdown-item-desc">Indent clauses &amp; export SVG slides</span>
                  </button>
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('thematics'); }}>
                    <span class="dropdown-item-head"><Network size={13} /> Thematic Formations Graph</span>
                    <span class="dropdown-item-desc">Bible-wide SFL networks, glosses &amp; distributional DAG</span>
                  </button>
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setAtlasPlaceQuery(null); setAtlasInitialTab('place'); setActiveModal('atlas'); }}>
                    <span class="dropdown-item-head"><MapPin size={13} /> Biblical Atlas</span>
                    <span class="dropdown-item-desc">1,271 places, borders (3500 BC–AD 1300), journeys &amp; articles</span>
                  </button>
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('library'); }}>
                    <span class="dropdown-item-head"><Globe size={13} /> Free Bible Library (1,518+)</span>
                    <span class="dropdown-item-desc">1,518 translations &amp; 26 commentaries, cached offline</span>
                  </button>
                  <div class="dropdown-divider" />
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('gse'); }}>
                    <span class="dropdown-item-head"><Network size={13} /> Graphical Search (GSE)</span>
                    <span class="dropdown-item-desc">Visual syntax &amp; agreement builder</span>
                  </button>
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('wlm'); }}>
                    <span class="dropdown-item-head"><ListFilter size={13} /> Word List Manager</span>
                    <span class="dropdown-item-desc">Book vocab, hapax &amp; set ops</span>
                  </button>
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('vlm'); }}>
                    <span class="dropdown-item-head"><Bookmark size={13} /> Verse List Manager</span>
                    <span class="dropdown-item-desc">Save &amp; intersect passage sets</span>
                  </button>
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('synopsis'); }}>
                    <span class="dropdown-item-head"><BookCopy size={13} /> Synopsis &amp; Harmony</span>
                    <span class="dropdown-item-desc">Synoptic Gospels &amp; OT-in-NT</span>
                  </button>
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('flashcards'); }}>
                    <span class="dropdown-item-head"><GraduationCap size={13} /> Vocab Flashcards</span>
                    <span class="dropdown-item-desc">Drill Greek &amp; Hebrew chapter vocab</span>
                  </button>
                  <div class="dropdown-divider" />
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('report'); }}>
                    <span class="dropdown-item-head"><FileText size={13} /> Exegetical Dossier</span>
                    <span class="dropdown-item-desc">Export Markdown study brief</span>
                  </button>
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('perf'); }}>
                    <span class="dropdown-item-head"><Zap size={13} /> Performance &amp; Packs</span>
                    <span class="dropdown-item-desc">Live timings &amp; open licenses</span>
                  </button>
                  <button
                    type="button"
                    class="dropdown-item"
                    onClick={() => {
                      setOpenMenu(null);
                      setActiveModal('updates');
                    }}
                  >
                    <span class="dropdown-item-head">
                      <CloudDownload size={13} /> Live Updates
                      <Show when={updateState()?.status === 'ready'}>
                        <Badge variant="accent">Ready</Badge>
                      </Show>
                    </span>
                    <span class="dropdown-item-desc">Over-the-air UI, packs &amp; version status</span>
                  </button>
                  <div class="dropdown-divider" />
                  <button type="button" class="dropdown-item" onClick={() => { setOpenMenu(null); setActiveModal('share'); }}>
                    <span class="dropdown-item-head"><Share2 size={13} /> Share &amp; Review</span>
                    <span class="dropdown-item-desc">Spread the word &amp; support free exegesis</span>
                  </button>
                </div>
              </Show>
            </div>

            {/* APPEARANCE & LAYOUT POPOVER */}
            <div class="popover-anchor">
              <button
                type="button"
                class={`btn ${openMenu() === 'view' ? 'active' : ''}`}
                aria-expanded={openMenu() === 'view'}
                onClick={() => setOpenMenu((m) => (m === 'view' ? null : 'view'))}
                title="Text size, color scheme, and workspace layout"
              >
                <Type size={13} /> {FONT_SCALES[fontScaleIdx()].label} <ChevronDown size={11} />
              </button>

              <Show when={openMenu() === 'view'}>
                <div class="dropdown-panel dropdown-right" style={{ width: '240px' }}>
                  <div class="dropdown-section-label">Text Size</div>
                  <div class="font-scale-row">
                    <For each={FONT_SCALES}>
                      {(fs, idx) => (
                        <button
                          type="button"
                          class={`btn btn-xs ${fontScaleIdx() === idx() ? 'active' : ''}`}
                          style={{ flex: 1, 'justify-content': 'center' }}
                          onClick={() => {
                            setFontScaleIdx(idx());
                            if (fs.px) document.documentElement.style.fontSize = fs.px;
                            else document.documentElement.style.removeProperty('font-size');
                            try {
                              localStorage.setItem('sw-font-size', fs.id);
                            } catch {}
                          }}
                        >
                          {fs.label}
                        </button>
                      )}
                    </For>
                  </div>

                  <div class="dropdown-divider" />
                  <button type="button" class="dropdown-item" onClick={() => toggleColorScheme()}>
                    <span class="dropdown-item-head"><SunMoon size={13} /> Toggle Light / Dark Mode</span>
                    <span class="dropdown-item-desc">Aquilla paper light &amp; slate dark</span>
                  </button>
                  <button
                    type="button"
                    class={`dropdown-item ${fourColumn() ? 'active' : ''}`}
                    onClick={() => setFourColumn((v) => !v)}
                  >
                    <span class="dropdown-item-head">
                      {fourColumn() ? <Columns3 size={13} /> : <Columns2 size={13} />}
                      {fourColumn() ? 'Single Inspector Pane' : 'Split Inspector (2 Panes)'}
                    </span>
                    <span class="dropdown-item-desc">Compare lexicon &amp; context side-by-side</span>
                  </button>
                  <button
                    type="button"
                    class={`dropdown-item ${shiftFrozen() ? 'active' : ''}`}
                    onClick={() => setShiftFrozen((v) => !v)}
                  >
                    <span class="dropdown-item-head">
                      {shiftFrozen() ? <Pin size={13} /> : <PinOff size={13} />}
                      {shiftFrozen() ? 'Unfreeze Inspector' : 'Freeze Inspector (Shift)'}
                    </span>
                    <span class="dropdown-item-desc">Lock current hovered word</span>
                  </button>
                </div>
              </Show>
            </div>
          </div>
        </header>

        {/* TRANSPARENT NL QUERY EXPANSION PILL (Only shown when a plain-English query expanded) */}
        <Show when={nlPlan()}>
          {(plan) => (
            <div class="nl-pill-bar">
              <div class="nl-pill-main">
                <Sparkles size={12} class="nl-pill-icon" />
                <span class="nl-pill-orig">“{plan().original}”</span>
                <span class="nl-pill-arrow">→</span>
                <Badge variant="accent" mono>{plan().version_code}</Badge>
                <button
                  type="button"
                  class="example-chip"
                  title="Click to copy expanded syntax into command bar"
                  onClick={() => {
                    setCmdInput(plan().expanded_query);
                    cmdInputRef?.focus();
                  }}
                >
                  {plan().expanded_query}
                </button>
                <Show when={plan().scope_label}>
                  <Badge variant="outline">{plan().scope_label}</Badge>
                </Show>
                <span class="pane-meta">{plan().summary}</span>
              </div>
              <button
                type="button"
                class="btn btn-ghost btn-xs"
                aria-label="Dismiss query expansion banner"
                onClick={() => setNlPlan(null)}
              >
                <X size={12} />
              </button>
            </div>
          )}
        </Show>

        {/* MAIN ADAPTIVE WORKBENCH (2-Pane Calm Reading -> 3-Pane with Search Rail -> Split Inspector) */}
        <main
          class={`workbench ${
            showSearchRail()
              ? fourColumn()
                ? 'wb-4col'
                : 'wb-3col'
              : fourColumn()
                ? 'wb-split'
                : 'wb-2col'
          }`}
        >
          {/* COL 1: COLLAPSIBLE SEARCH RESULTS RAIL */}
          <Show when={showSearchRail()}>
            <section class="pane" aria-label="Search Window">
              <div class="pane-header">
                <span class="pane-title">Search Results</span>
                <div style={{ display: 'flex', gap: '4px', 'align-items': 'center' }}>
                  <Show when={searchResult()}>
                    {(sr) => (
                      <span class="pane-meta">
                        {sr().total_verses}v · {sr().elapsedMs ?? 0}ms
                      </span>
                    )}
                  </Show>
                  <button
                    type="button"
                    class={`btn btn-ghost btn-xs ${showHistory() ? 'active' : ''}`}
                    onClick={() => setShowHistory((v) => !v)}
                    title="Recent commands"
                  >
                    <History size={12} />
                  </button>
                  <button
                    type="button"
                    class="btn btn-ghost btn-xs"
                    onClick={() => setShowSearchRail(false)}
                    title="Hide Search Results panel"
                    aria-label="Hide Search Results"
                  >
                    <X size={12} />
                  </button>
                </div>
              </div>

              <Show when={limitLabel()}>
                <div class="limit-banner">
                  <span>Limit: {limitLabel()}</span>
                  <button type="button" class="btn btn-xs" onClick={() => void runCommand('l')}>
                    Clear
                  </button>
                </div>
              </Show>

              <Show when={showHistory()}>
                <div style={{ padding: '6px 8px', 'border-bottom': '1px solid var(--border)', background: 'var(--background)' }}>
                  <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '4px' }}>
                    <For each={history()}>
                      {(h) => (
                        <button
                          type="button"
                          class="example-chip"
                          onClick={() => {
                            setCmdInput(h);
                            setShowHistory(false);
                            void runCommand(h);
                          }}
                        >
                          {h}
                        </button>
                      )}
                    </For>
                  </div>
                </div>
              </Show>

              <div class="result-list scroller">
                <Show
                  when={searchResult() && searchResult()!.hits.length > 0}
                  fallback={
                    <div style={{ padding: '8px' }}>
                      <EmptyState
                        icon={<Search size={18} />}
                        title="No matching verses"
                        description="Try plain English (e.g., 'present participles of believe in Romans') or open GSE."
                      />
                    </div>
                  }
                >
                  <For each={searchResult()!.hits}>
                    {(hit, idx) => (
                      <div
                        class={`result-item ${idx() > 14 ? 'deferred' : ''} ${activeVerseId() === hit.verse_id ? 'selected' : ''}`}
                        onClick={() => jumpToVerseSmart(hit.verse_id)}
                      >
                        <input
                          type="checkbox"
                          checked={checkedHits().has(hit.verse_id)}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const next = new Set(checkedHits());
                            if (e.currentTarget.checked) next.add(hit.verse_id);
                            else next.delete(hit.verse_id);
                            setCheckedHits(next);
                          }}
                          aria-label={`Select ${hit.reference}`}
                        />
                        <div style={{ flex: 1, 'min-width': 0 }}>
                          <span class="result-ref">{hit.reference}</span>
                          <div
                            class={`result-snippet select-text ${
                              searchResult()!.version_code === 'WLC'
                                ? 'rtl'
                                : searchResult()!.version_code === 'N1904' ||
                                    searchResult()!.version_code === 'LXX' ||
                                    searchResult()!.version_code === 'SRGNT'
                                  ? 'grc'
                                  : ''
                            }`}
                          >
                            {hit.snippet}
                          </div>
                        </div>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </section>
          </Show>

          {/* COL 2: BROWSE WINDOW */}
          <section class={`pane ${morphColors() ? 'morph-colors-on' : ''}`} aria-label="Browse Window">
            <div class="tab-bar browse-tab-bar" style={{ 'justify-content': 'space-between' }}>
              <div style={{ display: 'flex', gap: '3px', 'align-items': 'center', 'flex-wrap': 'wrap' }}>
                <Show when={!showSearchRail() && searchResult()}>
                  {(sr) => (
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => setShowSearchRail(true)}
                      title="Show Search Results panel"
                      style={{ 'margin-right': '4px' }}
                    >
                      <PanelLeft size={12} /> {sr().total_verses} hits
                    </button>
                  )}
                </Show>
                <For each={passageTabs()}>
                  {(tab) => (
                    <button
                      type="button"
                      class={`tab-btn ${activeTabId() === tab.id ? 'active' : ''}`}
                      onClick={() => {
                        batch(() => {
                          setActiveTabId(tab.id);
                          setSearchVersion(tab.version);
                          jumpToVerseSmart(tab.verseId);
                        });
                      }}
                    >
                      {tab.label}
                    </button>
                  )}
                </For>
                <button type="button" class="btn btn-ghost btn-xs" onClick={addPassageTab} title="New passage tab">
                  <Plus size={13} />
                </button>
              </div>
              <BookChapterPicker
                books={books()}
                activeBookId={curRefParts().book}
                activeChapter={curRefParts().chapter}
                activeVerse={curRefParts().verse}
                open={openMenu() === 'book-picker'}
                onToggleOpen={() => setOpenMenu((m) => (m === 'book-picker' ? null : 'book-picker'))}
                onClose={() => setOpenMenu(null)}
                onJumpVerse={jumpToVerseSmart}
                onStepVerse={stepVerse}
                onStepChapter={stepChapter}
              />
            </div>

            <Show when={morphColors()}>
              <div class="morph-legend">
                <span class="m-impv">Imperative</span>
                <span class="m-ptcp">Participle</span>
                <span class="m-subj">Subjunctive</span>
                <span class="m-aor">Aorist</span>
                <span class="m-perf">Perfect</span>
                <span class="m-heb-qal">Qal</span>
                <span class="m-heb-piel">Piel</span>
                <span class="m-heb-hiphil">Hiphil</span>
                <span class="m-heb-niphal">Niphal</span>
              </div>
            </Show>

            <div class="browse-body scroller select-text">
              {/* CENTRAL COLLAPSIBLE PERSONAL TRANSLATION STUDIO */}
              <Show when={showTranslationStudio()}>
                <TranslationStudio
                  activeVerseId={activeVerseId()}
                  reference={curRefDisplay()}
                  originalVerse={origActiveVerse()}
                  store={translationStore()}
                  collapsed={translationCollapsed()}
                  onToggleCollapsed={toggleTranslationStudioCollapsed}
                  onHide={() => {
                    setShowTranslationStudio(false);
                    setJustHidTransTip(true);
                    if (hideTipTimer) window.clearTimeout(hideTipTimer);
                    hideTipTimer = window.setTimeout(() => setJustHidTransTip(false), 3200);
                    try {
                      localStorage.setItem('sw-trans-visible', '0');
                    } catch {}
                  }}
                  onSaveVerse={saveUserTranslationVerse}
                  onDeleteVerse={deleteUserTranslationVerse}
                  onJumpVerse={jumpToVerseSmart}
                  hoveredOrigTokenKey={hoveredKey()}
                  linkedOrigTokenIds={linkedOrigTokenIds()}
                  onHoverOrigToken={(packCode, tokenId) => scheduleHoverInspect(packCode, tokenId)}
                  onHighlightLinkedOrigTokens={(ids) => setLinkedOrigTokenIds(new Set(ids))}
                  isReaderView={browseMode() === 'translation'}
                  onToggleReaderView={() =>
                    setBrowseMode((m) => (m === 'translation' ? 'multi' : 'translation'))
                  }
                  editRequestTick={transEditTick()}
                />
              </Show>

              <Show
                when={browseMode() !== 'translation'}
                fallback={
                  <MyTranslationView
                    origChapter={origChapterView() ?? chapterView()}
                    store={translationStore()}
                    activeVerseId={activeVerseId()}
                    hoveredOrigTokenKey={hoveredKey()}
                    linkedOrigTokenIds={linkedOrigTokenIds()}
                    onSelectVerse={(vid, openEditor) => {
                      setActiveVerseId(vid);
                      if (openEditor) {
                        setShowTranslationStudio(true);
                        setTranslationCollapsed(false);
                        try {
                          localStorage.setItem('sw-trans-visible', '1');
                          localStorage.setItem('sw-trans-collapsed', '0');
                        } catch {}
                        setTransEditTick((t) => t + 1);
                      }
                    }}
                    onJumpVerse={jumpToVerseSmart}
                    onHoverOrigToken={(packCode, tokenId) => scheduleHoverInspect(packCode, tokenId)}
                    onHighlightLinkedOrigTokens={(ids) => setLinkedOrigTokenIds(new Set(ids))}
                    onContextMenuToken={openContextMenu}
                  />
                }
              >
              {/* MULTI-VERSION PARALLEL MODE */}
              <Show when={browseMode() === 'multi'}>
                <div style={{ 'margin-bottom': '16px' }}>
                  <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-bottom': '6px' }}>
                    <span class="pill-label">
                      Active Verse — Parallel ({displayOpts().diff_against_first ? 'Diff ON' : 'Diff OFF'})
                    </span>
                    <Show when={(verseHub()?.commentaries.length ?? 0) > 0}>
                      <button
                        type="button"
                        class="example-chip"
                        onClick={() => (fourColumn() ? setCol4Tab('fathers') : setCol3Tab('fathers'))}
                      >
                        {verseHub()!.commentaries.length} Church Fathers →
                      </button>
                    </Show>
                  </div>
                  <For each={parallelVerses()}>
                    {(vv) => {
                      const hitSet = () => matchedTokensForVerse(vv.verse_id);
                      const placeTokenMap = createMemo(() => {
                        const d = hgData();
                        const idx = hgIndexes();
                        if (!d || !idx) return new Map<number, string>();
                        return matchVerseTokensToPlaces(
                          vv.verse_id,
                          vv.tokens,
                          d,
                          idx.placeById,
                          vv.verse_id === activeVerseId() ? verseHub()?.entities : undefined
                        );
                      });
                      const langCls = vv.language === 'heb' ? 'text-heb' : vv.language === 'grc' ? 'text-grc' : 'text-eng';
                      return (
                        <div class="parallel-card">
                          <div class="parallel-card-head">
                            <div style={{ display: 'flex', 'align-items': 'center', gap: '7px' }}>
                              <Badge variant="outline">{vv.pack_code}</Badge>
                              <span class="result-ref">{vv.reference}</span>
                            </div>
                            <span class="pane-meta">{vv.has_morphology ? 'Morph Tagged' : 'Translation'}</span>
                          </div>
                          <div class={langCls} style={{ direction: vv.is_rtl ? 'rtl' : 'ltr' }}>
                            <Show
                              when={!vv.has_morphology ? vv.diff_spans : null}
                              fallback={
                                <For each={vv.tokens}>
                                  {(tok) => {
                                    const placeId = () => placeTokenMap().get(tok.token_id) ?? null;
                                    const placeObj = () => {
                                      const pid = placeId();
                                      return pid ? hgIndexes()?.placeById.get(pid) ?? null : null;
                                    };
                                    const isLinked = () => {
                                      const pid = placeId();
                                      return Boolean(pid && (hoveredPlaceId() === pid || focusedPlaceId() === pid));
                                    };
                                    return (
                                      <>
                                        <span
                                          class={`tok ${tok.morph_color} ${hoveredKey() === `${vv.pack_code}:${tok.token_id}` ? 'hovered' : ''} ${hitSet().has(tok.token_id) ? 'search-hit' : ''} ${placeId() ? 'tok-place' : ''} ${isLinked() ? 'tok-place-linked' : ''}`}
                                          title={placeObj() ? `Place: ${placeObj()!.name} — click to focus on map` : undefined}
                                          onPointerEnter={() => {
                                            scheduleHoverInspect(vv.pack_code, tok.token_id);
                                            const pid = placeId();
                                            if (pid) setHoveredPlaceId(pid);
                                          }}
                                          onPointerLeave={() => {
                                            const pid = placeId();
                                            if (pid && hoveredPlaceId() === pid) setHoveredPlaceId(null);
                                          }}
                                          onClick={() => {
                                            scheduleHoverInspect(vv.pack_code, tok.token_id);
                                            const pid = placeId();
                                            if (pid) setFocusedPlaceId(pid);
                                          }}
                                          onContextMenu={(e) => openContextMenu(e, vv.pack_code, tok, vv.plain_text)}
                                        >
                                          {tok.surface}
                                        </span>
                                        {formatTokenAfter(vv.language, tok.after)}
                                      </>
                                    );
                                  }}
                                </For>
                              }
                            >
                              {(spans) => (
                                <For each={spans()}>
                                  {(sp) => <span class={sp.changed ? 'diff-changed' : ''}>{sp.text} </span>}
                                </For>
                              )}
                            </Show>
                          </div>
                        </div>
                      );
                    }}
                  </For>
                  <For each={freeParallelVerses()}>
                    {(fv) => (
                      <div class="parallel-card">
                        <div class="parallel-card-head">
                          <div style={{ display: 'flex', 'align-items': 'center', gap: '7px' }}>
                            <Badge variant="accent">{fv.pack_code}</Badge>
                            <span class="result-ref">{fv.reference}</span>
                          </div>
                          <span class="pane-meta">
                            {fv.fromCache ? 'Free Bible API · Cached Offline' : 'Free Bible API · Cached'}
                          </span>
                        </div>
                        <div class="text-eng" style={{ direction: fv.is_rtl ? 'rtl' : 'ltr' }}>
                          {fv.plain_text}
                        </div>
                        <Show when={fv.footnotes.length > 0}>
                          <div class="fbl-footnotes">
                            <For each={fv.footnotes.slice(0, 3)}>
                              {(fn) => <div class="pane-meta">• {fn.text}</div>}
                            </For>
                          </div>
                        </Show>
                      </div>
                    )}
                  </For>
                </div>
              </Show>

              {/* CHAPTER STREAM */}
              <Show when={chapterView()}>
                {(ch) => (
                  <div>
                    <div class="pill-label" style={{ 'margin-bottom': '6px', display: 'block' }}>
                      {ch().book_name} {ch().chapter} — {ch().pack_code}
                    </div>
                    <For each={ch().verses}>
                      {(vv, idx) => {
                        const hitSet = () => matchedTokensForVerse(vv.verse_id);
                        const placeTokenMap = createMemo(() => {
                          const d = hgData();
                          const idxMap = hgIndexes();
                          if (!d || !idxMap) return new Map<number, string>();
                          return matchVerseTokensToPlaces(
                            vv.verse_id,
                            vv.tokens,
                            d,
                            idxMap.placeById,
                            vv.verse_id === activeVerseId() ? verseHub()?.entities : undefined
                          );
                        });
                        const langCls = vv.language === 'heb' ? 'text-heb' : vv.language === 'grc' ? 'text-grc' : 'text-eng';
                        const vnum = unpackVerseId(vv.verse_id).verse;
                        const hlColor = () => highlights()[String(vv.verse_id)] ?? '';
                        return (
                          <div
                            data-verse-id={vv.verse_id}
                            class={`verse-block ${idx() > 14 ? 'deferred' : ''} ${vv.is_rtl ? 'rtl' : ''} ${activeVerseId() === vv.verse_id ? 'active-verse' : ''} ${hlColor() ? `hl-${hlColor()}` : ''}`}
                            onClick={() => setActiveVerseId(vv.verse_id)}
                          >
                            <span class="verse-num">
                              {vnum}
                              <Show when={translationStore()[String(vv.verse_id)]?.text}>
                                <span class="verse-trans-dot" title="You translated this verse">✦</span>
                              </Show>
                            </span>
                            <Show
                              when={browseMode() === 'interlinear'}
                              fallback={
                                <span class={langCls}>
                                  <For each={vv.tokens}>
                                    {(tok) => {
                                      const placeId = () => placeTokenMap().get(tok.token_id) ?? null;
                                      const placeObj = () => {
                                        const pid = placeId();
                                        return pid ? hgIndexes()?.placeById.get(pid) ?? null : null;
                                      };
                                      const isLinked = () => {
                                        const pid = placeId();
                                        return Boolean(pid && (hoveredPlaceId() === pid || focusedPlaceId() === pid));
                                      };
                                      return (
                                        <>
                                          <span
                                            class={`tok ${tok.morph_color} ${hoveredKey() === `${vv.pack_code}:${tok.token_id}` ? 'hovered' : ''} ${linkedOrigTokenIds().has(tok.token_id) ? 'trans-linked-hl' : ''} ${hitSet().has(tok.token_id) ? 'search-hit' : ''} ${placeId() ? 'tok-place' : ''} ${isLinked() ? 'tok-place-linked' : ''}`}
                                            title={placeObj() ? `Place: ${placeObj()!.name} — click to focus on map` : undefined}
                                            onPointerEnter={() => {
                                              scheduleHoverInspect(vv.pack_code, tok.token_id);
                                              const pid = placeId();
                                              if (pid) setHoveredPlaceId(pid);
                                            }}
                                            onPointerLeave={() => {
                                              const pid = placeId();
                                              if (pid && hoveredPlaceId() === pid) setHoveredPlaceId(null);
                                            }}
                                            onClick={() => {
                                              const pid = placeId();
                                              if (pid) setFocusedPlaceId(pid);
                                            }}
                                            onContextMenu={(e) => openContextMenu(e, vv.pack_code, tok, vv.plain_text)}
                                          >
                                            {tok.surface}
                                          </span>
                                          {formatTokenAfter(vv.language, tok.after)}
                                        </>
                                      );
                                    }}
                                  </For>
                                </span>
                              }
                            >
                              <div class={`interlinear-row ${vv.is_rtl ? 'rtl' : ''}`}>
                                <For each={vv.tokens}>
                                  {(tok) => {
                                    const placeId = () => placeTokenMap().get(tok.token_id) ?? null;
                                    const placeObj = () => {
                                      const pid = placeId();
                                      return pid ? hgIndexes()?.placeById.get(pid) ?? null : null;
                                    };
                                    const isLinked = () => {
                                      const pid = placeId();
                                      return Boolean(pid && (hoveredPlaceId() === pid || focusedPlaceId() === pid));
                                    };
                                    return (
                                      <div
                                        class={`interlinear-card ${hoveredKey() === `${vv.pack_code}:${tok.token_id}` ? 'hovered' : ''} ${placeId() ? 'tok-place' : ''} ${isLinked() ? 'tok-place-linked' : ''}`}
                                        title={placeObj() ? `Place: ${placeObj()!.name} — click to focus on map` : undefined}
                                        onPointerEnter={() => {
                                          scheduleHoverInspect(vv.pack_code, tok.token_id);
                                          const pid = placeId();
                                          if (pid) setHoveredPlaceId(pid);
                                        }}
                                        onPointerLeave={() => {
                                          const pid = placeId();
                                          if (pid && hoveredPlaceId() === pid) setHoveredPlaceId(null);
                                        }}
                                        onClick={() => {
                                          const pid = placeId();
                                          if (pid) setFocusedPlaceId(pid);
                                        }}
                                        onContextMenu={(e) => openContextMenu(e, vv.pack_code, tok, vv.plain_text)}
                                      >
                                      <span class={`il-surface ${langCls} ${tok.morph_color}`} style={{ 'font-size': vv.is_rtl ? '1.25rem' : '1rem', 'line-height': 1.3 }}>
                                        {tok.surface}
                                      </span>
                                      <Show when={tok.lemma}>
                                        <span class="il-lemma">{tok.lemma}</span>
                                      </Show>
                                      <Show when={tok.morph_code}>
                                        <span class="il-morph">{tok.morph_code}</span>
                                      </Show>
                                        <Show when={tok.gloss}>
                                          <span class="il-gloss">{tok.gloss}</span>
                                        </Show>
                                      </div>
                                    );
                                  }}
                                </For>
                              </div>
                            </Show>
                          </div>
                        );
                      }}
                    </For>
                  </div>
                )}
              </Show>
              </Show>
            </div>
          </section>

          {/* COL 3: PRIMARY ANALYSIS WINDOW */}
          <AnalysisPane
            paneTitle="Primary Analysis Window"
            activeTab={col3Tab()}
            onTabChange={setCol3Tab}
            analysis={analysis()}
            activeVerseId={activeVerseId()}
            parallelVerses={parallelVerses()}
            freeParallelVerses={freeParallelVerses()}
            pinnedCommentaryIds={pinnedCommentaryIds()}
            verseHub={verseHub()}
            verseSyntax={verseSyntax()}
            verseCollation={verseCollation()}
            activeHighlight={highlights()[String(activeVerseId())] ?? null}
            searchResult={searchResult()}
            books={books()}
            frozen={shiftFrozen()}
            externalAuthorFilter={fatherAuthorOverride()}
            onJumpVerse={jumpToVerseSmart}
            onRunCommand={(cmd, ver) => {
              setCmdInput(cmd);
              void runCommand(cmd, ver);
            }}
            onOpenReport={() => setActiveModal('report')}
            onOpenManuscripts={() => setActiveModal('manuscripts')}
            onOpenPhrasing={() => setActiveModal('phrasing')}
            onOpenThematics={(opts) => {
              setThematicsInitialView(opts?.view ?? 'formations');
              setThematicsSeedLemma(opts?.seedLemma ?? null);
              setActiveModal('thematics');
            }}
            onOpenLibrary={() => setActiveModal('library')}
            onOpenAtlas={(placeName) => {
              setAtlasPlaceQuery(placeName ?? null);
              setAtlasInitialTab('place');
              setActiveModal('atlas');
            }}
          />

          {/* COL 4: SPLIT ANALYSIS WINDOW */}
          <Show when={fourColumn()}>
            <AnalysisPane
              paneTitle="Secondary Analysis Window"
              activeTab={col4Tab()}
              onTabChange={setCol4Tab}
              analysis={analysis()}
              activeVerseId={activeVerseId()}
              parallelVerses={parallelVerses()}
              freeParallelVerses={freeParallelVerses()}
              pinnedCommentaryIds={pinnedCommentaryIds()}
              verseHub={verseHub()}
              verseSyntax={verseSyntax()}
              verseCollation={verseCollation()}
              activeHighlight={highlights()[String(activeVerseId())] ?? null}
              searchResult={searchResult()}
              books={books()}
              frozen={shiftFrozen()}
              onJumpVerse={jumpToVerseSmart}
              onRunCommand={(cmd, ver) => {
                setCmdInput(cmd);
                void runCommand(cmd, ver);
              }}
              onOpenReport={() => setActiveModal('report')}
              onOpenManuscripts={() => setActiveModal('manuscripts')}
              onOpenPhrasing={() => setActiveModal('phrasing')}
              onOpenThematics={(opts) => {
                setThematicsInitialView(opts?.view ?? 'formations');
                setThematicsSeedLemma(opts?.seedLemma ?? null);
                setActiveModal('thematics');
              }}
              onOpenLibrary={() => setActiveModal('library')}
              onOpenAtlas={(placeName) => {
                setAtlasPlaceQuery(placeName ?? null);
                setAtlasInitialTab('place');
                setActiveModal('atlas');
              }}
            />
          </Show>
        </main>

        {/* CONTEXTUAL BOTTOM-RIGHT PASSAGE MAP WIDGET */}
        <Show when={hgData() && hgIndexes() && !activeModal()}>
          <PassageMapWidget
            data={hgData()!}
            indexes={hgIndexes()!}
            articlesPack={hgArticles()}
            activeVerseId={activeVerseId()}
            books={books()}
            verseEntities={verseHub()?.entities ?? []}
            reference={curRefDisplay()}
            hoveredPlaceId={hoveredPlaceId()}
            focusedPlaceId={focusedPlaceId()}
            onHoverPlace={setHoveredPlaceId}
            onFocusPlace={setFocusedPlaceId}
            onJumpVerse={jumpToVerseSmart}
            onSearchCommand={(cmd, ver) => {
              setCmdInput(cmd);
              void runCommand(cmd, ver);
            }}
            onOpenAtlas={(placeName, tab, initialMode) => {
              setAtlasPlaceQuery(placeName);
              setAtlasInitialTab(tab ?? 'place');
              setAtlasInitialMode(initialMode ?? null);
              setActiveModal('atlas');
            }}
          />
        </Show>

        {/* STATUS BAR */}
        <footer class="statusbar">
          <span class="status-ok">{statusMsg()}</span>
          <div style={{ display: 'flex', gap: '8px', 'align-items': 'center' }}>
            <button
              type="button"
              class="example-chip"
              onClick={() => {
                setShowReviewNudge(false);
                setActiveModal('share');
              }}
              title="Share ScriptureWorks or leave an App Store review"
            >
              <Share2 size={11} /> Share &amp; Review
            </button>
            <button
              type="button"
              class="example-chip tabular-nums"
              onClick={() => setActiveModal('perf')}
              title={
                isTauriDesktop()
                  ? 'Open live Native Rust engine performance telemetry & loaded packs'
                  : 'Open live Rust WASM performance telemetry & loaded packs'
              }
            >
              <Zap size={11} /> {allManifests().length}/{Math.max(allManifests().length, 7 + bgTotal())} packs ·{' '}
              {perfLog()[0] ? `${perfLog()[0].op} ${perfLog()[0].ms.toFixed(2)}ms` : `boot ${bootMs()}ms`}
            </button>
            <Show when={updateState()}>
              {(u) => (
                <button
                  type="button"
                  class={`example-chip tabular-nums ${u().status === 'ready' ? 'update-status-chip' : ''}`}
                  onClick={() => setActiveModal('updates')}
                  title="Live updates & version info"
                >
                  <Show
                    when={u().status === 'ready'}
                    fallback={
                      <>
                        {isTauriDesktop()
                          ? `App v${u().currentNativeVersion} · UI v${u().currentUiVersion}`
                          : `Web v${u().currentUiVersion}`}
                      </>
                    }
                  >
                    <span class="update-ready-dot" aria-hidden="true" />
                    {updateLabel(u())} update ready
                  </Show>
                </button>
              )}
            </Show>
            <span>
              {isTauriDesktop() ? 'Native Rust · ' : ''}Free &amp; MIT Open Source · by{' '}
              <a
                href={CREATOR_URL}
                target="_blank"
                rel="noopener noreferrer"
                class="status-creator-link"
              >
                Ryder Wishart
              </a>
            </span>
          </div>
        </footer>

        {/* LIVE UPDATE TOAST (Immediate prompt with Update Now / Ignore) */}
        <Show when={updateState()?.status === 'ready' && !updateState()?.dismissed ? updateState() : null}>
          {(u) => (
            <aside class="review-nudge-card" role="status" aria-label="Software update ready">
              <div class="review-nudge-head">
                <span class="review-nudge-title">
                  <Sparkles size={13} /> {updateLabel(u())} update ready {u().targetVersion}
                </span>
                <button
                  type="button"
                  class="btn btn-xs btn-ghost"
                  aria-label="Ignore this update"
                  onClick={() => void dismissUpdateBanner(u()).then(setUpdateState)}
                >
                  <X size={12} />
                </button>
              </div>
              <p class="review-nudge-copy">
                {u().kind === 'native'
                  ? 'Restart to install the new desktop app.'
                  : isTauriDesktop()
                    ? 'Restart to apply this update. Your desktop app version stays the same.'
                    : 'Reload this page to use the new web app.'}
                <Show when={u().notes}> {u().notes}</Show>
              </p>
              <div class="review-nudge-actions">
                <button
                  type="button"
                  class="btn btn-xs btn-primary"
                  disabled={restartingUpdate()}
                  onClick={() => {
                    setRestartingUpdate(true);
                    void applyUpdateAndRestart().catch((err) => {
                      setRestartingUpdate(false);
                      setStatusMsg(err instanceof Error ? err.message : String(err));
                    });
                  }}
                >
                  <RefreshCw size={11} class={restartingUpdate() ? 'spin' : ''} />
                  {restartingUpdate()
                    ? 'Updating…'
                    : isTauriDesktop()
                      ? 'Update & Restart'
                      : 'Update & Reload'}
                </button>
                <button
                  type="button"
                  class="btn btn-xs"
                  onClick={() => void dismissUpdateBanner(u()).then(setUpdateState)}
                >
                  Ignore
                </button>
                <button
                  type="button"
                  class="btn btn-xs btn-ghost"
                  onClick={() => setActiveModal('updates')}
                >
                  Details
                </button>
              </div>
            </aside>
          )}
        </Show>

        <ReviewNudgeBanner
          visible={showReviewNudge() && !(updateState()?.status === 'ready' && !updateState()?.dismissed)}
          onOpenShare={() => {
            setShowReviewNudge(false);
            setActiveModal('share');
          }}
          onSnooze={() => {
            snoozeReviewNudge();
            setShowReviewNudge(false);
          }}
          onDismissForever={() => {
            dismissReviewNudgeForever();
            setShowReviewNudge(false);
          }}
        />

        {/* RIGHT-CLICK CONTEXT MENU POPOVER */}
        <span ref={menuAnchorRef} class="menu-anchor" />
        <div ref={ctxPopoverRef} id="word-context-menu" {...({ popover: 'auto' } as any)}>
          <Show when={ctxToken()}>
            {(ctx) => (
              <>
                <div class="ctx-head">
                  <strong style={{ color: 'var(--foreground)' }}>{ctx().token.surface}</strong>
                  <span>{ctx().token.morph_code || ctx().packCode}</span>
                </div>
                <button
                  type="button"
                  class="ctx-btn"
                  onClick={() => {
                    ctxPopoverRef?.hidePopover();
                    const q = `.${ctx().token.lemma || ctx().token.surface}`;
                    setCmdInput(q);
                    void runCommand(q, ctx().packCode);
                  }}
                >
                  Search Lemma in {ctx().packCode}
                </button>
                <button
                  type="button"
                  class="ctx-btn"
                  onClick={() => {
                    ctxPopoverRef?.hidePopover();
                    const q = `.=${ctx().token.surface}`;
                    setCmdInput(q);
                    void runCommand(q, ctx().packCode);
                  }}
                >
                  Search Exact Form ({ctx().token.surface})
                </button>
                <Show when={ctx().token.strong}>
                  <button
                    type="button"
                    class="ctx-btn"
                    onClick={() => {
                      ctxPopoverRef?.hidePopover();
                      const q = `.${ctx().token.strong}`;
                      setCmdInput(q);
                      void runCommand(q, ctx().packCode);
                    }}
                  >
                    Search Strong’s ({ctx().token.strong})
                  </button>
                </Show>
                <Show when={ctx().packCode === 'N1904' && ctx().token.lemma}>
                  <button
                    type="button"
                    class="ctx-btn"
                    onClick={() => {
                      ctxPopoverRef?.hidePopover();
                      const q = `.${ctx().token.lemma}`;
                      setCmdInput(q);
                      void runCommand(q, 'LXX');
                    }}
                  >
                    Bridge → Search Lemma in LXX
                  </button>
                </Show>
                <div class="ctx-highlight-row">
                  <span class="pane-meta">Highlight:</span>
                  <For each={['amber', 'blue', 'emerald', 'rose', 'violet']}>
                    {(col) => (
                      <button
                        type="button"
                        class={`hl-swatch hl-swatch-${col}`}
                        title={`Highlight verse (${col})`}
                        onClick={() => {
                          setVerseHighlight(activeVerseId(), col);
                          ctxPopoverRef?.hidePopover();
                        }}
                      />
                    )}
                  </For>
                  <button
                    type="button"
                    class="btn btn-xs btn-ghost"
                    title="Clear highlight"
                    onClick={() => {
                      setVerseHighlight(activeVerseId(), null);
                      ctxPopoverRef?.hidePopover();
                    }}
                  >
                    ×
                  </button>
                </div>
                <button
                  type="button"
                  class="ctx-btn"
                  onClick={() => {
                    ctxPopoverRef?.hidePopover();
                    setCol3Tab('syntax');
                  }}
                >
                  Open Syntax &amp; Clause Tree
                </button>
                <button
                  type="button"
                  class="ctx-btn"
                  onClick={() => {
                    ctxPopoverRef?.hidePopover();
                    setActiveModal('thematics');
                  }}
                >
                  Open Thematic Formations Graph
                </button>
                <button
                  type="button"
                  class="ctx-btn"
                  onClick={() => {
                    ctxPopoverRef?.hidePopover();
                    setActiveModal('report');
                  }}
                >
                  Open Exegetical Dossier
                </button>
                <button
                  type="button"
                  class="ctx-btn"
                  onClick={() => {
                    ctxPopoverRef?.hidePopover();
                    void navigator.clipboard.writeText(ctx().verseText);
                    setStatusMsg('Copied verse text to clipboard');
                  }}
                >
                  Copy Verse Text
                </button>
              </>
            )}
          </Show>
        </div>

        {/* ALL POWER-TOOL MODALS */}
        <ToolModals
          modal={activeModal()}
          onClose={() => {
            setActiveModal(null);
            setAtlasPlaceQuery(null);
            setAtlasInitialTab(null);
            setAtlasInitialMode(null);
            setThematicsInitialView(null);
            setThematicsSeedLemma(null);
          }}
          atlasPlaceQuery={atlasPlaceQuery()}
          atlasInitialTab={atlasInitialTab()}
          atlasInitialMode={atlasInitialMode()}
          thematicsInitialView={thematicsInitialView()}
          thematicsSeedLemma={thematicsSeedLemma()}
          books={books()}
          textPacks={textPacks()}
          allManifests={allManifests()}
          activeVersion={searchVersion()}
          activeVerseId={activeVerseId()}
          parallelVerses={parallelVerses()}
          verseHub={verseHub()}
          verseSyntax={verseSyntax()}
          displayOpts={displayOpts()}
          gsePresets={gsePresets()}
          synopsisCatalog={synopsisCatalog()}
          searchResult={searchResult()}
          checkedHits={checkedHits()}
          perfLog={perfLog()}
          bootMs={bootMs()}
          updateState={updateState()}
          onUpdateStateChange={setUpdateState}
          pinnedFreeTranslations={pinnedFreeTranslations()}
          onToggleFreeTranslation={toggleFreeTranslation}
          pinnedCommentaryIds={pinnedCommentaryIds()}
          onToggleCommentary={toggleFreeCommentary}
          onApplySearchResult={(res) => {
            batch(() => {
              setSearchResult(res);
              setSearchVersion(res.version_code);
              setCheckedHits(new Set<number>());
              setShowSearchRail(true);
              if (res.hits.length > 0) jumpToVerseSmart(res.hits[0].verse_id);
              setStatusMsg(`${res.query} → ${res.total_verses} verses (${res.total_hits} hits) in ${res.elapsedMs}ms`);
            });
          }}
          onJumpVerse={jumpToVerseSmart}
          onRunCommand={(cmd, ver) => {
            setCmdInput(cmd);
            void runCommand(cmd, ver);
          }}
          onOpenModal={setActiveModal}
        />
      </div>
    </Show>
  );
}
