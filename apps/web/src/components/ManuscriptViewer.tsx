import { For, Show, createEffect, createMemo, createResource, createSignal } from 'solid-js';
import {
  ChevronLeft,
  ChevronRight,
  Contrast,
  ExternalLink,
  Maximize2,
  RotateCw,
  ScrollText,
  Sparkles,
  Sun,
  ZoomIn,
  ZoomOut,
} from 'lucide-solid';
import { Badge, EmptyState } from './ui';
import { engineClient } from '../worker/client';
import { chaptersInBook, unpackVerseId, type IiifManuscript, type VerseView } from '../types';

interface ManuscriptViewerProps {
  activeVerseId: number;
  parallelVerses?: VerseView[];
  compact?: boolean;
  onExpand?: () => void;
}

export function ManuscriptViewer(props: ManuscriptViewerProps) {
  const [iiifIndex] = createResource(() => engineClient.getIiifIndex());
  const [selectedMsId, setSelectedMsId] = createSignal<string>('vaticanus');
  const [canvasIdx, setCanvasIdx] = createSignal<number>(1352);
  const [zoom, setZoom] = createSignal<number>(1);
  const [pan, setPan] = createSignal<{ x: number; y: number }>({ x: 0, y: 0 });
  const [rotation, setRotation] = createSignal<number>(0);
  const [highContrast, setHighContrast] = createSignal<boolean>(false);
  const [invertInk, setInvertInk] = createSignal<boolean>(false);
  const [hdMode, setHdMode] = createSignal<boolean>(false);
  const [dragging, setDragging] = createSignal<boolean>(false);
  const [imgLoading, setImgLoading] = createSignal<boolean>(true);
  const [imgError, setImgError] = createSignal<boolean>(false);

  let dragOrigin = { x: 0, y: 0, panX: 0, panY: 0 };

  const availableMss = createMemo<IiifManuscript[]>(() => {
    const idx = iiifIndex();
    if (!idx) return [];
    const { book } = unpackVerseId(props.activeVerseId);
    const list = Object.values(idx);
    // Put manuscripts covering the current book first!
    return list.sort((a, b) => {
      const aHas = a.book_map && String(book) in a.book_map ? 0 : 1;
      const bHas = b.book_map && String(book) in b.book_map ? 0 : 1;
      return aHas - bHas;
    });
  });

  const activeMs = createMemo<IiifManuscript | null>(() => {
    const idx = iiifIndex();
    if (!idx) return null;
    return idx[selectedMsId()] ?? availableMss()[0] ?? null;
  });

  const currentBookRange = createMemo<[number, number] | null>(() => {
    const ms = activeMs();
    if (!ms?.book_map) return null;
    const { book } = unpackVerseId(props.activeVerseId);
    return ms.book_map[String(book)] ?? null;
  });

  // Auto-sync canvas to the exact estimated folio whenever active verse or manuscript changes!
  createEffect(() => {
    const ms = activeMs();
    if (!ms) return;
    const { book, chapter } = unpackVerseId(props.activeVerseId);
    const range = ms.book_map?.[String(book)];
    if (range) {
      const [start, end] = range;
      const totalCh = Math.max(1, chaptersInBook(book));
      const frac = Math.min(0.99, Math.max(0, (chapter - 1) / totalCh));
      const target = Math.min(end, Math.max(start, Math.round(start + frac * (end - start))));
      setCanvasIdx(target);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setRotation(0);
    }
  });

  const activeCanvas = createMemo(() => {
    const ms = activeMs();
    if (!ms || ms.canvases.length === 0) return null;
    const clamped = Math.max(0, Math.min(ms.canvases.length - 1, canvasIdx()));
    return ms.canvases[clamped] ?? null;
  });

  const imageUrl = createMemo(() => {
    const c = activeCanvas();
    if (!c?.s) return '';
    const width = hdMode() ? 2400 : props.compact ? 1100 : 1600;
    const base = c.s.replace(/\/$/, '');
    return `${base}/full/${width},/0/default.jpg`;
  });

  createEffect(() => {
    const u = imageUrl();
    if (u) {
      setImgLoading(true);
      setImgError(false);
    }
  });

  function stepFolio(delta: number) {
    const ms = activeMs();
    if (!ms) return;
    setCanvasIdx((i) => Math.max(0, Math.min(ms.canvases.length - 1, i + delta)));
  }

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
  }

  function onWheelZoom(e: WheelEvent) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 0.85;
    setZoom((z) => Math.max(1, Math.min(6, Math.round(z * factor * 100) / 100)));
  }

  function onPointerDown(e: PointerEvent) {
    if (zoom() <= 1) return;
    setDragging(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragOrigin = { x: e.clientX, y: e.clientY, panX: pan().x, panY: pan().y };
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging()) return;
    setPan({
      x: dragOrigin.panX + (e.clientX - dragOrigin.x),
      y: dragOrigin.panY + (e.clientY - dragOrigin.y),
    });
  }

  function onPointerUp(e: PointerEvent) {
    if (!dragging()) return;
    setDragging(false);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}
  }

  const filterCss = () => {
    const parts: string[] = [];
    if (highContrast()) parts.push('contrast(1.45) brightness(1.08)');
    if (invertInk()) parts.push('invert(0.92) hue-rotate(180deg)');
    return parts.join(' ') || 'none';
  };

  const origVerseText = createMemo(() => {
    const list = props.parallelVerses ?? [];
    return list.find((v) => v.pack_code === 'N1904' || v.pack_code === 'LXX' || v.pack_code === 'WLC') ?? list[0] ?? null;
  });

  return (
    <Show
      when={activeMs()}
      fallback={
        <EmptyState
          icon={<ScrollText size={20} />}
          title="Loading IIIF Manuscript Catalog…"
          description="Connecting high-resolution IIIF folios for Codex Vaticanus (B/03) and Codex Bezae (D/05)."
        />
      }
    >
      {(ms) => (
        <div class={`mss-viewer ${props.compact ? 'mss-compact' : 'mss-full'}`}>
          {/* Manuscript Selector Pills */}
          <div class="mss-selector-row">
            <div style={{ display: 'flex', gap: '5px', 'flex-wrap': 'wrap', 'align-items': 'center' }}>
              <For each={availableMss()}>
                {(m) => {
                  const { book } = unpackVerseId(props.activeVerseId);
                  const coversBook = Boolean(m.book_map && String(book) in m.book_map);
                  return (
                    <button
                      type="button"
                      class={`btn btn-xs ${ms().id === m.id ? 'active' : ''}`}
                      onClick={() => setSelectedMsId(m.id)}
                      title={`${m.name} (${m.date}) — ${m.repository}`}
                    >
                      <strong>{m.siglum}</strong> {m.name.replace('Codex ', '')}
                      <Show when={!coversBook}>
                        <span class="pane-meta">(lacuna)</span>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </div>
            <Show when={props.compact && props.onExpand}>
              <button
                type="button"
                class="btn btn-xs btn-primary"
                onClick={props.onExpand}
                title="Open full-screen Deep-Zoom Manuscript Studio"
              >
                <Maximize2 size={11} /> Fullscreen
              </button>
            </Show>
          </div>

          {/* Folio Navigation & Paleography Controls */}
          <div class="mss-controls-bar">
            <div class="mss-ctrl-group">
              <button type="button" class="btn btn-xs" onClick={() => stepFolio(-1)} title="Previous folio">
                <ChevronLeft size={12} /> Prev
              </button>
              <span class="pane-meta tabular-nums" style={{ padding: '0 4px', color: 'var(--foreground)' }}>
                {activeCanvas()?.l || `Folio ${canvasIdx() + 1}`} ({canvasIdx() + 1}/{ms().canvas_count})
              </span>
              <button type="button" class="btn btn-xs" onClick={() => stepFolio(1)} title="Next folio">
                Next <ChevronRight size={12} />
              </button>
            </div>

            <div class="mss-ctrl-group">
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => setZoom((z) => Math.max(1, Math.round((z - 0.5) * 100) / 100))}
                title="Zoom out"
              >
                <ZoomOut size={12} />
              </button>
              <button type="button" class="btn btn-xs tabular-nums" onClick={resetView} title="Reset zoom & pan">
                {Math.round(zoom() * 100)}%
              </button>
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => setZoom((z) => Math.min(6, Math.round((z + 0.5) * 100) / 100))}
                title="Zoom in"
              >
                <ZoomIn size={12} />
              </button>
              <button
                type="button"
                class="btn btn-xs"
                onClick={() => setRotation((r) => (r + 90) % 360)}
                title="Rotate 90°"
              >
                <RotateCw size={12} />
              </button>
              <button
                type="button"
                class={`btn btn-xs ${highContrast() ? 'active' : ''}`}
                onClick={() => setHighContrast((v) => !v)}
                title="Boost ink contrast for faded parchment/papyrus"
              >
                <Contrast size={12} /> Ink+
              </button>
              <button
                type="button"
                class={`btn btn-xs ${invertInk() ? 'active' : ''}`}
                onClick={() => setInvertInk((v) => !v)}
                title="Invert colors (negative view for palimpsests & faint ink)"
              >
                <Sun size={12} /> Invert
              </button>
              <button
                type="button"
                class={`btn btn-xs ${hdMode() ? 'active' : ''}`}
                onClick={() => setHdMode((v) => !v)}
                title="Toggle 2400px ultra-high-resolution IIIF tile"
              >
                <Sparkles size={11} /> HD
              </button>
            </div>
          </div>

          {/* Book Folio Scrubber */}
          <Show when={currentBookRange()}>
            {(rg) => (
              <div class="mss-scrubber-row">
                <span class="pane-meta">Book folio range ({rg()[0] + 1}–{rg()[1] + 1}):</span>
                <input
                  type="range"
                  min={rg()[0]}
                  max={rg()[1]}
                  value={Math.min(rg()[1], Math.max(rg()[0], canvasIdx()))}
                  onInput={(e) => setCanvasIdx(Number(e.currentTarget.value))}
                  class="mss-slider"
                />
              </div>
            )}
          </Show>

          {/* Interactive Deep-Zoom Stage (+ optional side-by-side critical text in Fullscreen) */}
          <div class={`mss-stage-layout ${!props.compact && origVerseText() ? 'with-text' : ''}`}>
            <div
              class={`mss-viewport ${zoom() > 1 ? 'can-pan' : ''} ${dragging() ? 'panning' : ''}`}
              onWheel={onWheelZoom}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onDblClick={() => setZoom((z) => (z > 1 ? 1 : 2.5))}
            >
              <Show when={imgLoading() && !imgError()}>
                <div class="mss-loading-pill">Fetching IIIF folio from {ms().repository.split('(')[0].trim()}…</div>
              </Show>
              <Show
                when={!imgError() && imageUrl()}
                fallback={
                  <div class="mss-error-box">
                    <div style={{ 'font-weight': 600, 'margin-bottom': '4px' }}>IIIF Folio Unavailable Offline</div>
                    <div class="pane-meta">
                      Requires internet connection to stream high-res tiles from {ms().repository}.
                    </div>
                  </div>
                }
              >
                <img
                  src={imageUrl()}
                  crossOrigin="anonymous"
                  alt={`${ms().name} ${activeCanvas()?.l ?? ''}`}
                  draggable={false}
                  class="mss-folio-img"
                  style={{
                    transform: `translate(${pan().x}px, ${pan().y}px) scale(${zoom()}) rotate(${rotation()}deg)`,
                    filter: filterCss(),
                    opacity: imgLoading() ? 0.35 : 1,
                  }}
                  onLoad={() => setImgLoading(false)}
                  onError={() => {
                    setImgLoading(false);
                    setImgError(true);
                  }}
                />
              </Show>
            </div>

            <Show when={!props.compact && origVerseText()}>
              {(vv) => (
                <div class="mss-side-text select-text">
                  <div class="lex-title">Critical Text Reference · {vv().reference}</div>
                  <div style={{ 'margin-bottom': '8px' }}>
                    <Badge variant="outline" mono>{vv().pack_code}</Badge>
                  </div>
                  <div
                    class={vv().language === 'heb' ? 'text-heb' : 'text-grc'}
                    style={{ 'font-size': '1.08rem', 'line-height': 1.75, direction: vv().is_rtl ? 'rtl' : 'ltr' }}
                  >
                    {vv().plain_text}
                  </div>
                  <div class="dropdown-divider" style={{ margin: '12px 0' }} />
                  <div class="lex-title">Manuscript Details</div>
                  <div class="pane-meta" style={{ 'line-height': 1.6 }}>
                    <div><strong>{ms().name}</strong> ({ms().siglum})</div>
                    <div>Date: {ms().date}</div>
                    <div>Repository: {ms().repository}</div>
                    <div>License: {ms().license}</div>
                    <div style={{ 'margin-top': '8px' }}>
                      Tip: Scroll or double-click to zoom up to 600%, drag to pan, or use <strong>Ink+</strong> / <strong>Invert</strong> for faint uncials.
                    </div>
                  </div>
                  <a
                    href={ms().manifest_url}
                    target="_blank"
                    rel="noreferrer"
                    class="btn btn-xs"
                    style={{ 'margin-top': '10px' }}
                  >
                    IIIF Manifest JSON <ExternalLink size={11} />
                  </a>
                </div>
              )}
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}
