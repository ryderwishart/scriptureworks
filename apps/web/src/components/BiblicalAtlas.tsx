import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount } from 'solid-js';
import {
  BookOpen,
  Compass,
  ExternalLink,
  Globe,
  Layers,
  MapPin,
  Mountain,
  Navigation,
  Route,
  Scale,
  ScrollText,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-solid';
import { Badge, SegmentTabs } from './ui';
import { Terrain3DView } from './Terrain3DView';
import { engineClient } from '../worker/client';
import {
  ensureDemForBounds,
  formatElevation,
  renderHillshade2D,
  sampleElevationMeters,
} from '../lib/terrainDem';
import {
  BOOK_ID_TO_OSIS,
  POLITY_COLORS,
  buildHgIndexes,
  formatAstroYear,
  formatOsisDisplay,
  inferChapterYear,
  parseOsisRef,
  ringCentroid,
} from '../lib/historyGlobe';
import {
  unpackVerseId,
  type BookMeta,
  type EntityEntry,
  type HgArticle,
  type HgBattle,
  type HgEvent,
  type HgPlace,
  type HgQuestion,
  type HgTour,
  type HistoryGlobeArticlesPack,
  type HistoryGlobeDataPack,
} from '../types';

type DossierTab = 'place' | 'article' | 'ancient' | 'tours' | 'timeline';

interface BiblicalAtlasProps {
  activeVerseId: number;
  books: BookMeta[];
  verseEntities: EntityEntry[];
  reference: string;
  initialPlaceQuery?: string | null;
  initialTab?: DossierTab | null;
  initialMode?: AtlasMode | null;
  onJumpVerse: (verseId: number) => void;
  onSearchPlace: (name: string) => void;
  onRunCommand?: (cmd: string, targetVersion?: string) => void;
}

type AtlasMode = '3d' | 'offline' | 'online';
type RegionPreset = 'levant' | 'jericho' | 'galilee' | 'med' | 'ane' | 'world';
type TimelineSubTab = 'events' | 'qa';

interface CameraState {
  centerLon: number;
  centerLat: number;
  lonSpan: number;
}

const SVG_W = 760;
const SVG_H = 460;
const MIN_YEAR = -3499;
const MAX_YEAR = 1300;

const REGION_CAMERAS: Record<RegionPreset, CameraState> = {
  levant: { centerLon: 35.2, centerLat: 32.15, lonSpan: 4.2 },
  jericho: { centerLon: 35.33, centerLat: 31.78, lonSpan: 1.45 },
  galilee: { centerLon: 35.62, centerLat: 33.02, lonSpan: 1.9 },
  med: { centerLon: 26.5, centerLat: 36.2, lonSpan: 31.0 },
  ane: { centerLon: 40.5, centerLat: 33.2, lonSpan: 24.0 },
  world: { centerLon: 24.0, centerLat: 33.5, lonSpan: 64.0 },
};

const QUICK_ERAS: { label: string; year: number }[] = [
  { label: 'Patriarchs 1900 BC', year: -1899 },
  { label: 'Exodus 1445 BC', year: -1444 },
  { label: 'David 970 BC', year: -969 },
  { label: 'Assyria 722 BC', year: -721 },
  { label: 'Exile 586 BC', year: -585 },
  { label: 'Persia 450 BC', year: -449 },
  { label: 'Jesus AD 30', year: 30 },
  { label: 'Paul AD 50', year: 50 },
  { label: 'Rome AD 70', year: 70 },
];

function clampCamera(cam: CameraState): CameraState {
  const lonSpan = Math.max(1.2, Math.min(72, cam.lonSpan));
  const centerLon = Math.max(-10, Math.min(62, cam.centerLon));
  const centerLat = Math.max(18, Math.min(48, cam.centerLat));
  return { centerLon, centerLat, lonSpan };
}

export function BiblicalAtlas(props: BiblicalAtlasProps) {
  const [dataPack, setDataPack] = createSignal<HistoryGlobeDataPack | null>(null);
  const [articlesPack, setArticlesPack] = createSignal<HistoryGlobeArticlesPack | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [loadError, setLoadError] = createSignal<string | null>(null);

  const [mode, setMode] = createSignal<AtlasMode>(props.initialMode ?? '3d');
  const [camera, setCamera] = createSignal<CameraState>(REGION_CAMERAS.levant);
  const [year, setYear] = createSignal<number>(30);
  const [yearPinned, setYearPinned] = createSignal(false);

  const [showRelief, setShowRelief] = createSignal(true);
  const [demRevision2d, setDemRevision2d] = createSignal(0);
  const [showBorders, setShowBorders] = createSignal(true);
  const [showRivers, setShowRivers] = createSignal(true);
  const [showRoads, setShowRoads] = createSignal(true);
  const [showAllPlaces, setShowAllPlaces] = createSignal(true);

  const [searchQuery, setSearchQuery] = createSignal('');
  const [selectedPlaceId, setSelectedPlaceId] = createSignal<string | null>(null);
  const [hoveredPinId, setHoveredPinId] = createSignal<string | null>(null);
  const [pinTooltipOpen, setPinTooltipOpen] = createSignal(false);
  const [entityLookupCache, setEntityLookupCache] = createSignal<Record<string, EntityEntry | null>>({});
  const [dossierTab, setDossierTab] = createSignal<DossierTab>('place');
  const [timelineSubTab, setTimelineSubTab] = createSignal<TimelineSubTab>('events');
  const [timelineFilter, setTimelineFilter] = createSignal('');
  const [nearYearOnly, setNearYearOnly] = createSignal(false);
  const [expandedQuestionId, setExpandedQuestionId] = createSignal<string | null>(null);

  const [tourSearch, setTourSearch] = createSignal('');
  const [activeTourId, setActiveTourId] = createSignal<string | null>(null);
  const [activeStopIdx, setActiveStopIdx] = createSignal(0);

  const [showLicenses, setShowLicenses] = createSignal(false);

  // Panning state for SVG map & 2D relief canvas ref
  let svgRef: SVGSVGElement | undefined;
  let reliefCanvasRef: HTMLCanvasElement | undefined;
  let dragState: { startX: number; startY: number; startCam: CameraState; moved: boolean } | null = null;
  let suppressNextPinClick = false;

  // Online 3D Globe iframe ref + readiness
  let globeIframeRef: HTMLIFrameElement | undefined;
  const [globeReady, setGlobeReady] = createSignal(false);

  onMount(() => {
    void (async () => {
      try {
        const [data, arts] = await Promise.all([
          engineClient.getHistoryGlobeData(),
          engineClient.getHistoryGlobeArticles(),
        ]);
        if (!data) {
          setLoadError('Offline geography pack (history-globe-data.json) is not available.');
        } else {
          setDataPack(data);
        }
        if (arts) {
          setArticlesPack(arts);
        }
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    })();

    const onWindowMsg = (ev: MessageEvent) => {
      if (ev.origin !== 'https://historyglobe.app') return;
      if (!globeIframeRef || ev.source !== globeIframeRef.contentWindow) return;
      const msg = ev.data as { type?: string; osis?: string; place?: string } | null;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'hg:ready') {
        setGlobeReady(true);
        postGlobeView();
      } else if (msg.type === 'hg:place-clicked' && typeof msg.place === 'string') {
        setSelectedPlaceId(msg.place);
      } else if (msg.type === 'hg:verse-clicked' && typeof msg.osis === 'string') {
        const vid = parseOsisRef(msg.osis);
        if (vid) props.onJumpVerse(vid);
      }
    };
    window.addEventListener('message', onWindowMsg);
    onCleanup(() => window.removeEventListener('message', onWindowMsg));
  });

  // Fast in-memory indexes
  const hgIndexes = createMemo(() => {
    const data = dataPack();
    return data ? buildHgIndexes(data) : null;
  });

  const placeById = createMemo(() => hgIndexes()?.placeById ?? new Map<string, HgPlace>());
  const versesByPlace = createMemo(() => hgIndexes()?.versesByPlace ?? new Map<string, number[]>());

  const versePlaceIds = createMemo(() => {
    const data = dataPack();
    const set = new Set<string>();
    if (!data) return set;
    const direct = data.versePlaces[String(props.activeVerseId)] ?? [];
    for (const pid of direct) set.add(pid);

    if (set.size === 0 && props.verseEntities.length > 0) {
      const entityNames = new Set(
        props.verseEntities.filter((e) => e.kind === 'Place').map((e) => e.name.toLowerCase())
      );
      for (const p of data.places) {
        if (entityNames.has(p.name.toLowerCase())) set.add(p.id);
      }
    }
    return set;
  });

  const chapterPlaceIds = createMemo(() => {
    const idx = hgIndexes();
    const set = new Set<string>();
    if (!idx) return set;
    const cur = unpackVerseId(props.activeVerseId);
    for (const item of idx.chapterPlaces.get(`${cur.book}:${cur.chapter}`) ?? []) {
      set.add(item.placeId);
    }
    return set;
  });

  const inferredVerseYear = createMemo(() => {
    const data = dataPack();
    if (!data) return 30;
    const { book, chapter } = unpackVerseId(props.activeVerseId);
    return inferChapterYear(data, book, chapter);
  });

  // Sync timeline year automatically when active verse changes (unless manually scrubbed)
  createEffect(() => {
    const y = inferredVerseYear();
    if (!yearPinned()) {
      setYear(y);
    }
  });

  // Apply initialTab & initialMode when opened from widget links (Article / Ancient / 3D)
  createEffect(() => {
    if (props.initialTab) {
      setDossierTab(props.initialTab);
    }
  });

  createEffect(() => {
    if (props.initialMode) {
      setMode(props.initialMode);
    }
  });

  // Apply initialPlaceQuery when opened from a specific place chip
  createEffect(() => {
    const q = props.initialPlaceQuery?.trim();
    const data = dataPack();
    if (!q || !data) return;
    const ql = q.toLowerCase();
    const exact = data.places.find((p) => p.name.toLowerCase() === ql);
    const partial = exact ?? data.places.find((p) => p.name.toLowerCase().includes(ql));
    if (partial) {
      focusPlace(partial, true);
    } else {
      setSearchQuery(q);
    }
  });

  // Default selected place from active verse when nothing selected yet
  const selectedPlace = createMemo<HgPlace | null>(() => {
    const map = placeById();
    const sel = selectedPlaceId();
    if (sel && map.has(sel)) return map.get(sel)!;
    for (const pid of versePlaceIds()) {
      const p = map.get(pid);
      if (p) return p;
    }
    for (const pid of chapterPlaceIds()) {
      const p = map.get(pid);
      if (p) return p;
    }
    return map.get('a15257a') ?? dataPack()?.places[0] ?? null; // Jerusalem fallback
  });

  // Active map annotation tooltip place (hovered pin OR clicked pin)
  const tooltipPlace = createMemo<HgPlace | null>(() => {
    const map = placeById();
    const hov = hoveredPinId();
    if (hov && map.has(hov)) return map.get(hov)!;
    if (pinTooltipOpen()) return selectedPlace();
    return null;
  });

  const tooltipEntity = createMemo<EntityEntry | null>(() => {
    const p = tooltipPlace();
    if (!p) return null;
    const pLow = p.name.toLowerCase();
    const tipnrPrefix = p.tipnr ? p.tipnr.split('@')[0].replace(/_/g, ' ').toLowerCase() : '';
    const direct = props.verseEntities.find(
      (e) =>
        e.kind === 'Place' &&
        (e.name.toLowerCase() === pLow ||
          (tipnrPrefix && e.name.toLowerCase() === tipnrPrefix) ||
          e.name.toLowerCase().includes(pLow))
    );
    if (direct) return direct;
    return entityLookupCache()[p.id] ?? null;
  });

  createEffect(() => {
    const p = tooltipPlace();
    if (!p || tooltipEntity() || p.id in entityLookupCache()) return;
    const pid = p.id;
    const query = p.name;
    void engineClient
      .searchEntities(query, 6)
      .then((hits) => {
        const ql = query.toLowerCase();
        const match =
          hits.find((h) => h.kind === 'Place' && h.name.toLowerCase() === ql) ??
          hits.find((h) => h.kind === 'Place') ??
          null;
        setEntityLookupCache((prev) => ({ ...prev, [pid]: match }));
      })
      .catch(() => {
        setEntityLookupCache((prev) => ({ ...prev, [pid]: null }));
      });
  });

  const activeArticle = createMemo<HgArticle | null>(() => {
    const p = selectedPlace();
    const arts = articlesPack();
    if (!p || !arts) return null;
    return arts.articles[p.id] ?? null;
  });

  const activeAncientNotes = createMemo(() => {
    const p = selectedPlace();
    const data = dataPack();
    if (!p || !data) return [];
    return data.ancient[p.id] ?? [];
  });

  const placeQuestions = createMemo<HgQuestion[]>(() => {
    const arts = articlesPack();
    if (!arts) return [];
    const p = selectedPlace();
    const qFilter = timelineFilter().trim().toLowerCase();
    return arts.questions.filter((q) => {
      if (qFilter) {
        return (
          q.question.toLowerCase().includes(qFilter) ||
          q.answer.some((para) => para.toLowerCase().includes(qFilter))
        );
      }
      if (p && q.map?.place === p.id) return true;
      if (p && q.question.toLowerCase().includes(p.name.toLowerCase())) return true;
      return !qFilter;
    });
  });

  const activeTour = createMemo<HgTour | null>(() => {
    const id = activeTourId();
    if (!id) return null;
    return dataPack()?.tours.find((t) => t.id === id) ?? null;
  });

  // Projection helpers (cos-latitude corrected equirectangular)
  const viewBounds = createMemo(() => {
    const cam = camera();
    const cosLat = Math.max(0.45, Math.cos((cam.centerLat * Math.PI) / 180));
    const latSpan = cam.lonSpan * (SVG_H / SVG_W) * cosLat;
    return {
      minLon: cam.centerLon - cam.lonSpan / 2,
      maxLon: cam.centerLon + cam.lonSpan / 2,
      minLat: cam.centerLat - latSpan / 2,
      maxLat: cam.centerLat + latSpan / 2,
      lonSpan: cam.lonSpan,
      latSpan,
    };
  });

  function project(lon: number, lat: number): { x: number; y: number } {
    const b = viewBounds();
    const x = ((lon - b.minLon) / b.lonSpan) * SVG_W;
    const y = (1 - (lat - b.minLat) / b.latSpan) * SVG_H;
    return { x, y };
  }

  function ringToPath(ring: [number, number][], close: boolean): string {
    if (ring.length === 0) return '';
    let d = '';
    for (let i = 0; i < ring.length; i++) {
      const pt = project(ring[i][0], ring[i][1]);
      d += `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
    }
    return close ? `${d}Z` : d;
  }

  // Trigger DEM loading & render 2D shaded hillshade behind SVG when in 2D relief mode
  createEffect(() => {
    const b = viewBounds();
    const data = dataPack();
    const m = mode();
    const reliefOn = showRelief();
    const _rev = demRevision2d();
    if (m !== 'offline' || !reliefOn || !data) return;
    void ensureDemForBounds(b, () => {
      setDemRevision2d((n) => n + 1);
    }).then(() => {
      if (reliefCanvasRef && mode() === 'offline' && showRelief()) {
        renderHillshade2D(reliefCanvasRef, b, data.layers.land, { exaggeration: 2.5 });
      }
    });
  });

  function focusPlace(place: HgPlace, zoomCloser = false) {
    setSelectedPlaceId(place.id);
    setCamera((prev) =>
      clampCamera({
        centerLon: place.lon,
        centerLat: place.lat,
        lonSpan: zoomCloser ? Math.min(prev.lonSpan, 6.5) : prev.lonSpan,
      })
    );
  }

  function selectTour(tour: HgTour) {
    setActiveTourId(tour.id);
    setActiveStopIdx(0);
    setYear(tour.year);
    setYearPinned(true);

    // Compute camera bounds covering all stops of this tour
    const map = placeById();
    const pts: [number, number][] = [];
    for (const st of tour.stops) {
      if (st.site) pts.push([st.site.lon, st.site.lat]);
      else if (st.place && map.has(st.place)) {
        const p = map.get(st.place)!;
        pts.push([p.lon, p.lat]);
      }
    }
    if (pts.length > 0) {
      let minLon = Infinity;
      let maxLon = -Infinity;
      let minLat = Infinity;
      let maxLat = -Infinity;
      for (const [lo, la] of pts) {
        if (lo < minLon) minLon = lo;
        if (lo > maxLon) maxLon = lo;
        if (la < minLat) minLat = la;
        if (la > maxLat) maxLat = la;
      }
      const span = Math.max(3.8, (maxLon - minLon) * 1.45, (maxLat - minLat) * 2.2);
      setCamera(
        clampCamera({
          centerLon: (minLon + maxLon) / 2,
          centerLat: (minLat + maxLat) / 2,
          lonSpan: span,
        })
      );
    }
    const first = tour.stops[0];
    if (first?.place) setSelectedPlaceId(first.place);
  }

  function stepTour(idx: number) {
    const t = activeTour();
    if (!t || t.stops.length === 0) return;
    const clamped = Math.max(0, Math.min(t.stops.length - 1, idx));
    setActiveStopIdx(clamped);
    const st = t.stops[clamped];
    if (st.place && placeById().has(st.place)) {
      focusPlace(placeById().get(st.place)!, false);
    } else if (st.site) {
      setCamera((prev) => clampCamera({ ...prev, centerLon: st.site!.lon, centerLat: st.site!.lat }));
    }
  }

  // Visible polities for current year
  const activePolities = createMemo(() => {
    const data = dataPack();
    if (!data || !showBorders()) return [];
    const y = year();
    return data.layers.polities.filter((p) => p.y0 <= y && p.y1 >= y);
  });

  // Search matches across all 1,271 places
  const searchMatches = createMemo(() => {
    const q = searchQuery().trim().toLowerCase();
    const data = dataPack();
    if (!q || !data) return [];
    const out: HgPlace[] = [];
    for (const p of data.places) {
      if (
        p.name.toLowerCase().includes(q) ||
        (p.where && p.where.toLowerCase().includes(q)) ||
        (p.tipnr && p.tipnr.toLowerCase().includes(q))
      ) {
        out.push(p);
      }
    }
    out.sort((a, b) => {
      const aExact = a.name.toLowerCase() === q ? 0 : a.name.toLowerCase().startsWith(q) ? 1 : 2;
      const bExact = b.name.toLowerCase() === q ? 0 : b.name.toLowerCase().startsWith(q) ? 1 : 2;
      if (aExact !== bExact) return aExact - bExact;
      return b.verses - a.verses;
    });
    return out.slice(0, 40);
  });

  // Visible places rendered on map (density-capped by zoom for crisp readability)
  const visiblePlaces = createMemo(() => {
    const data = dataPack();
    if (!data) return [];
    const b = viewBounds();
    const vSet = versePlaceIds();
    const cSet = chapterPlaceIds();
    const selId = selectedPlace()?.id ?? null;
    const matchIds = new Set(searchMatches().map((p) => p.id));
    const qActive = searchQuery().trim().length > 0;

    // Max background places scales smoothly so map stays fast & legible
    const minVerses = b.lonSpan > 35 ? 12 : b.lonSpan > 16 ? 5 : b.lonSpan > 7 ? 2 : 1;
    const inView: HgPlace[] = [];
    const bg: HgPlace[] = [];

    for (const p of data.places) {
      if (p.lon < b.minLon || p.lon > b.maxLon || p.lat < b.minLat || p.lat > b.maxLat) continue;
      const priority = vSet.has(p.id) || cSet.has(p.id) || p.id === selId || matchIds.has(p.id);
      if (priority) {
        inView.push(p);
      } else if (showAllPlaces() && !qActive && p.verses >= minVerses) {
        bg.push(p);
      }
    }
    bg.sort((a, b2) => b2.verses - a.verses);
    return [...bg.slice(0, 140), ...inView];
  });

  // Tour segments for SVG route rendering
  const tourSegments = createMemo(() => {
    const tour = activeTour();
    const map = placeById();
    if (!tour) return { legs: [] as { d: string; sea: boolean }[], markers: [] as { x: number; y: number; idx: number; label: string }[] };
    const stopCoords: ({ lon: number; lat: number; label: string } | null)[] = tour.stops.map((st) => {
      if (st.site) return { lon: st.site.lon, lat: st.site.lat, label: st.site.name };
      if (st.place && map.has(st.place)) {
        const p = map.get(st.place)!;
        return { lon: p.lon, lat: p.lat, label: p.name };
      }
      return null;
    });

    const legs: { d: string; sea: boolean }[] = [];
    for (let i = 1; i < tour.stops.length; i++) {
      const prev = stopCoords[i - 1];
      const cur = stopCoords[i];
      if (!prev || !cur) continue;
      const pts: [number, number][] = [[prev.lon, prev.lat]];
      if (tour.stops[i].via) {
        for (const v of tour.stops[i].via!) pts.push(v);
      }
      pts.push([cur.lon, cur.lat]);
      legs.push({
        d: ringToPath(pts, false),
        sea: Boolean(tour.stops[i].sea),
      });
    }

    const markers = stopCoords
      .map((sc, idx) => {
        if (!sc) return null;
        const pt = project(sc.lon, sc.lat);
        return { x: pt.x, y: pt.y, idx, label: sc.label };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);

    return { legs, markers };
  });

  // Filtered events & battles
  const timelineItems = createMemo(() => {
    const data = dataPack();
    if (!data) return [];
    const q = timelineFilter().trim().toLowerCase();
    const curY = year();
    const list: ({ kind: 'event'; item: HgEvent } | { kind: 'battle'; item: HgBattle })[] = [];
    for (const ev of data.events) {
      if (nearYearOnly() && Math.abs(ev.year - curY) > 100) continue;
      if (q && !ev.title.toLowerCase().includes(q) && !(ev.ref && ev.ref.toLowerCase().includes(q))) continue;
      list.push({ kind: 'event', item: ev });
    }
    for (const b of data.battles) {
      if (nearYearOnly() && Math.abs(b.year - curY) > 100) continue;
      if (
        q &&
        !b.title.toLowerCase().includes(q) &&
        !(b.sides && b.sides.toLowerCase().includes(q)) &&
        !(b.ref && b.ref.toLowerCase().includes(q))
      ) {
        continue;
      }
      list.push({ kind: 'battle', item: b });
    }
    list.sort((a, b) => a.item.year - b.item.year);
    return list.slice(0, 120);
  });

  const filteredTours = createMemo(() => {
    const data = dataPack();
    if (!data) return [];
    const q = tourSearch().trim().toLowerCase();
    const sel = selectedPlace();
    const list = data.tours.filter((t) => {
      if (q) {
        return (
          t.title.toLowerCase().includes(q) ||
          t.stops.some((s) => (s.note && s.note.toLowerCase().includes(q)) || (s.ref && s.ref.toLowerCase().includes(q)))
        );
      }
      return true;
    });
    if (!q && sel) {
      return [...list].sort((a, b) => {
        const aHas = a.stops.some((s) => s.place === sel.id) ? 0 : 1;
        const bHas = b.stops.some((s) => s.place === sel.id) ? 0 : 1;
        return aHas - bHas || a.year - b.year;
      });
    }
    return list;
  });

  // Format OSIS string for History Globe embed URL / postMessage
  const currentOsisChapter = createMemo(() => {
    const u = unpackVerseId(props.activeVerseId);
    const osisBook = BOOK_ID_TO_OSIS[u.book];
    return osisBook ? `${osisBook}.${u.chapter}` : 'Acts.16';
  });

  const embedUrl = createMemo(() => {
    const params = new URLSearchParams({
      embed: '1',
      locale: 'en',
      year: String(year()),
    });
    const sel = selectedPlace();
    if (sel) params.set('place', sel.id);
    const tour = activeTour();
    if (tour) params.set('tour', tour.id);
    else if (!sel) params.set('ref', currentOsisChapter());
    return `https://historyglobe.app/?${params.toString()}`;
  });

  function postGlobeView() {
    if (!globeIframeRef?.contentWindow || !globeReady()) return;
    const view: Record<string, unknown> = { year: year(), locale: 'en' };
    const sel = selectedPlace();
    if (sel) view.place = sel.id;
    const tour = activeTour();
    if (tour) {
      view.tour = tour.id;
      view.stop = activeStopIdx() + 1;
    }
    globeIframeRef.contentWindow.postMessage(
      { v: 1, type: 'hg:set-view', view },
      'https://historyglobe.app'
    );
  }

  function formatVerseIdLabel(vid: number): string {
    const { book, chapter, verse } = unpackVerseId(vid);
    const bName = props.books.find((b) => b.id === book)?.usfm ?? `Book ${book}`;
    return `${bName} ${chapter}:${verse}`;
  }

  function zoomBy(factor: number) {
    setCamera((prev) => clampCamera({ ...prev, lonSpan: prev.lonSpan * factor }));
  }

  function handlePointerDown(ev: PointerEvent) {
    if (ev.button !== 0 || !svgRef) return;
    dragState = {
      startX: ev.clientX,
      startY: ev.clientY,
      startCam: camera(),
      moved: false,
    };
  }

  function handlePointerMove(ev: PointerEvent) {
    if (!dragState || !svgRef) return;
    const dx = ev.clientX - dragState.startX;
    const dy = ev.clientY - dragState.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragState.moved = true;
    }
    if (!dragState.moved) return;
    const rect = svgRef.getBoundingClientRect();
    const b = viewBounds();
    const dLon = (-dx / Math.max(1, rect.width)) * b.lonSpan;
    const dLat = (dy / Math.max(1, rect.height)) * b.latSpan;
    setCamera(
      clampCamera({
        centerLon: dragState.startCam.centerLon + dLon,
        centerLat: dragState.startCam.centerLat + dLat,
        lonSpan: dragState.startCam.lonSpan,
      })
    );
  }

  function handlePointerUp() {
    if (dragState?.moved) {
      suppressNextPinClick = true;
      setTimeout(() => {
        suppressNextPinClick = false;
      }, 60);
    }
    dragState = null;
  }

  function handleWheel(ev: WheelEvent) {
    ev.preventDefault();
    const factor = ev.deltaY > 0 ? 1.18 : 0.85;
    zoomBy(factor);
  }

  return (
    <div class="atlas-root">
      {/* Top Control Bar */}
      <div class="atlas-toolbar">
        <div style={{ display: 'flex', 'align-items': 'center', gap: '8px', 'flex-wrap': 'wrap' }}>
          <SegmentTabs
            ariaLabel="Atlas display mode"
            value={mode()}
            onChange={(v) => setMode(v)}
            options={[
              { value: '3d', label: '3D Topography' },
              { value: 'offline', label: '2D Relief Atlas' },
              { value: 'online', label: 'Online Globe' },
            ]}
          />

          <Show when={mode() !== 'online'}>
            <div class="atlas-preset-group">
              <button type="button" class="btn btn-xs" onClick={() => setCamera(REGION_CAMERAS.jericho)}>
                Jerusalem → Jericho
              </button>
              <button type="button" class="btn btn-xs" onClick={() => setCamera(REGION_CAMERAS.galilee)}>
                Galilee &amp; Hermon
              </button>
              <button type="button" class="btn btn-xs" onClick={() => setCamera(REGION_CAMERAS.levant)}>
                Holy Land
              </button>
              <button type="button" class="btn btn-xs" onClick={() => setCamera(REGION_CAMERAS.med)}>
                Eastern Med &amp; Paul
              </button>
              <button type="button" class="btn btn-xs" onClick={() => setCamera(REGION_CAMERAS.ane)}>
                Near East
              </button>
              <button type="button" class="btn btn-xs" onClick={() => setCamera(REGION_CAMERAS.world)}>
                Full World
              </button>
            </div>
          </Show>
        </div>

        <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'flex-wrap': 'wrap' }}>
          <Show when={mode() !== 'online'}>
            <div class="atlas-search-wrap">
              <Search size={12} />
              <input
                type="search"
                class="atlas-search-input"
                placeholder="Find any of 1,271 places…"
                value={searchQuery()}
                onInput={(e) => setSearchQuery(e.currentTarget.value)}
              />
            </div>
            <button type="button" class="btn btn-xs" title="Zoom in" onClick={() => zoomBy(0.7)}>
              <ZoomIn size={12} />
            </button>
            <button type="button" class="btn btn-xs" title="Zoom out" onClick={() => zoomBy(1.4)}>
              <ZoomOut size={12} />
            </button>
          </Show>
          <span class="pane-meta">
            {versePlaceIds().size > 0
              ? `${versePlaceIds().size} place(s) in ${props.reference}`
              : `${chapterPlaceIds().size} in chapter · ${dataPack()?.places.length ?? 0} total`}
          </span>
        </div>
      </div>

      {/* Layer Toggles & Quick Search Dropdown */}
      <Show when={mode() !== 'online'}>
        <div class="atlas-subbar">
          <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'flex-wrap': 'wrap' }}>
            <span class="pane-meta" style={{ display: 'inline-flex', 'align-items': 'center', gap: '4px' }}>
              <Layers size={11} /> Layers:
            </span>
            <Show when={mode() === 'offline'}>
              <label class="atlas-layer-toggle">
                <input type="checkbox" checked={showRelief()} onChange={(e) => setShowRelief(e.currentTarget.checked)} />
                <Mountain size={11} /> Shaded Relief
              </label>
            </Show>
            <label class="atlas-layer-toggle">
              <input type="checkbox" checked={showBorders()} onChange={(e) => setShowBorders(e.currentTarget.checked)} />
              Borders ({activePolities().length})
            </label>
            <label class="atlas-layer-toggle">
              <input type="checkbox" checked={showRivers()} onChange={(e) => setShowRivers(e.currentTarget.checked)} />
              Rivers
            </label>
            <label class="atlas-layer-toggle">
              <input type="checkbox" checked={showRoads()} onChange={(e) => setShowRoads(e.currentTarget.checked)} />
              Roman Roads
            </label>
            <label class="atlas-layer-toggle">
              <input type="checkbox" checked={showAllPlaces()} onChange={(e) => setShowAllPlaces(e.currentTarget.checked)} />
              Context Sites
            </label>
          </div>

          <Show when={activeTour()}>
            {(t) => (
              <div style={{ display: 'flex', 'align-items': 'center', gap: '6px' }}>
                <Badge variant="accent">Journey: {t().title}</Badge>
                <button
                  type="button"
                  class="btn btn-xs"
                  onClick={() => setActiveTourId(null)}
                >
                  Clear Route
                </button>
              </div>
            )}
          </Show>
        </div>

        <Show when={searchQuery().trim().length > 0 && searchMatches().length > 0}>
          <div class="atlas-search-results">
            <For each={searchMatches().slice(0, 12)}>
              {(m) => (
                <button
                  type="button"
                  class={`example-chip ${selectedPlace()?.id === m.id ? 'chip-on' : ''}`}
                  onClick={() => {
                    focusPlace(m, true);
                    setDossierTab('place');
                  }}
                >
                  {m.name}
                  <Show when={m.where}>
                    <span style={{ opacity: 0.7 }}> ({m.where})</span>
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Show>
      </Show>

      {/* Main Split View: Map/Globe + Scholarly Dossier Sidebar */}
      <Show
        when={!loading()}
        fallback={
          <div class="section-card" style={{ padding: '28px', 'text-align': 'center' }}>
            Loading History Globe offline datasets (1,271 places, borders 3500 BC–AD 1300, 746 articles, 200 Q&amp;As)…
          </div>
        }
      >
        <Show
          when={!loadError() || mode() === 'online'}
          fallback={
            <div class="section-card" style={{ padding: '20px' }}>
              <strong>Offline Atlas Data Unavailable:</strong> {loadError()}
              <div style={{ 'margin-top': '8px' }}>
                <button type="button" class="btn btn-xs btn-primary" onClick={() => setMode('online')}>
                  Switch to 3D Globe (Online)
                </button>
              </div>
            </div>
          }
        >
          <div class="atlas-layout">
            {/* LEFT COLUMN: Offline Vector Map OR Online 3D Globe + Year Timeline */}
            <div class="atlas-main-col">
              <Show
                when={mode() !== 'online'}
                fallback={
                  <div class="atlas-globe-wrap">
                    <div class="atlas-globe-banner">
                      <span>
                        <Globe size={13} style={{ 'vertical-align': '-2px', 'margin-right': '4px' }} />
                        Live external embed of{' '}
                        <a href="https://historyglobe.app" target="_blank" rel="noopener noreferrer">
                          historyglobe.app
                        </a>{' '}
                        by Vadym Arnaut (AGPL-3.0-or-later app).
                      </span>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <Show when={globeReady()}>
                          <button type="button" class="btn btn-xs" onClick={postGlobeView}>
                            Sync View
                          </button>
                        </Show>
                        <a
                          class="btn btn-xs"
                          href={embedUrl().replace('embed=1&', '')}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <ExternalLink size={11} /> Open Tab
                        </a>
                      </div>
                    </div>
                    <iframe
                      ref={globeIframeRef}
                      src={embedUrl()}
                      title="History Globe 3D Atlas (External)"
                      class="atlas-globe-iframe"
                      {...({ credentialless: '' } as Record<string, string>)}
                      allow="webgl"
                    />
                  </div>
                }
              >
                <div class={`atlas-map-wrap ${mode() === '3d' ? 'atlas-3d-shell' : ''}`}>
                  <Show
                    when={mode() === 'offline'}
                    fallback={
                      <Terrain3DView
                        bounds={viewBounds()}
                        landRings={dataPack()?.layers.land ?? []}
                        polities={activePolities()}
                        rivers={dataPack()?.layers.rivers ?? []}
                        roads={dataPack()?.layers.roads ?? []}
                        places={dataPack()?.places ?? []}
                        versePlaceIds={versePlaceIds()}
                        chapterPlaceIds={chapterPlaceIds()}
                        selectedPlaceId={selectedPlace()?.id ?? null}
                        hoveredPlaceId={hoveredPinId()}
                        activeTour={activeTour()}
                        activeStopIdx={activeStopIdx()}
                        showBorders={showBorders()}
                        showRivers={showRivers()}
                        showRoads={showRoads()}
                        showAllPlaces={showAllPlaces()}
                        year={year()}
                        onSelectPlace={(id) => {
                          setSelectedPlaceId(id);
                          setPinTooltipOpen(Boolean(id));
                        }}
                        onHoverPlace={setHoveredPinId}
                        onPanBounds={(dLon, dLat) =>
                          setCamera((prev) =>
                            clampCamera({
                              ...prev,
                              centerLon: prev.centerLon + dLon,
                              centerLat: prev.centerLat + dLat,
                            })
                          )
                        }
                        onZoomBounds={zoomBy}
                        onStepTour={stepTour}
                      />
                    }
                  >
                  <div class="atlas-2d-stage">
                  <Show when={showRelief()}>
                    <canvas
                      ref={reliefCanvasRef}
                      width={SVG_W}
                      height={SVG_H}
                      class="atlas-relief-canvas"
                    />
                  </Show>
                  <svg
                    ref={svgRef}
                    viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                    class={`atlas-svg ${showRelief() ? 'has-relief' : ''}`}
                    role="img"
                    aria-label="ScriptureWorks Biblical Atlas"
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerLeave={handlePointerUp}
                    onWheel={handleWheel}
                  >
                    {/* Sea Background */}
                    <rect
                      width={SVG_W}
                      height={SVG_H}
                      fill={showRelief() ? 'transparent' : 'color-mix(in oklch, var(--semantic-blue) 12%, var(--background))'}
                    />

                    {/* Natural Earth 50m Landmasses (Public Domain) */}
                    <g>
                      <For each={dataPack()?.layers.land ?? []}>
                        {(ring) => (
                          <path
                            d={ringToPath(ring, true)}
                            fill={showRelief() ? 'none' : 'var(--surface)'}
                            stroke="color-mix(in oklch, var(--semantic-blue) 32%, var(--border))"
                            stroke-width={showRelief() ? '0.8' : '1'}
                          />
                        )}
                      </For>
                    </g>

                    {/* Cliopatria Historical Polity Borders (CC BY 4.0) */}
                    <Show when={showBorders()}>
                      <g>
                        <For each={activePolities()}>
                          {(pol) => {
                            const fill = POLITY_COLORS[Math.abs(pol.c) % POLITY_COLORS.length];
                            const mainRing = pol.rings[0];
                            const centroid = mainRing ? ringCentroid(mainRing) : null;
                            const labelPt = centroid ? project(centroid[0], centroid[1]) : null;
                            return (
                              <g>
                                <For each={pol.rings}>
                                  {(r) => (
                                    <path
                                      d={ringToPath(r, true)}
                                      fill={fill}
                                      stroke="color-mix(in oklch, var(--foreground) 26%, transparent)"
                                      stroke-width="0.9"
                                    />
                                  )}
                                </For>
                                <Show
                                  when={
                                    labelPt &&
                                    labelPt.x > 24 &&
                                    labelPt.x < SVG_W - 24 &&
                                    labelPt.y > 18 &&
                                    labelPt.y < SVG_H - 14
                                  }
                                >
                                  <text
                                    x={labelPt!.x}
                                    y={labelPt!.y}
                                    text-anchor="middle"
                                    font-size="9.5"
                                    font-weight="600"
                                    fill="var(--muted-foreground)"
                                    opacity="0.8"
                                    style={{ 'pointer-events': 'none' }}
                                  >
                                    {pol.name}
                                  </text>
                                </Show>
                              </g>
                            );
                          }}
                        </For>
                      </g>
                    </Show>

                    {/* RiverATLAS Ancient Rivers (CC BY 4.0) */}
                    <Show when={showRivers()}>
                      <g>
                        <For each={dataPack()?.layers.rivers ?? []}>
                          {(riv) => (
                            <For each={riv.lines}>
                              {(line) => (
                                <path
                                  d={ringToPath(line, false)}
                                  fill="none"
                                  stroke="color-mix(in oklch, var(--semantic-blue) 52%, transparent)"
                                  stroke-width={riv.rank <= 6 ? '1.3' : '0.9'}
                                />
                              )}
                            </For>
                          )}
                        </For>
                      </g>
                    </Show>

                    {/* Itiner-e Major Roman Roads (CC BY 4.0) */}
                    <Show when={showRoads()}>
                      <g opacity={year() >= -312 ? '0.85' : '0.3'}>
                        <For each={dataPack()?.layers.roads ?? []}>
                          {(road) => (
                            <For each={road.lines}>
                              {(line) => (
                                <path
                                  d={ringToPath(line, false)}
                                  fill="none"
                                  stroke="color-mix(in oklch, var(--semantic-amber) 55%, var(--muted-foreground))"
                                  stroke-width="1"
                                  stroke-dasharray={road.cert === 'conjectured' ? '2.5 2' : undefined}
                                />
                              )}
                            </For>
                          )}
                        </For>
                      </g>
                    </Show>

                    {/* Active Tour Route & Numbered Stops */}
                    <Show when={activeTour()}>
                      <g>
                        <For each={tourSegments().legs}>
                          {(leg) => (
                            <path
                              d={leg.d}
                              fill="none"
                              stroke="var(--accent-warm, #d97706)"
                              stroke-width="2.2"
                              stroke-dasharray={leg.sea ? '5 3' : undefined}
                            />
                          )}
                        </For>
                        <For each={tourSegments().markers}>
                          {(m) => {
                            const isCur = () => activeStopIdx() === m.idx;
                            return (
                              <g
                                transform={`translate(${m.x.toFixed(1)}, ${m.y.toFixed(1)})`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  stepTour(m.idx);
                                }}
                                style={{ cursor: 'pointer' }}
                              >
                                <circle
                                  r={isCur() ? 8.5 : 6.5}
                                  fill={isCur() ? 'var(--semantic-amber)' : 'var(--surface)'}
                                  stroke="var(--semantic-amber)"
                                  stroke-width="1.5"
                                />
                                <text
                                  y="3"
                                  text-anchor="middle"
                                  font-size="8.5"
                                  font-weight="700"
                                  fill={isCur() ? '#fff' : 'var(--foreground)'}
                                >
                                  {m.idx + 1}
                                </text>
                              </g>
                            );
                          }}
                        </For>
                      </g>
                    </Show>

                    {/* Candidate Disputed Sites for Selected Place */}
                    <Show when={selectedPlace()?.sites && selectedPlace()!.sites!.length > 1}>
                      {(() => {
                        const parent = selectedPlace()!;
                        const parentPt = project(parent.lon, parent.lat);
                        return (
                          <g>
                            <For each={parent.sites!}>
                              {(site) => {
                                const sPt = project(site.lon, site.lat);
                                return (
                                  <g>
                                    <line
                                      x1={parentPt.x}
                                      y1={parentPt.y}
                                      x2={sPt.x}
                                      y2={sPt.y}
                                      stroke="var(--semantic-blue)"
                                      stroke-width="1"
                                      stroke-dasharray="2 2"
                                    />
                                    <circle
                                      cx={sPt.x}
                                      cy={sPt.y}
                                      r="3.2"
                                      fill="none"
                                      stroke="var(--semantic-blue)"
                                      stroke-width="1.4"
                                    />
                                    <text
                                      x={sPt.x + 5}
                                      y={sPt.y + 3}
                                      font-size="8.5"
                                      fill="var(--semantic-blue)"
                                    >
                                      {site.name} ({site.share}%)
                                    </text>
                                  </g>
                                );
                              }}
                            </For>
                          </g>
                        );
                      })()}
                    </Show>

                    {/* Places (settled = filled dot, tentative/disputed = hollow ring) */}
                    <For each={visiblePlaces()}>
                      {(place) => {
                        const pt = () => project(place.lon, place.lat);
                        const isVerse = () => versePlaceIds().has(place.id);
                        const isChapter = () => chapterPlaceIds().has(place.id);
                        const isSel = () => selectedPlace()?.id === place.id;
                        const isUncertain =
                          place.certainty === 'disputed' || place.certainty === 'tentative';
                        const color = () =>
                          isVerse()
                            ? 'var(--semantic-amber)'
                            : isSel()
                              ? 'var(--semantic-emerald)'
                              : isChapter()
                                ? 'var(--semantic-blue)'
                                : 'var(--muted-foreground)';
                        const showLabel = () =>
                          isVerse() ||
                          isSel() ||
                          isChapter() ||
                          place.verses >= (viewBounds().lonSpan > 20 ? 30 : 8);

                        return (
                          <g
                            class="atlas-pin"
                            transform={`translate(${pt().x.toFixed(1)}, ${pt().y.toFixed(1)})`}
                            onPointerEnter={() => setHoveredPinId(place.id)}
                            onPointerLeave={() => {
                              if (hoveredPinId() === place.id) setHoveredPinId(null);
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (suppressNextPinClick) return;
                              setSelectedPlaceId(place.id);
                              setPinTooltipOpen(true);
                            }}
                            style={{ cursor: 'pointer' }}
                          >
                            <Show when={isVerse() || isSel()}>
                              <circle
                                r={isVerse() ? 10 : 8.5}
                                fill={
                                  isVerse()
                                    ? 'color-mix(in oklch, var(--semantic-amber) 22%, transparent)'
                                    : 'color-mix(in oklch, var(--semantic-emerald) 22%, transparent)'
                                }
                              />
                            </Show>
                            <circle
                              r={isVerse() || isSel() ? 4.4 : isChapter() ? 3.8 : 2.8}
                              fill={isUncertain ? 'var(--surface)' : color()}
                              stroke={isUncertain ? color() : 'var(--surface)'}
                              stroke-width={isUncertain ? '1.6' : '1.1'}
                            />
                            <Show when={showLabel()}>
                              <text
                                x="6"
                                y="3"
                                font-size={isVerse() || isSel() ? '10.5' : isChapter() ? '9.5' : '8.5'}
                                font-weight={isVerse() || isSel() ? '700' : isChapter() ? '600' : '400'}
                                fill="var(--foreground)"
                                opacity={isVerse() || isSel() || isChapter() ? '1' : '0.82'}
                              >
                                {place.name}
                              </text>
                            </Show>
                          </g>
                        );
                      }}
                    </For>
                  </svg>
                  </div>
                  </Show>

                  {/* Interactive Pin Annotation Tooltip Overlay (shared by 3D & 2D) */}
                  <Show when={tooltipPlace()}>
                    {(tp) => {
                      const ent = () => tooltipEntity();
                      const firstVerse = () => {
                        const ch = unpackVerseId(props.activeVerseId);
                        const all = versesByPlace().get(tp().id) ?? [];
                        return (
                          all.find((vid) => {
                            const u = unpackVerseId(vid);
                            return u.book === ch.book && u.chapter === ch.chapter;
                          }) ?? all[0] ?? null
                        );
                      };
                      const hasArt = () => Boolean(articlesPack()?.articles[tp().id]);
                      const ancCount = () => dataPack()?.ancient[tp().id]?.length ?? 0;
                      return (
                        <div class="atlas-pin-tooltip">
                          <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '8px' }}>
                            <div style={{ display: 'flex', 'align-items': 'center', gap: '5px', 'flex-wrap': 'wrap' }}>
                              <strong>{tp().name}</strong>
                              <Badge variant="soft">{tp().kind}</Badge>
                              <Badge variant="outline">{tp().certainty.replace('_', ' ')}</Badge>
                              <Show when={ent()?.strong}>
                                <Badge variant="accent" mono>{ent()!.strong}</Badge>
                              </Show>
                            </div>
                            <Show when={pinTooltipOpen()}>
                              <button
                                type="button"
                                class="btn btn-xs btn-ghost"
                                onClick={() => setPinTooltipOpen(false)}
                                aria-label="Dismiss pin tooltip"
                              >
                                <X size={11} />
                              </button>
                            </Show>
                          </div>
                          <Show when={tp().where}>
                            <div class="pane-meta" style={{ 'margin-top': '2px' }}>
                              Modern: {tp().where} · Elev: {formatElevation(sampleElevationMeters(tp().lon, tp().lat))}
                            </div>
                          </Show>
                          <Show when={!tp().where}>
                            <div class="pane-meta" style={{ 'margin-top': '2px' }}>
                              Elev: {formatElevation(sampleElevationMeters(tp().lon, tp().lat))}
                            </div>
                          </Show>
                          <Show when={ent()?.description}>
                            <div class="atlas-pin-tooltip-desc">
                              {ent()!.description.replace(/<\/?ref[^>]*>/g, '')} ({ent()!.verses.length} refs)
                            </div>
                          </Show>
                          <div style={{ display: 'flex', gap: '4px', 'flex-wrap': 'wrap', 'margin-top': '6px' }}>
                            <Show when={firstVerse()}>
                              {(fv) => (
                                <button
                                  type="button"
                                  class="btn btn-xs btn-primary"
                                  onClick={() => props.onJumpVerse(fv())}
                                >
                                  Jump {formatVerseIdLabel(fv())}
                                </button>
                              )}
                            </Show>
                            <Show when={ent()?.strong && props.onRunCommand}>
                              <button
                                type="button"
                                class="btn btn-xs"
                                onClick={() => props.onRunCommand!(`.${ent()!.strong}`)}
                              >
                                Entity {ent()!.strong}
                              </button>
                            </Show>
                            <button
                              type="button"
                              class="btn btn-xs"
                              onClick={() => props.onSearchPlace(tp().name)}
                            >
                              Search
                            </button>
                            <Show when={hasArt()}>
                              <button
                                type="button"
                                class="btn btn-xs"
                                onClick={() => {
                                  setSelectedPlaceId(tp().id);
                                  setDossierTab('article');
                                }}
                              >
                                Article
                              </button>
                            </Show>
                            <Show when={ancCount() > 0}>
                              <button
                                type="button"
                                class="btn btn-xs"
                                onClick={() => {
                                  setSelectedPlaceId(tp().id);
                                  setDossierTab('ancient');
                                }}
                              >
                                Ancient ({ancCount()})
                              </button>
                            </Show>
                          </div>
                        </div>
                      );
                    }}
                  </Show>

                  {/* Map Legend Overlay */}
                  <div class="atlas-map-legend">
                    <span><span class="atlas-dot" style={{ background: 'var(--semantic-amber)' }} /> Active Verse</span>
                    <span><span class="atlas-dot" style={{ background: 'var(--semantic-blue)' }} /> Chapter</span>
                    <span><span class="atlas-dot atlas-dot-ring" /> Tentative / Disputed</span>
                    <span style={{ 'margin-left': 'auto', opacity: 0.75 }}>Drag to pan · Scroll to zoom</span>
                  </div>
                </div>
              </Show>

              {/* Historical Timeline Slider (3500 BC – AD 1300) */}
              <div class="section-card atlas-timeline-bar">
                <div class="atlas-timeline-head">
                  <div style={{ display: 'flex', 'align-items': 'center', gap: '8px' }}>
                    <Compass size={14} />
                    <strong>Historical Year: {formatAstroYear(year())}</strong>
                    <Show when={yearPinned()}>
                      <button
                        type="button"
                        class="btn btn-xs"
                        onClick={() => {
                          setYearPinned(false);
                          setYear(inferredVerseYear());
                        }}
                      >
                        Sync to {props.reference} ({formatAstroYear(inferredVerseYear())})
                      </button>
                    </Show>
                  </div>
                  <span class="pane-meta">Cliopatria borders: 3500 BC – AD 1300</span>
                </div>

                <input
                  type="range"
                  min={MIN_YEAR}
                  max={MAX_YEAR}
                  step="1"
                  value={year()}
                  class="atlas-year-slider"
                  aria-label="Historical year"
                  onInput={(e) => {
                    setYearPinned(true);
                    setYear(Number.parseInt(e.currentTarget.value, 10));
                  }}
                />

                <div class="atlas-era-chips">
                  <For each={QUICK_ERAS}>
                    {(era) => (
                      <button
                        type="button"
                        class={`example-chip ${Math.abs(year() - era.year) <= 10 ? 'chip-on' : ''}`}
                        onClick={() => {
                          setYearPinned(true);
                          setYear(era.year);
                        }}
                      >
                        {era.label}
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN: 5-Tab Scholarly Dossier Sidebar */}
            <div class="atlas-sidebar">
              <div class="atlas-dossier-tabs" role="tablist" aria-label="Atlas dossier sections">
                <button
                  type="button"
                  role="tab"
                  aria-selected={dossierTab() === 'place'}
                  class={`seg-tab ${dossierTab() === 'place' ? 'active' : ''}`}
                  onClick={() => setDossierTab('place')}
                >
                  Place
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={dossierTab() === 'article'}
                  class={`seg-tab ${dossierTab() === 'article' ? 'active' : ''}`}
                  onClick={() => setDossierTab('article')}
                >
                  Article {activeArticle() ? '•' : ''}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={dossierTab() === 'ancient'}
                  class={`seg-tab ${dossierTab() === 'ancient' ? 'active' : ''}`}
                  onClick={() => setDossierTab('ancient')}
                >
                  Ancient ({activeAncientNotes().length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={dossierTab() === 'tours'}
                  class={`seg-tab ${dossierTab() === 'tours' ? 'active' : ''}`}
                  onClick={() => setDossierTab('tours')}
                >
                  Journeys
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={dossierTab() === 'timeline'}
                  class={`seg-tab ${dossierTab() === 'timeline' ? 'active' : ''}`}
                  onClick={() => setDossierTab('timeline')}
                >
                  Timeline &amp; Q&amp;A
                </button>
              </div>

              <div class="atlas-dossier-body scroller">
                {/* TAB 1: PLACE DOSSIER */}
                <Show when={dossierTab() === 'place'}>
                  <Show
                    when={selectedPlace()}
                    fallback={<div class="pane-meta">Select any place on the map or search above.</div>}
                  >
                    {(p) => {
                      const placeVerses = () => versesByPlace().get(p().id) ?? [];
                      return (
                        <div class="atlas-card-stack">
                          <div class="section-card">
                            <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '6px', 'flex-wrap': 'wrap' }}>
                              <strong style={{ display: 'inline-flex', 'align-items': 'center', gap: '5px', 'font-size': '0.96rem' }}>
                                <MapPin size={14} /> {p().name}
                              </strong>
                              <div style={{ display: 'flex', gap: '4px' }}>
                                <Badge variant="soft">{p().kind}</Badge>
                                <Badge variant={p().certainty === 'settled' ? 'accent' : 'outline'}>
                                  {p().certainty.replace('_', ' ')}
                                  {p().confidence ? ` · ${p().confidence}` : ''}
                                </Badge>
                              </div>
                            </div>

                            <Show when={p().where}>
                              <div class="pane-meta" style={{ 'margin-top': '4px' }}>
                                Modern location: <strong>{p().where}</strong>
                              </div>
                            </Show>

                            <div class="pane-meta tabular-nums" style={{ 'margin-top': '4px' }}>
                              {p().lat.toFixed(4)}°N, {p().lon.toFixed(4)}°E · Elev {formatElevation(sampleElevationMeters(p().lon, p().lat))}
                              <Show when={typeof p().fromYear === 'number' || typeof p().toYear === 'number'}>
                                {' · '}
                                Attested{' '}
                                {typeof p().fromYear === 'number' ? formatAstroYear(p().fromYear!) : '?'}
                                {' – '}
                                {typeof p().toYear === 'number' ? formatAstroYear(p().toYear!) : 'AD 1300'}
                              </Show>
                            </div>

                            <Show when={p().lifeNote}>
                              <p class="atlas-prose" style={{ 'margin-top': '8px' }}>
                                {p().lifeNote}
                              </p>
                            </Show>
                            <Show when={p().lifeSources && p().lifeSources!.length > 0}>
                              <div class="pane-meta" style={{ 'margin-top': '4px' }}>
                                Sources: {p().lifeSources!.join('; ')}
                              </div>
                            </Show>

                            <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap', 'margin-top': '10px' }}>
                              <button
                                type="button"
                                class="btn btn-xs btn-primary"
                                onClick={() => props.onSearchPlace(p().name)}
                              >
                                <Navigation size={11} /> Search “{p().name}” in Bible
                              </button>
                              <button
                                type="button"
                                class="btn btn-xs"
                                onClick={() => focusPlace(p(), true)}
                              >
                                Zoom to Site
                              </button>
                              <Show when={activeArticle()}>
                                <button
                                  type="button"
                                  class="btn btn-xs"
                                  onClick={() => setDossierTab('article')}
                                >
                                  <BookOpen size={11} /> Read Article
                                </button>
                              </Show>
                            </div>

                            {/* Gazetteer Cross-Links */}
                            <div class="atlas-ext-links">
                              <Show when={p().slug}>
                                <a
                                  href={`https://historyglobe.app${p().slug}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  History Globe <ExternalLink size={10} />
                                </a>
                              </Show>
                              <Show when={p().pleiades}>
                                <a
                                  href={`https://pleiades.stoa.org/places/${p().pleiades}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  Pleiades #{p().pleiades} <ExternalLink size={10} />
                                </a>
                              </Show>
                              <Show when={p().wikidata}>
                                <a
                                  href={`https://www.wikidata.org/wiki/${p().wikidata}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  Wikidata {p().wikidata} <ExternalLink size={10} />
                                </a>
                              </Show>
                            </div>
                          </div>

                          {/* Candidate Disputed Sites */}
                          <Show when={p().sites && p().sites!.length > 0}>
                            <div class="section-card">
                              <div class="lex-title">Proposed Identifications (OpenBible.info)</div>
                              <For each={p().sites!}>
                                {(s) => (
                                  <div class="atlas-site-row">
                                    <span>{s.name}</span>
                                    <span class="pane-meta tabular-nums">
                                      {s.share}% · {s.lat.toFixed(3)}°, {s.lon.toFixed(3)}°
                                    </span>
                                  </div>
                                )}
                              </For>
                            </div>
                          </Show>

                          {/* Bible Verses Naming This Place */}
                          <div class="section-card">
                            <div class="lex-title">
                              Bible Verses Naming {p().name} ({placeVerses().length})
                            </div>
                            <Show
                              when={placeVerses().length > 0}
                              fallback={<div class="pane-meta">No direct verse tags linked in this record.</div>}
                            >
                              <div class="atlas-verse-chips">
                                <For each={placeVerses().slice(0, 60)}>
                                  {(vid) => (
                                    <button
                                      type="button"
                                      class={`example-chip ${vid === props.activeVerseId ? 'chip-on' : ''}`}
                                      onClick={() => props.onJumpVerse(vid)}
                                    >
                                      {formatVerseIdLabel(vid)}
                                    </button>
                                  )}
                                </For>
                                <Show when={placeVerses().length > 60}>
                                  <span class="pane-meta">+{placeVerses().length - 60} more verses</span>
                                </Show>
                              </div>
                            </Show>
                          </div>

                          {/* Chapter Places Quick Picker */}
                          <Show when={chapterPlaceIds().size > 0}>
                            <div class="section-card">
                              <div class="lex-title">Places in Current Chapter</div>
                              <div class="atlas-site-chips">
                                <For each={[...chapterPlaceIds()]}>
                                  {(pid) => {
                                    const cp = placeById().get(pid);
                                    if (!cp) return null;
                                    return (
                                      <button
                                        type="button"
                                        class={`example-chip ${selectedPlace()?.id === cp.id ? 'chip-on' : ''}`}
                                        onClick={() => focusPlace(cp, false)}
                                      >
                                        {versePlaceIds().has(cp.id) ? '★ ' : ''}
                                        {cp.name}
                                      </button>
                                    );
                                  }}
                                </For>
                              </div>
                            </div>
                          </Show>
                        </div>
                      );
                    }}
                  </Show>
                </Show>

                {/* TAB 2: VERBATIM PLACE ARTICLE (CC BY-NC-ND 4.0) */}
                <Show when={dossierTab() === 'article'}>
                  <Show
                    when={activeArticle()}
                    fallback={
                      <div class="section-card">
                        <div class="lex-title">No Article for {selectedPlace()?.name ?? 'this place'}</div>
                        <p class="pane-meta">
                          746 of the 1,271 biblical places include a sourced historical article. Select another site
                          (such as Jerusalem, Ephesus, Capernaum, Philippi, Bozrah, or Babylon) to read its verbatim
                          article.
                        </p>
                      </div>
                    }
                  >
                    {(art) => (
                      <div class="atlas-card-stack">
                        <div class="section-card">
                          <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '6px', 'flex-wrap': 'wrap' }}>
                            <strong style={{ 'font-size': '0.96rem' }}>{art().title}</strong>
                            <Badge variant={art().reviews.length > 0 ? 'accent' : 'outline'}>
                              {art().reviews.length > 0
                                ? `Reviewed by ${art().reviews.map((r) => r.name).join(', ')}`
                                : 'Source-checked (not peer reviewed)'}
                            </Badge>
                          </div>

                          {/* Verbatim unmodified paragraphs */}
                          <div class="atlas-article-body">
                            <For each={art().body}>
                              {(para) => <p class="atlas-prose">{para}</p>}
                            </For>
                          </div>

                          <Show when={art().scripture.length > 0}>
                            <div style={{ 'margin-top': '10px' }}>
                              <div class="lex-title">Scripture Cited</div>
                              <div class="atlas-verse-chips">
                                <For each={art().scripture}>
                                  {(osis) => {
                                    const vid = parseOsisRef(osis);
                                    return (
                                      <Show when={vid} fallback={<Badge variant="soft">{formatOsisDisplay(osis)}</Badge>}>
                                        <button
                                          type="button"
                                          class="example-chip"
                                          onClick={() => props.onJumpVerse(vid!)}
                                        >
                                          {formatOsisDisplay(osis)}
                                        </button>
                                      </Show>
                                    );
                                  }}
                                </For>
                              </div>
                            </div>
                          </Show>

                          <Show when={art().sources.length > 0}>
                            <div style={{ 'margin-top': '10px' }}>
                              <div class="lex-title">Sources</div>
                              <ul class="atlas-source-list">
                                <For each={art().sources}>{(src) => <li>{src}</li>}</For>
                              </ul>
                            </div>
                          </Show>
                        </div>

                        {/* Mandatory CC BY-NC-ND 4.0 Verbatim Credit Card */}
                        <div class="atlas-license-callout">
                          <strong>License &amp; Credit (Verbatim Unchanged Copy):</strong>{' '}
                          <span>
                            History Globe (Vadym Arnaut) ·{' '}
                            <a href={art().license_url} target="_blank" rel="noopener noreferrer">
                              {art().license}
                            </a>{' '}
                            (Unchanged · Non-Commercial · No Derivatives).{' '}
                            <a href={art().url} target="_blank" rel="noopener noreferrer">
                              Original article on historyglobe.app <ExternalLink size={10} />
                            </a>
                          </span>
                        </div>
                      </div>
                    )}
                  </Show>
                </Show>

                {/* TAB 3: ANCIENT EXTRA-BIBLICAL WRITERS (CC BY 4.0) */}
                <Show when={dossierTab() === 'ancient'}>
                  <Show
                    when={activeAncientNotes().length > 0}
                    fallback={
                      <div class="section-card">
                        <div class="lex-title">Ancient Writers on {selectedPlace()?.name ?? 'this place'}</div>
                        <p class="pane-meta">
                          No ancient extra-biblical passages recorded for this place. 439 biblical places include 773
                          witness passages from Josephus, Tacitus, Strabo, Herodotus, Eusebius, and inscriptions.
                        </p>
                      </div>
                    }
                  >
                    <div class="atlas-card-stack">
                      <For each={activeAncientNotes()}>
                        {(n) => (
                          <div class="section-card">
                            <div style={{ display: 'flex', 'justify-content': 'space-between', gap: '6px', 'align-items': 'baseline' }}>
                              <strong>
                                <ScrollText size={12} style={{ 'vertical-align': '-2px', 'margin-right': '4px' }} />
                                {n.author} — <em>{n.work}</em>
                                {n.passage ? ` ${n.passage}` : ''}
                              </strong>
                              <Show when={n.url}>
                                <a href={n.url} target="_blank" rel="noopener noreferrer" class="pane-meta">
                                  Source <ExternalLink size={10} />
                                </a>
                              </Show>
                            </div>
                            <p class="atlas-prose" style={{ 'margin-top': '6px' }}>{n.note}</p>
                          </div>
                        )}
                      </For>
                      <div class="pane-meta">
                        Data: History Globe by Vadym Arnaut (CC BY 4.0).
                      </div>
                    </div>
                  </Show>
                </Show>

                {/* TAB 4: BIBLICAL JOURNEYS / TOURS (62 TOURS) */}
                <Show when={dossierTab() === 'tours'}>
                  <div class="atlas-card-stack">
                    <input
                      type="search"
                      class="atlas-search-input"
                      style={{ width: '100%' }}
                      placeholder="Filter 62 journeys (e.g., Paul, Abraham, Exodus)…"
                      value={tourSearch()}
                      onInput={(e) => setTourSearch(e.currentTarget.value)}
                    />

                    <Show when={activeTour()}>
                      {(tour) => {
                        const curStop = () => tour().stops[activeStopIdx()];
                        return (
                          <div class="section-card atlas-active-tour">
                            <div style={{ display: 'flex', 'justify-content': 'space-between', gap: '6px', 'align-items': 'center' }}>
                              <strong>
                                <Route size={13} style={{ 'vertical-align': '-2px', 'margin-right': '4px' }} />
                                {tour().title}
                              </strong>
                              <Badge variant="accent">{formatAstroYear(tour().year, tour().approx)}</Badge>
                            </div>

                            <Show when={curStop()}>
                              {(st) => {
                                const stopName = () =>
                                  st().site?.name ??
                                  (st().place ? placeById().get(st().place!)?.name : undefined) ??
                                  `Stop ${activeStopIdx() + 1}`;
                                return (
                                  <div class="atlas-stop-box">
                                    <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', gap: '6px' }}>
                                      <strong>
                                        Stop {activeStopIdx() + 1}/{tour().stops.length}: {stopName()}
                                      </strong>
                                      <div style={{ display: 'flex', gap: '4px' }}>
                                        <Show when={st().sea}>
                                          <Badge variant="soft">By Sea</Badge>
                                        </Show>
                                        <Show when={typeof st().days === 'number'}>
                                          <Badge variant="outline">{st().days}d</Badge>
                                        </Show>
                                      </div>
                                    </div>
                                    <Show when={st().note}>
                                      <p class="atlas-prose" style={{ 'margin-top': '5px' }}>{st().note}</p>
                                    </Show>
                                    <div style={{ display: 'flex', gap: '6px', 'margin-top': '8px', 'flex-wrap': 'wrap' }}>
                                      <button
                                        type="button"
                                        class="btn btn-xs"
                                        disabled={activeStopIdx() <= 0}
                                        onClick={() => stepTour(activeStopIdx() - 1)}
                                      >
                                        ← Prev
                                      </button>
                                      <button
                                        type="button"
                                        class="btn btn-xs"
                                        disabled={activeStopIdx() >= tour().stops.length - 1}
                                        onClick={() => stepTour(activeStopIdx() + 1)}
                                      >
                                        Next →
                                      </button>
                                      <Show when={st().ref && st().verseId}>
                                        <button
                                          type="button"
                                          class="btn btn-xs btn-primary"
                                          onClick={() => props.onJumpVerse(st().verseId!)}
                                        >
                                          Open {formatOsisDisplay(st().ref!)}
                                        </button>
                                      </Show>
                                    </div>
                                  </div>
                                );
                              }}
                            </Show>
                          </div>
                        );
                      }}
                    </Show>

                    <div class="atlas-tour-list">
                      <For each={filteredTours()}>
                        {(t) => (
                          <button
                            type="button"
                            class={`atlas-list-row ${activeTourId() === t.id ? 'active' : ''}`}
                            onClick={() => selectTour(t)}
                          >
                            <span>{t.title}</span>
                            <span class="pane-meta tabular-nums">
                              {formatAstroYear(t.year, t.approx)} · {t.stops.length} stops
                            </span>
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>

                {/* TAB 5: TIMELINE (EVENTS & BATTLES) + VERBATIM Q&A */}
                <Show when={dossierTab() === 'timeline'}>
                  <div class="atlas-card-stack">
                    <div style={{ display: 'flex', 'align-items': 'center', 'justify-content': 'space-between', gap: '6px', 'flex-wrap': 'wrap' }}>
                      <SegmentTabs
                        ariaLabel="Timeline or Questions"
                        value={timelineSubTab()}
                        onChange={setTimelineSubTab}
                        options={[
                          { value: 'events', label: `Events & Battles (${(dataPack()?.events.length ?? 0) + (dataPack()?.battles.length ?? 0)})` },
                          { value: 'qa', label: `Q&A (${articlesPack()?.questions.length ?? 0})` },
                        ]}
                      />
                    </div>

                    <div style={{ display: 'flex', gap: '6px', 'align-items': 'center' }}>
                      <input
                        type="search"
                        class="atlas-search-input"
                        style={{ flex: 1 }}
                        placeholder={
                          timelineSubTab() === 'events'
                            ? 'Search 329 events & 60 battles…'
                            : 'Search 200 historical Q&As…'
                        }
                        value={timelineFilter()}
                        onInput={(e) => setTimelineFilter(e.currentTarget.value)}
                      />
                      <Show when={timelineSubTab() === 'events'}>
                        <label class="atlas-layer-toggle">
                          <input
                            type="checkbox"
                            checked={nearYearOnly()}
                            onChange={(e) => setNearYearOnly(e.currentTarget.checked)}
                          />
                          ±100y
                        </label>
                      </Show>
                    </div>

                    <Show when={timelineSubTab() === 'events'}>
                      <For each={timelineItems()}>
                        {(entry) => {
                          const item = entry.item;
                          const placeObj = item.place ? placeById().get(item.place) : undefined;
                          return (
                            <div class="section-card">
                              <div style={{ display: 'flex', 'justify-content': 'space-between', gap: '6px', 'align-items': 'center' }}>
                                <Badge variant={entry.kind === 'battle' ? 'accent' : 'soft'}>
                                  {entry.kind === 'battle' ? 'Battle' : 'Event'} ·{' '}
                                  {formatAstroYear(item.year, item.approx)}
                                </Badge>
                                <div style={{ display: 'flex', gap: '4px' }}>
                                  <Show when={placeObj}>
                                    <button
                                      type="button"
                                      class="btn btn-xs"
                                      onClick={() => {
                                        setYear(item.year);
                                        setYearPinned(true);
                                        focusPlace(placeObj!, true);
                                      }}
                                    >
                                      {placeObj!.name}
                                    </button>
                                  </Show>
                                  <Show when={item.ref && item.verseId}>
                                    <button
                                      type="button"
                                      class="btn btn-xs btn-primary"
                                      onClick={() => props.onJumpVerse(item.verseId!)}
                                    >
                                      {formatOsisDisplay(item.ref!)}
                                    </button>
                                  </Show>
                                </div>
                              </div>
                              <div style={{ 'font-weight': 600, 'font-size': '0.84rem', 'margin-top': '5px' }}>
                                {item.title}
                              </div>
                              <Show when={entry.kind === 'battle'}>
                                {(() => {
                                  const b = entry.item as HgBattle;
                                  return (
                                    <div class="pane-meta" style={{ 'margin-top': '4px' }}>
                                      <Show when={b.sides}><div><strong>Sides:</strong> {b.sides}</div></Show>
                                      <Show when={b.outcome}><div><strong>Outcome:</strong> {b.outcome}</div></Show>
                                    </div>
                                  );
                                })()}
                              </Show>
                            </div>
                          );
                        }}
                      </For>
                    </Show>

                    <Show when={timelineSubTab() === 'qa'}>
                      <For each={placeQuestions().slice(0, 60)}>
                        {(q) => {
                          const isOpen = () => expandedQuestionId() === q.id;
                          return (
                            <div class="section-card">
                              <button
                                type="button"
                                class="atlas-qa-trigger"
                                aria-expanded={isOpen()}
                                onClick={() => setExpandedQuestionId(isOpen() ? null : q.id)}
                              >
                                <strong>{q.question}</strong>
                                <span class="pane-meta">{isOpen() ? '−' : '+'}</span>
                              </button>

                              <Show when={isOpen()}>
                                <div class="atlas-article-body" style={{ 'margin-top': '8px' }}>
                                  {/* Verbatim unmodified Q&A answer paragraphs */}
                                  <For each={q.answer}>
                                    {(para) => <p class="atlas-prose">{para}</p>}
                                  </For>

                                  <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap', 'margin-top': '8px' }}>
                                    <Show when={q.map?.year !== undefined || q.map?.place}>
                                      <button
                                        type="button"
                                        class="btn btn-xs btn-primary"
                                        onClick={() => {
                                          if (typeof q.map.year === 'number') {
                                            setYear(q.map.year);
                                            setYearPinned(true);
                                          }
                                          if (q.map.place && placeById().has(q.map.place)) {
                                            focusPlace(placeById().get(q.map.place)!, true);
                                          }
                                        }}
                                      >
                                        Fly to Map
                                      </button>
                                    </Show>
                                    <For each={q.scripture.slice(0, 8)}>
                                      {(osis) => {
                                        const vid = parseOsisRef(osis);
                                        return (
                                          <Show when={vid}>
                                            <button
                                              type="button"
                                              class="example-chip"
                                              onClick={() => props.onJumpVerse(vid!)}
                                            >
                                              {formatOsisDisplay(osis)}
                                            </button>
                                          </Show>
                                        );
                                      }}
                                    </For>
                                  </div>

                                  <Show when={q.sources.length > 0}>
                                    <ul class="atlas-source-list" style={{ 'margin-top': '8px' }}>
                                      <For each={q.sources}>{(src) => <li>{src}</li>}</For>
                                    </ul>
                                  </Show>

                                  {/* Mandatory CC BY-NC-ND 4.0 Verbatim Credit */}
                                  <div class="atlas-license-callout" style={{ 'margin-top': '8px' }}>
                                    <strong>Credit:</strong> History Globe (Vadym Arnaut) ·{' '}
                                    <a href={q.license_url} target="_blank" rel="noopener noreferrer">
                                      {q.license}
                                    </a>{' '}
                                    (Unchanged · Non-Commercial) ·{' '}
                                    <a href={q.url} target="_blank" rel="noopener noreferrer">
                                      Source <ExternalLink size={10} />
                                    </a>
                                  </div>
                                </div>
                              </Show>
                            </div>
                          );
                        }}
                      </For>
                    </Show>
                  </div>
                </Show>
              </div>
            </div>
          </div>
        </Show>
      </Show>

      {/* Persistent License & Attribution Footer + Expandable Breakdown */}
      <div class="atlas-footer">
        <div class="atlas-footer-row">
          <span class="pane-meta">
            <Scale size={12} style={{ 'vertical-align': '-2px', 'margin-right': '4px' }} />
            Data:{' '}
            <a href="https://historyglobe.app" target="_blank" rel="noopener noreferrer">
              History Globe
            </a>{' '}
            (
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">
              CC BY 4.0
            </a>
            ) · Terrain:{' '}
            <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener noreferrer">
              AWS Terrain Tiles / SRTM / ETOPO1
            </a>{' '}
            · Articles:{' '}
            <a href="https://creativecommons.org/licenses/by-nc-nd/4.0/" target="_blank" rel="noopener noreferrer">
              CC BY-NC-ND 4.0
            </a>{' '}
            · Atlas &amp; 3D Engine: MIT
          </span>
          <button
            type="button"
            class="btn btn-xs"
            onClick={() => setShowLicenses((v) => !v)}
          >
            {showLicenses() ? 'Hide Licenses & Sources' : 'Show Licenses & Sources'}
          </button>
        </div>

        <Show when={showLicenses()}>
          <div class="atlas-license-drawer">
            <table class="forms-table">
              <thead>
                <tr>
                  <th>Component / Layer</th>
                  <th>Source &amp; Attribution</th>
                  <th>License</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td><strong>ScriptureWorks Atlas UI, 2D Relief &amp; WebGL 3D Engine</strong></td>
                  <td>Original SolidJS, Hillshade, and WebGL GLSL code written for ScriptureWorks (zero AGPL code copied)</td>
                  <td><a href="https://opensource.org/licenses/MIT" target="_blank" rel="noopener noreferrer">MIT</a></td>
                </tr>
                <tr>
                  <td><strong>3D Topography &amp; Elevation Tiles (DEM)</strong></td>
                  <td>
                    <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener noreferrer">
                      AWS Open Data Terrain Tiles
                    </a>{' '}
                    (Tilezen/Mapzen Terrarium: NASA/USGS SRTM, USGS GMTED2010, NOAA ETOPO1)
                  </td>
                  <td>Open Data (USGS / NASA / NOAA Public Domain &amp; Mixed Open)</td>
                </tr>
                <tr>
                  <td><strong>Places, Tours, Events, Battles, Ancient Writers</strong></td>
                  <td>
                    <a href="https://historyglobe.app/api/v1/" target="_blank" rel="noopener noreferrer">
                      History Globe Open API
                    </a>{' '}
                    (Vadym Arnaut);{' '}
                    <a href="https://www.openbible.info/geo/" target="_blank" rel="noopener noreferrer">
                      OpenBible.info
                    </a>
                    ;{' '}
                    <a href="https://www.stepbible.org/" target="_blank" rel="noopener noreferrer">
                      STEPBible TIPNR
                    </a>
                  </td>
                  <td><a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></td>
                </tr>
                <tr>
                  <td><strong>Historical Polity Borders, Roads &amp; Rivers</strong></td>
                  <td>Cliopatria (Seshat); Itiner-e v1.3 Roman Roads; RiverATLAS</td>
                  <td><a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a></td>
                </tr>
                <tr>
                  <td><strong>Ancient Period Spans &amp; Coordinates</strong></td>
                  <td>
                    <a href="https://pleiades.stoa.org/" target="_blank" rel="noopener noreferrer">
                      Pleiades Gazetteer
                    </a>{' '}
                    &amp; Wikidata
                  </td>
                  <td>
                    <a href="https://creativecommons.org/licenses/by/3.0/us/" target="_blank" rel="noopener noreferrer">
                      CC BY 3.0 US
                    </a>{' '}
                    / CC0 1.0
                  </td>
                </tr>
                <tr>
                  <td><strong>Base Landmass Coastlines</strong></td>
                  <td>
                    <a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener noreferrer">
                      Natural Earth 50m Land
                    </a>
                  </td>
                  <td>Public Domain</td>
                </tr>
                <tr>
                  <td><strong>746 Place Articles &amp; 200 Answered Questions</strong></td>
                  <td>
                    History Globe (Vadym Arnaut) — bundled in separate pack, displayed 100% verbatim &amp; unchanged; TDM reserved
                  </td>
                  <td><a href="https://creativecommons.org/licenses/by-nc-nd/4.0/" target="_blank" rel="noopener noreferrer">CC BY-NC-ND 4.0</a></td>
                </tr>
                <tr>
                  <td><strong>Optional Online 3D Globe Tab</strong></td>
                  <td>
                    External live embed of{' '}
                    <a href="https://historyglobe.app" target="_blank" rel="noopener noreferrer">
                      historyglobe.app
                    </a>{' '}
                    (<a href="https://github.com/ArVaViT/history-globe" target="_blank" rel="noopener noreferrer">source</a>)
                  </td>
                  <td>AGPL-3.0-or-later (External)</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Show>
      </div>
    </div>
  );
}
