import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import {
  BookOpen,
  Compass,
  MapPin,
  Maximize2,
  Minus,
  Mountain,
  Navigation,
  ScrollText,
  X,
} from 'lucide-solid';
import { Badge } from './ui';
import { engineClient } from '../worker/client';
import {
  ensureDemForBounds,
  formatElevation,
  renderHillshade2D,
  sampleElevationMeters,
} from '../lib/terrainDem';
import {
  POLITY_COLORS,
  formatAstroYear,
  inferChapterYear,
  type ChapterPlaceRef,
  type HgIndexes,
} from '../lib/historyGlobe';
import {
  unpackVerseId,
  type BookMeta,
  type EntityEntry,
  type HgPlace,
  type HistoryGlobeArticlesPack,
  type HistoryGlobeDataPack,
} from '../types';

interface PassageMapWidgetProps {
  data: HistoryGlobeDataPack;
  indexes: HgIndexes;
  articlesPack: HistoryGlobeArticlesPack | null;
  activeVerseId: number;
  books: BookMeta[];
  verseEntities: EntityEntry[];
  reference: string;
  hoveredPlaceId: string | null;
  focusedPlaceId: string | null;
  onHoverPlace: (placeId: string | null) => void;
  onFocusPlace: (placeId: string | null) => void;
  onJumpVerse: (verseId: number) => void;
  onSearchCommand: (cmd: string, targetVersion?: string) => void;
  onOpenAtlas: (
    placeName: string | null,
    initialTab?: 'place' | 'article' | 'ancient',
    initialMode?: '3d' | 'offline' | 'online'
  ) => void;
}

const MINI_W = 320;
const MINI_H = 186;

export function PassageMapWidget(props: PassageMapWidgetProps) {
  const [minimized, setMinimized] = createSignal<boolean>((() => {
    try {
      return localStorage.getItem('sw-passage-map-minimized') === '1';
    } catch {
      return false;
    }
  })());

  const [entityLookupCache, setEntityLookupCache] = createSignal<Record<string, EntityEntry | null>>({});
  const [showRelief, setShowRelief] = createSignal(true);
  const [demRevision, setDemRevision] = createSignal(0);
  let reliefCanvasRef: HTMLCanvasElement | undefined;

  function toggleMinimized(next: boolean) {
    setMinimized(next);
    try {
      localStorage.setItem('sw-passage-map-minimized', next ? '1' : '0');
    } catch {}
  }

  const activeCoords = createMemo(() => unpackVerseId(props.activeVerseId));

  const activeVersePlaceIds = createMemo(() => {
    const pids = props.data.versePlaces[String(props.activeVerseId)] ?? [];
    return new Set(pids);
  });

  const chapterPlaceRefs = createMemo<ChapterPlaceRef[]>(() => {
    const { book, chapter } = activeCoords();
    return props.indexes.chapterPlaces.get(`${book}:${chapter}`) ?? [];
  });

  const chapterPlaces = createMemo<{ place: HgPlace; verseIds: number[]; inActiveVerse: boolean }[]>(() => {
    const vSet = activeVersePlaceIds();
    const out: { place: HgPlace; verseIds: number[]; inActiveVerse: boolean }[] = [];
    for (const ref of chapterPlaceRefs()) {
      const p = props.indexes.placeById.get(ref.placeId);
      if (!p) continue;
      out.push({
        place: p,
        verseIds: ref.verseIds,
        inActiveVerse: vSet.has(p.id),
      });
    }
    return out;
  });

  const hasLocations = createMemo(() => chapterPlaces().length > 0 || activeVersePlaceIds().size > 0);

  const chapterRefLabel = createMemo(() => {
    const { book, chapter } = activeCoords();
    const b = props.books.find((x) => x.id === book)?.usfm ?? `Book ${book}`;
    return `${b} ${chapter}`;
  });

  const inferredYear = createMemo(() => {
    const { book, chapter } = activeCoords();
    return inferChapterYear(props.data, book, chapter);
  });

  // Active tooltip target: hovered place OR explicitly focused place (from text or pin click)
  const inspectedPlaceId = createMemo(() => props.hoveredPlaceId ?? props.focusedPlaceId ?? null);

  const inspectedPlace = createMemo<HgPlace | null>(() => {
    const pid = inspectedPlaceId();
    if (!pid) return null;
    return props.indexes.placeById.get(pid) ?? null;
  });

  const inspectedChapterVerses = createMemo(() => {
    const p = inspectedPlace();
    if (!p) return [];
    const entry = chapterPlaces().find((c) => c.place.id === p.id);
    if (entry) return entry.verseIds;
    return (props.indexes.versesByPlace.get(p.id) ?? []).slice(0, 6);
  });

  // Resolve TIPNR EntityEntry for the inspected place (instant from verseEntities, or lazy search)
  const inspectedEntity = createMemo<EntityEntry | null>(() => {
    const p = inspectedPlace();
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
    const p = inspectedPlace();
    if (!p) return;
    if (inspectedEntity()) return;
    if (p.id in entityLookupCache()) return;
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

  // Auto-framed bounding box around active verse places (or all chapter places)
  const viewBounds = createMemo(() => {
    const all = chapterPlaces();
    const activeOnly = all.filter((c) => c.inActiveVerse);
    const targets = activeOnly.length > 0 ? activeOnly : all;

    let minLon = 34.0;
    let maxLon = 36.5;
    let minLat = 31.0;
    let maxLat = 33.5;

    if (targets.length > 0) {
      minLon = Infinity;
      maxLon = -Infinity;
      minLat = Infinity;
      maxLat = -Infinity;
      for (const item of targets) {
        if (item.place.lon < minLon) minLon = item.place.lon;
        if (item.place.lon > maxLon) maxLon = item.place.lon;
        if (item.place.lat < minLat) minLat = item.place.lat;
        if (item.place.lat > maxLat) maxLat = item.place.lat;
      }
    }

    const centerLon = (minLon + maxLon) / 2;
    const centerLat = (minLat + maxLat) / 2;
    const cosLat = Math.max(0.45, Math.cos((centerLat * Math.PI) / 180));
    const rawLonSpan = Math.max(3.6, (maxLon - minLon) * 1.65);
    const rawLatSpan = Math.max(2.2, (maxLat - minLat) * 1.75);
    const lonSpan = Math.min(54, Math.max(rawLonSpan, rawLatSpan / ((MINI_H / MINI_W) * cosLat)));
    const latSpan = lonSpan * (MINI_H / MINI_W) * cosLat;

    return {
      minLon: centerLon - lonSpan / 2,
      maxLon: centerLon + lonSpan / 2,
      minLat: centerLat - latSpan / 2,
      maxLat: centerLat + latSpan / 2,
      lonSpan,
      latSpan,
    };
  });

  function project(lon: number, lat: number): { x: number; y: number } {
    const b = viewBounds();
    return {
      x: ((lon - b.minLon) / b.lonSpan) * MINI_W,
      y: (1 - (lat - b.minLat) / b.latSpan) * MINI_H,
    };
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

  const activePolities = createMemo(() => {
    const y = inferredYear();
    return props.data.layers.polities.filter((p) => p.y0 <= y && p.y1 >= y);
  });

  createEffect(() => {
    const hasLoc = hasLocations();
    const min = minimized();
    const reliefOn = showRelief();
    const b = viewBounds();
    const _rev = demRevision();
    if (!hasLoc || min || !reliefOn) return;
    void ensureDemForBounds(b, () => {
      setDemRevision((n) => n + 1);
    }).then(() => {
      if (reliefCanvasRef && !minimized() && showRelief()) {
        renderHillshade2D(reliefCanvasRef, b, props.data.layers.land, { exaggeration: 2.6 });
      }
    });
  });

  function formatVerseLabel(vid: number): string {
    const u = unpackVerseId(vid);
    const usfm = props.books.find((b) => b.id === u.book)?.usfm ?? `Book ${u.book}`;
    return `${usfm} ${u.chapter}:${u.verse}`;
  }

  return (
    <Show when={hasLocations()}>
      <Show
        when={!minimized()}
        fallback={
          <div class="passage-map-pill" role="region" aria-label="Passage Locations Map">
            <button
              type="button"
              class="passage-map-pill-btn"
              onClick={() => toggleMinimized(false)}
              title="Show passage geography map"
            >
              <MapPin size={13} style={{ color: 'var(--semantic-amber)' }} />
              <span>
                {activeVersePlaceIds().size > 0
                  ? `${activeVersePlaceIds().size} place(s) in ${props.reference}`
                  : `${chapterPlaces().length} place(s) in ${chapterRefLabel()}`}
              </span>
              <Badge variant="soft">{formatAstroYear(inferredYear())}</Badge>
            </button>
          </div>
        }
      >
        <aside class="passage-map-widget" aria-label="Passage Locations Map">
          {/* Header */}
          <div class="passage-map-head">
            <div style={{ display: 'flex', 'align-items': 'center', gap: '6px', 'min-width': 0 }}>
              <MapPin size={13} style={{ color: 'var(--semantic-amber)', 'flex-shrink': 0 }} />
              <strong class="passage-map-title">{props.reference}</strong>
              <span class="pane-meta">
                {activeVersePlaceIds().size > 0
                  ? `${activeVersePlaceIds().size}v · ${chapterPlaces().length}ch`
                  : `${chapterPlaces().length} in ch.`}
              </span>
            </div>
            <div style={{ display: 'flex', 'align-items': 'center', gap: '4px' }}>
              <Badge variant="soft">{formatAstroYear(inferredYear())}</Badge>
              <button
                type="button"
                class={`btn btn-xs ${showRelief() ? 'chip-on' : ''}`}
                onClick={() => setShowRelief((v) => !v)}
                title="Toggle shaded topographic relief"
                aria-label="Toggle shaded topographic relief"
              >
                <Mountain size={11} />
              </button>
              <button
                type="button"
                class="btn btn-xs btn-primary"
                onClick={() => props.onOpenAtlas(inspectedPlace()?.name ?? null, 'place', '3d')}
                title="Open 3D Topography Diorama in Biblical Atlas"
              >
                3D
              </button>
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => props.onOpenAtlas(inspectedPlace()?.name ?? null, 'place', 'offline')}
                title="Open 2D Relief Atlas"
              >
                <Maximize2 size={11} />
              </button>
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => toggleMinimized(true)}
                title="Minimize map widget"
                aria-label="Minimize passage map"
              >
                <Minus size={11} />
              </button>
            </div>
          </div>

          {/* Interactive Mini SVG Map with Topographic Relief */}
          <div class="passage-map-canvas">
            <Show when={showRelief()}>
              <canvas
                ref={reliefCanvasRef}
                width={MINI_W}
                height={MINI_H}
                class="passage-map-relief-canvas"
              />
            </Show>
            <svg
              viewBox={`0 0 ${MINI_W} ${MINI_H}`}
              class={`passage-map-svg ${showRelief() ? 'has-relief' : ''}`}
              role="img"
              aria-label={`Map of places in ${props.reference}`}
              onClick={() => props.onFocusPlace(null)}
            >
              <rect
                width={MINI_W}
                height={MINI_H}
                fill={showRelief() ? 'transparent' : 'color-mix(in oklch, var(--semantic-blue) 12%, var(--background))'}
              />

              {/* Landmasses (Natural Earth, Public Domain) */}
              <g>
                <For each={props.data.layers.land}>
                  {(ring) => (
                    <path
                      d={ringToPath(ring, true)}
                      fill={showRelief() ? 'none' : 'var(--surface)'}
                      stroke="color-mix(in oklch, var(--semantic-blue) 32%, var(--border))"
                      stroke-width={showRelief() ? '0.7' : '0.9'}
                    />
                  )}
                </For>
              </g>

              {/* Polity borders for chapter year (Cliopatria, CC BY 4.0) */}
              <g>
                <For each={activePolities()}>
                  {(pol) => (
                    <For each={pol.rings}>
                      {(r) => (
                        <path
                          d={ringToPath(r, true)}
                          fill={POLITY_COLORS[Math.abs(pol.c) % POLITY_COLORS.length]}
                          stroke="color-mix(in oklch, var(--foreground) 22%, transparent)"
                          stroke-width="0.7"
                        />
                      )}
                    </For>
                  )}
                </For>
              </g>

              {/* Ancient Rivers (RiverATLAS, CC BY 4.0) */}
              <g>
                <For each={props.data.layers.rivers}>
                  {(riv) => (
                    <For each={riv.lines}>
                      {(line) => (
                        <path
                          d={ringToPath(line, false)}
                          fill="none"
                          stroke="color-mix(in oklch, var(--semantic-blue) 48%, transparent)"
                          stroke-width="0.85"
                        />
                      )}
                    </For>
                  )}
                </For>
              </g>

              {/* Chapter & Active-Verse Place Pins */}
              <For each={chapterPlaces()}>
                {(entry) => {
                  const pt = () => project(entry.place.lon, entry.place.lat);
                  const isHighlighted = () =>
                    props.hoveredPlaceId === entry.place.id || props.focusedPlaceId === entry.place.id;
                  const isUncertain =
                    entry.place.certainty === 'disputed' || entry.place.certainty === 'tentative';
                  const color = () =>
                    isHighlighted()
                      ? 'var(--semantic-emerald)'
                      : entry.inActiveVerse
                        ? 'var(--semantic-amber)'
                        : 'var(--semantic-blue)';

                  return (
                    <g
                      transform={`translate(${pt().x.toFixed(1)}, ${pt().y.toFixed(1)})`}
                      style={{ cursor: 'pointer' }}
                      onPointerEnter={() => props.onHoverPlace(entry.place.id)}
                      onPointerLeave={() => {
                        if (props.hoveredPlaceId === entry.place.id) props.onHoverPlace(null);
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onFocusPlace(
                          props.focusedPlaceId === entry.place.id ? null : entry.place.id
                        );
                      }}
                    >
                      <Show when={entry.inActiveVerse || isHighlighted()}>
                        <circle
                          r={isHighlighted() ? 10 : 8}
                          fill={
                            isHighlighted()
                              ? 'color-mix(in oklch, var(--semantic-emerald) 26%, transparent)'
                              : 'color-mix(in oklch, var(--semantic-amber) 24%, transparent)'
                          }
                        />
                      </Show>
                      <circle
                        r={isHighlighted() ? 4.8 : entry.inActiveVerse ? 4.2 : 3.4}
                        fill={isUncertain ? 'var(--surface)' : color()}
                        stroke={isUncertain ? color() : 'var(--surface)'}
                        stroke-width={isUncertain ? '1.6' : '1.1'}
                      />
                      <text
                        x="6"
                        y="3"
                        font-size={isHighlighted() || entry.inActiveVerse ? '10' : '8.5'}
                        font-weight={isHighlighted() || entry.inActiveVerse ? '700' : '500'}
                        fill="var(--foreground)"
                      >
                        {entry.place.name}
                      </text>
                    </g>
                  );
                }}
              </For>
            </svg>
          </div>

          {/* Interactive Map Annotation Tooltip Card */}
          <Show when={inspectedPlace()}>
            {(p) => {
              const hasArticle = () => Boolean(props.articlesPack?.articles[p().id]);
              const ancientCount = () => props.data.ancient[p().id]?.length ?? 0;
              const ent = () => inspectedEntity();
              const chVerses = () => inspectedChapterVerses();
              return (
                <div class="passage-map-tooltip">
                  <div class="passage-map-tooltip-head">
                    <div style={{ display: 'flex', 'align-items': 'center', gap: '5px', 'flex-wrap': 'wrap' }}>
                      <strong>{p().name}</strong>
                      <Badge variant="soft">{p().kind}</Badge>
                      <Show when={ent()?.strong}>
                        <Badge variant="outline" mono>{ent()!.strong}</Badge>
                      </Show>
                    </div>
                    <Show when={props.focusedPlaceId === p().id}>
                      <button
                        type="button"
                        class="btn btn-xs btn-ghost"
                        onClick={() => props.onFocusPlace(null)}
                        aria-label="Close annotation"
                      >
                        <X size={11} />
                      </button>
                    </Show>
                  </div>

                  <Show when={p().where}>
                    <div class="pane-meta" style={{ 'margin-top': '2px' }}>
                      Today: {p().where} · {formatElevation(sampleElevationMeters(p().lon, p().lat))}
                    </div>
                  </Show>
                  <Show when={!p().where}>
                    <div class="pane-meta" style={{ 'margin-top': '2px' }}>
                      Elev: {formatElevation(sampleElevationMeters(p().lon, p().lat))} · {p().certainty.replace('_', ' ')}
                    </div>
                  </Show>

                  <Show when={ent()?.description}>
                    <div class="passage-map-entity-desc">
                      {ent()!.description.replace(/<\/?ref[^>]*>/g, '')} ({ent()!.verses.length} Bible refs)
                    </div>
                  </Show>

                  {/* Jump to chapter verses mentioning this place */}
                  <Show when={chVerses().length > 0}>
                    <div class="passage-map-jump-row">
                      <For each={chVerses().slice(0, 5)}>
                        {(vid) => (
                          <button
                            type="button"
                            class={`example-chip ${vid === props.activeVerseId ? 'chip-on' : ''}`}
                            onClick={() => props.onJumpVerse(vid)}
                            title={`Jump to ${formatVerseLabel(vid)}`}
                          >
                            {formatVerseLabel(vid)}
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>

                  {/* Jump to entity search, article, ancient writers, or full Atlas */}
                  <div class="passage-map-actions">
                    <Show when={ent()?.strong}>
                      <button
                        type="button"
                        class="btn btn-xs btn-primary"
                        onClick={() => props.onSearchCommand(`.${ent()!.strong}`)}
                        title={`Search ${ent()!.strong} across active Bible`}
                      >
                        <Navigation size={10} /> {ent()!.strong}
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => props.onSearchCommand(`.${p().name}`, 'BSB')}
                      title={`Search "${p().name}" in BSB`}
                    >
                      Search
                    </button>
                    <Show when={hasArticle()}>
                      <button
                        type="button"
                        class="btn btn-xs"
                        onClick={() => props.onOpenAtlas(p().name, 'article')}
                      >
                        <BookOpen size={10} /> Article
                      </button>
                    </Show>
                    <Show when={ancientCount() > 0}>
                      <button
                        type="button"
                        class="btn btn-xs"
                        onClick={() => props.onOpenAtlas(p().name, 'ancient')}
                      >
                        <ScrollText size={10} /> Ancient ({ancientCount()})
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => props.onOpenAtlas(p().name, 'place')}
                    >
                      <Compass size={10} /> Atlas
                    </button>
                  </div>
                </div>
              );
            }}
          </Show>

          {/* Clickable Passage Location Chips */}
          <div class="passage-map-chips scroller">
            <For each={chapterPlaces()}>
              {(entry) => {
                const active = () =>
                  props.focusedPlaceId === entry.place.id || props.hoveredPlaceId === entry.place.id;
                return (
                  <button
                    type="button"
                    class={`example-chip ${active() ? 'chip-on' : ''}`}
                    onPointerEnter={() => props.onHoverPlace(entry.place.id)}
                    onPointerLeave={() => {
                      if (props.hoveredPlaceId === entry.place.id) props.onHoverPlace(null);
                    }}
                    onClick={() => {
                      props.onFocusPlace(entry.place.id);
                      if (entry.verseIds[0] && !entry.inActiveVerse) {
                        props.onJumpVerse(entry.verseIds[0]);
                      }
                    }}
                  >
                    {entry.inActiveVerse ? '★ ' : ''}
                    {entry.place.name}
                  </button>
                );
              }}
            </For>
          </div>

          {/* Micro Attribution */}
          <div class="passage-map-foot">
            <span class="pane-meta">
              Data: History Globe (CC BY 4.0) · Hover/click pins or underlined places
            </span>
            <button
              type="button"
              class="passage-map-lic-btn"
              onClick={() => props.onOpenAtlas(null, 'place')}
            >
              Licenses
            </button>
          </div>
        </aside>
      </Show>
    </Show>
  );
}
