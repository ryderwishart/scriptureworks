import { For, Show, createEffect, createMemo, createSignal } from 'solid-js';
import {
  ArrowUpRight,
  Copy,
  Download,
  GitCompare,
  Layers,
  Maximize2,
  Network,
  RotateCcw,
  Search,
  Sparkles,
  ZoomIn,
  ZoomOut,
} from 'lucide-solid';
import { Badge, EmptyState, SegmentTabs } from './ui';
import { IntertextualFormationsView } from './IntertextualFormationsView';
import { SemanticNeighborhoodGraph } from './SemanticNeighborhoodGraph';
import { engineClient } from '../worker/client';
import {
  unpackVerseId,
  type BookMeta,
  type DistributionalNeighbors,
  type GlauxDistEntry,
  type GlauxDistPack,
  type SearchResult,
  type SubgraphQueryEdge,
  type SubgraphQueryNode,
  type SubgraphSearchResult,
  type SubgraphSimilarTerm,
  type ThematicEdge,
  type ThematicFormationGraph,
  type ThematicNode,
  type ThematicScope,
} from '../types';

type LabelMode = 'both' | 'gloss' | 'original';
type LayoutMode = 'sfl' | 'force' | 'radial';
type AbstractionMode = 'L0' | 'L1';
type StudioViewMode = 'formations' | 'itf' | 'neighborhood';
type SubgraphFilterMode = 'all' | 'exact' | 'similar' | 'negated';

interface PositionedNode extends ThematicNode {
  x: number;
  y: number;
  w: number;
  h: number;
  collapsedMembers?: string[];
  superordinateOf?: number;
}

interface RenderGraph {
  nodes: PositionedNode[];
  edges: ThematicEdge[];
}

interface ThematicGraphStudioProps {
  activeVersion: string;
  activeVerseId: number;
  books: BookMeta[];
  searchResult: SearchResult | null;
  initialView?: StudioViewMode;
  initialSeedLemma?: string | null;
  onJumpVerse: (verseId: number) => void;
  onRunCommand: (cmd: string, targetVersion?: string) => void;
  onClose?: () => void;
}

function normalizeGreekJs(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\ufe20-\ufe2f]/g, '')
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .replace(/[^α-ωa-z]/g, '');
}

const CANVAS_W = 920;
const CANVAS_H = 560;

function computeNodeDimensions(node: ThematicNode, labelMode: LabelMode): { w: number; h: number } {
  const top = labelMode === 'gloss' ? node.gloss || node.lemma : node.lemma;
  const sub = labelMode === 'both' ? node.gloss : '';
  const maxChars = Math.max(top.length, sub.length, 6);
  const baseW = Math.min(188, Math.max(88, maxChars * 7.6 + 34));
  if (node.kind === 'quality') {
    return { w: Math.min(156, Math.max(96, baseW * 0.92)), h: labelMode === 'both' && sub ? 58 : 46 };
  }
  if (node.kind === 'process') {
    return { w: Math.min(176, baseW + 10), h: labelMode === 'both' && sub ? 48 : 38 };
  }
  return { w: baseW, h: labelMode === 'both' && sub ? 46 : 36 };
}

function applyL1Abstraction(
  raw: ThematicFormationGraph,
  glaux: GlauxDistPack | null
): { nodes: (ThematicNode & { collapsedMembers?: string[] })[]; edges: ThematicEdge[] } {
  if (!glaux || raw.language === 'heb') {
    return { nodes: raw.nodes, edges: raw.edges };
  }
  // Map each Greek node up 1 empirical hypernym step in the 3.71M GLAUx DAG when a confident parent exists
  const idRemap = new Map<string, string>();
  const mergedNodes = new Map<
    string,
    ThematicNode & { collapsedMembers: Set<string>; glossCounts: Map<string, number> }
  >();

  for (const n of raw.nodes) {
    const entry = glaux.entries[n.norm_lemma] ?? glaux.entries[normalizeGreekJs(n.lemma)];
    let targetLemma = n.lemma;
    let targetNorm = n.norm_lemma;
    let collapsedLabel: string | null = null;

    if (entry?.up && entry.up.length > 0 && entry.up[0][1] >= 0.42) {
      const parentLemma = entry.up[0][0];
      const parentNorm = normalizeGreekJs(parentLemma);
      if (parentNorm && parentNorm !== n.norm_lemma) {
        targetLemma = parentLemma;
        targetNorm = parentNorm;
        collapsedLabel = n.gloss ? `${n.lemma} (${n.gloss})` : n.lemma;
      }
    }

    const newId = `${n.kind}:${targetNorm}`;
    idRemap.set(n.id, newId);

    const existing = mergedNodes.get(newId);
    if (!existing) {
      const glossCounts = new Map<string, number>();
      if (n.gloss) glossCounts.set(n.gloss, n.count);
      const collapsedMembers = new Set<string>();
      if (collapsedLabel) collapsedMembers.add(collapsedLabel);
      mergedNodes.set(newId, {
        ...n,
        id: newId,
        lemma: targetLemma,
        norm_lemma: targetNorm,
        verses: [...n.verses],
        collapsedMembers,
        glossCounts,
      });
    } else {
      existing.count += n.count;
      existing.degree += n.degree;
      if (n.gloss) {
        existing.glossCounts.set(n.gloss, (existing.glossCounts.get(n.gloss) ?? 0) + n.count);
      }
      if (collapsedLabel) existing.collapsedMembers.add(collapsedLabel);
      const seenV = new Set(existing.verses.map((v) => v.verse_id));
      for (const v of n.verses) {
        if (!seenV.has(v.verse_id) && existing.verses.length < 24) {
          seenV.add(v.verse_id);
          existing.verses.push(v);
        }
      }
    }
  }

  const edgeMap = new Map<string, ThematicEdge>();
  for (const e of raw.edges) {
    const src = idRemap.get(e.source) ?? e.source;
    const tgt = idRemap.get(e.target) ?? e.target;
    if (src === tgt) continue;
    const key = `${src}->${tgt}:${e.relation}:${e.negated ? 'neg' : 'pos'}`;
    const prev = edgeMap.get(key);
    if (!prev) {
      edgeMap.set(key, { ...e, id: key, source: src, target: tgt, verses: [...e.verses] });
    } else {
      prev.weight += e.weight;
      const seenV = new Set(prev.verses.map((v) => v.verse_id));
      for (const v of e.verses) {
        if (!seenV.has(v.verse_id) && prev.verses.length < 16) {
          seenV.add(v.verse_id);
          prev.verses.push(v);
        }
      }
    }
  }

  const finalEdges = Array.from(edgeMap.values()).sort((a, b) => b.weight - a.weight);
  const degMap = new Map<string, number>();
  for (const e of finalEdges) {
    degMap.set(e.source, (degMap.get(e.source) ?? 0) + e.weight);
    degMap.set(e.target, (degMap.get(e.target) ?? 0) + e.weight);
  }

  const finalNodes = Array.from(mergedNodes.values())
    .filter((n) => (degMap.get(n.id) ?? 0) > 0)
    .map((n) => {
      let bestGloss = n.gloss;
      let bestCnt = -1;
      for (const [g, c] of n.glossCounts.entries()) {
        if (c > bestCnt) {
          bestCnt = c;
          bestGloss = g;
        }
      }
      const { glossCounts: _gc, collapsedMembers, ...rest } = n;
      return {
        ...rest,
        gloss: bestGloss,
        degree: degMap.get(n.id) ?? n.degree,
        collapsedMembers: Array.from(collapsedMembers),
      };
    })
    .sort((a, b) => b.degree - a.degree);

  return { nodes: finalNodes, edges: finalEdges };
}

function layoutGraph(
  nodesIn: (ThematicNode & { collapsedMembers?: string[] })[],
  edges: ThematicEdge[],
  layout: LayoutMode,
  labelMode: LabelMode,
  egoNodeId: string | null
): RenderGraph {
  const n = nodesIn.length;
  if (n === 0) return { nodes: [], edges: [] };

  const nodes: PositionedNode[] = nodesIn.map((nd) => {
    const dim = computeNodeDimensions(nd, labelMode);
    return {
      ...nd,
      x: CANVAS_W / 2,
      y: CANVAS_H / 2,
      w: dim.w,
      h: dim.h,
    };
  });

  const byId = new Map(nodes.map((nd, idx) => [nd.id, idx]));

  if (layout === 'sfl') {
    // 3-column SFL Functional Flow: Actors (left) -> Processes (center) -> Goals / Recipients / Qualities (right)
    const outActorCount = new Map<string, number>();
    const inGoalCount = new Map<string, number>();
    for (const e of edges) {
      if (e.role_code === 's') {
        outActorCount.set(e.source, (outActorCount.get(e.source) ?? 0) + e.weight);
      } else {
        inGoalCount.set(e.target, (inGoalCount.get(e.target) ?? 0) + e.weight);
      }
    }

    const colLeft: PositionedNode[] = [];
    const colCenter: PositionedNode[] = [];
    const colRight: PositionedNode[] = [];

    for (const nd of nodes) {
      if (nd.kind === 'process' || nd.kind === 'function') {
        colCenter.push(nd);
      } else if (nd.kind === 'quality') {
        colRight.push(nd);
      } else {
        const a = outActorCount.get(nd.id) ?? 0;
        const g = inGoalCount.get(nd.id) ?? 0;
        if (a > g || (a === g && colLeft.length <= colRight.length)) {
          colLeft.push(nd);
        } else {
          colRight.push(nd);
        }
      }
    }

    const placeCol = (list: PositionedNode[], xBase: number, staggerX: number) => {
      if (list.length === 0) return;
      const usableH = CANVAS_H - 90;
      const stepY = list.length === 1 ? 0 : Math.min(82, usableH / (list.length - 1));
      const startY = CANVAS_H / 2 - ((list.length - 1) * stepY) / 2;
      list.forEach((nd, i) => {
        nd.x = xBase + (list.length > 7 ? (i % 2 === 0 ? -staggerX : staggerX) : 0);
        nd.y = startY + i * stepY;
      });
    };

    placeCol(colLeft, 155, 36);
    placeCol(colCenter, CANVAS_W / 2, 42);
    placeCol(colRight, CANVAS_W - 165, 36);
  } else if (layout === 'radial') {
    // Ego-centric concentric rings around focused node (or highest-degree hub)
    const centerIdx =
      (egoNodeId && byId.has(egoNodeId) ? byId.get(egoNodeId)! : 0) ?? 0;
    const centerId = nodes[centerIdx].id;

    const adj = new Map<string, Set<string>>();
    for (const nd of nodes) adj.set(nd.id, new Set());
    for (const e of edges) {
      adj.get(e.source)?.add(e.target);
      adj.get(e.target)?.add(e.source);
    }

    const ring1: PositionedNode[] = [];
    const ring2: PositionedNode[] = [];
    const directSet = adj.get(centerId) ?? new Set<string>();
    nodes.forEach((nd, idx) => {
      if (idx === centerIdx) {
        nd.x = CANVAS_W / 2;
        nd.y = CANVAS_H / 2;
      } else if (directSet.has(nd.id)) {
        ring1.push(nd);
      } else {
        ring2.push(nd);
      }
    });

    const r1x = Math.min(250, 150 + ring1.length * 10);
    const r1y = Math.min(185, 118 + ring1.length * 6);
    ring1.forEach((nd, i) => {
      const a = (i / Math.max(1, ring1.length)) * Math.PI * 2 - Math.PI / 2;
      nd.x = CANVAS_W / 2 + Math.cos(a) * r1x;
      nd.y = CANVAS_H / 2 + Math.sin(a) * r1y;
    });

    const r2x = Math.min(395, r1x + 125);
    const r2y = Math.min(242, r1y + 68);
    ring2.forEach((nd, i) => {
      const a = (i / Math.max(1, ring2.length)) * Math.PI * 2 - Math.PI / 3;
      nd.x = CANVAS_W / 2 + Math.cos(a) * r2x;
      nd.y = CANVAS_H / 2 + Math.sin(a) * r2y;
    });
  } else {
    // Deterministic Constellation (Fruchterman-Reingold force-directed layout)
    const rx = Math.min(310, 140 + n * 8);
    const ry = Math.min(200, 100 + n * 5);
    nodes.forEach((nd, i) => {
      const angle = (i / Math.max(1, n)) * Math.PI * 2;
      nd.x = CANVAS_W / 2 + Math.cos(angle) * rx;
      nd.y = CANVAS_H / 2 + Math.sin(angle) * ry;
    });

    const k = Math.sqrt((CANVAS_W * CANVAS_H) / Math.max(4, n * 1.45));
    const dispX = new Float64Array(n);
    const dispY = new Float64Array(n);

    for (let iter = 0; iter < 150; iter++) {
      dispX.fill(0);
      dispY.fill(0);
      const temp = 44 * (1 - iter / 155);

      // Repulsion between all pairs (including box-size padding so labels never collide!)
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          let dx = nodes[i].x - nodes[j].x;
          let dy = nodes[i].y - nodes[j].y;
          let dist = Math.hypot(dx, dy);
          if (dist < 1) {
            dx = (i % 2 === 0 ? 1 : -1) * 2;
            dy = (j % 2 === 0 ? 1 : -1) * 2;
            dist = Math.hypot(dx, dy);
          }
          const minSep = (nodes[i].w + nodes[j].w) * 0.48;
          const rep = (k * k) / dist + (dist < minSep ? (minSep - dist) * 2.4 : 0);
          const fx = (dx / dist) * rep;
          const fy = (dy / dist) * rep;
          dispX[i] += fx;
          dispY[i] += fy;
          dispX[j] -= fx;
          dispY[j] -= fy;
        }
      }

      // Edge attraction
      for (const e of edges) {
        const si = byId.get(e.source);
        const ti = byId.get(e.target);
        if (si === undefined || ti === undefined) continue;
        const dx = nodes[si].x - nodes[ti].x;
        const dy = nodes[si].y - nodes[ti].y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const att = ((dist * dist) / (k * 1.15)) * (1 + Math.log1p(e.weight) * 0.25);
        const fx = (dx / dist) * att;
        const fy = (dy / dist) * att;
        dispX[si] -= fx;
        dispY[si] -= fy;
        dispX[ti] += fx;
        dispY[ti] += fy;
      }

      // Gentle gravity toward center + apply capped step
      for (let i = 0; i < n; i++) {
        dispX[i] += (CANVAS_W / 2 - nodes[i].x) * 0.08;
        dispY[i] += (CANVAS_H / 2 - nodes[i].y) * 0.1;
        const len = Math.max(1, Math.hypot(dispX[i], dispY[i]));
        const step = Math.min(len, temp);
        nodes[i].x = Math.max(82, Math.min(CANVAS_W - 82, nodes[i].x + (dispX[i] / len) * step));
        nodes[i].y = Math.max(46, Math.min(CANVAS_H - 46, nodes[i].y + (dispY[i] / len) * step));
      }
    }
  }

  return { nodes, edges };
}

function buildMermaidSource(
  nodes: PositionedNode[],
  edges: ThematicEdge[],
  labelMode: LabelMode
): string {
  const lines = ['flowchart LR'];
  const idMap = new Map<string, string>();
  nodes.forEach((n, idx) => {
    const mid = `N${idx}`;
    idMap.set(n.id, mid);
    const lbl =
      labelMode === 'gloss'
        ? n.gloss || n.lemma
        : labelMode === 'original'
          ? n.lemma
          : n.gloss
            ? `${n.lemma} (${n.gloss})`
            : n.lemma;
    const safe = lbl.replace(/"/g, "'");
    if (n.kind === 'process') {
      lines.push(`  ${mid}(["${safe}"])`);
    } else if (n.kind === 'quality') {
      lines.push(`  ${mid}{"${safe}"}`);
    } else {
      lines.push(`  ${mid}["${safe}"]`);
    }
  });
  for (const e of edges) {
    const s = idMap.get(e.source);
    const t = idMap.get(e.target);
    if (!s || !t) continue;
    const rel = `${e.negated ? 'NOT ' : ''}${e.relation}${e.weight > 1 ? ` ×${e.weight}` : ''}`.replace(
      /"/g,
      "'"
    );
    const arrow = e.negated ? '-.->' : '-->';
    lines.push(`  ${s} ${arrow}|"${rel}"| ${t}`);
  }
  return lines.join('\n');
}

export function ThematicGraphStudio(props: ThematicGraphStudioProps) {
  const [studioView, setStudioView] = createSignal<StudioViewMode>(props.initialView ?? 'formations');
  const [neighborhoodSeed, setNeighborhoodSeed] = createSignal<string | null>(
    props.initialSeedLemma ?? null
  );
  const [scope, setScope] = createSignal<ThematicScope>('pericope');
  const [layout, setLayout] = createSignal<LayoutMode>('sfl');
  const [labelMode, setLabelMode] = createSignal<LabelMode>('both');
  const [abstraction, setAbstraction] = createSignal<AbstractionMode>('L0');
  const [includeFunctionWords, setIncludeFunctionWords] = createSignal(false);
  const [maxNodes, setMaxNodes] = createSignal(26);

  const [rawGraph, setRawGraph] = createSignal<ThematicFormationGraph | null>(null);
  const [glaux, setGlaux] = createSignal<GlauxDistPack | null>(null);
  const [loading, setLoading] = createSignal(false);

  const [selectedNodeId, setSelectedNodeId] = createSignal<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = createSignal<string | null>(null);
  const [nodeDist, setNodeDist] = createSignal<DistributionalNeighbors | null>(null);
  const [nodeDistLoading, setNodeDistLoading] = createSignal(false);

  // Subgraph Selection & Vector-Space Cross-Reference Diffing
  const [subgraphSelectMode, setSubgraphSelectMode] = createSignal(false);
  const [subgraphNodeIds, setSubgraphNodeIds] = createSignal<Set<string>>(new Set());
  const [subgraphEdgeIds, setSubgraphEdgeIds] = createSignal<Set<string>>(new Set());
  const [includeSimilarSubgraph, setIncludeSimilarSubgraph] = createSignal(true);
  const [subgraphFilter, setSubgraphFilter] = createSignal<SubgraphFilterMode>('all');
  const [subgraphResult, setSubgraphResult] = createSignal<SubgraphSearchResult | null>(null);
  const [subgraphLoading, setSubgraphLoading] = createSignal(false);
  const [sidebarTab, setSidebarTab] = createSignal<'inspector' | 'subgraph'>('inspector');
  const [itfSeedNodes, setItfSeedNodes] = createSignal<SubgraphQueryNode[]>([]);
  const [itfSeedEdges, setItfSeedEdges] = createSignal<SubgraphQueryEdge[]>([]);

  createEffect(() => {
    if (props.initialView) setStudioView(props.initialView);
    if (props.initialSeedLemma) setNeighborhoodSeed(props.initialSeedLemma);
  });

  // Pan & Zoom state
  const [zoom, setZoom] = createSignal(1);
  const [pan, setPan] = createSignal({ x: 0, y: 0 });
  const [dragging, setDragging] = createSignal(false);
  let dragOrigin = { x: 0, y: 0, px: 0, py: 0 };
  const [toastMsg, setToastMsg] = createSignal('');
  let svgRef: SVGSVGElement | undefined;

  const anchorRef = createMemo(() => {
    const u = unpackVerseId(props.activeVerseId);
    const b = props.books.find((x) => x.id === u.book);
    return {
      bookName: b?.name ?? `Book ${u.book}`,
      chapter: u.chapter,
      verse: u.verse,
      shortRef: `${b?.usfm ?? u.book} ${u.chapter}:${u.verse}`,
    };
  });

  // Load 3.71M GLAUx distributional pack once in background
  createEffect(() => {
    void engineClient.getGlauxDist().then((pack) => {
      if (pack) setGlaux(pack);
    });
  });

  // Recompute thematic graph from Rust WASM whenever scope / verse / maxNodes / functionWords changes
  createEffect(() => {
    const sc = scope();
    const vid = props.activeVerseId;
    const ver = props.activeVersion;
    const limit = maxNodes();
    const incFn = includeFunctionWords();
    const searchVids =
      sc === 'verses' && props.searchResult
        ? props.searchResult.hits.map((h) => h.verse_id)
        : undefined;

    setLoading(true);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setSubgraphNodeIds(new Set<string>());
    setSubgraphEdgeIds(new Set<string>());
    setSubgraphResult(null);
    setItfSeedNodes([]);
    setItfSeedEdges([]);
    void engineClient
      .getThematicGraph(ver, sc, vid, searchVids, limit, incFn)
      .then((g) => {
        setRawGraph(g);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  });

  // Re-run Subgraph Cross-Reference Search whenever highlighted subgraph or similarity option changes
  createEffect(() => {
    const subIds = subgraphNodeIds();
    const subEdgeIds = subgraphEdgeIds();
    const incSim = includeSimilarSubgraph();
    const dg = displayGraph();
    const rg = rawGraph();
    if (subIds.size === 0 || !rg) {
      setSubgraphResult(null);
      setSubgraphLoading(false);
      return;
    }

    const selectedNodes = dg.nodes.filter((nd) => subIds.has(nd.id));
    if (selectedNodes.length === 0) return;

    const glauxPack = glaux();
    const isHeb = rg.language === 'heb';

    const queryNodes: SubgraphQueryNode[] = selectedNodes.map((nd) => {
      const similarTerms: SubgraphSimilarTerm[] = [];
      const seenSim = new Set<string>();
      if (incSim && glauxPack && !isHeb && nd.kind !== 'function') {
        const ge =
          glauxPack.entries[nd.norm_lemma] ?? glauxPack.entries[normalizeGreekJs(nd.lemma)];
        if (ge) {
          for (const [lem, cos] of (ge.nb ?? []).slice(0, 8)) {
            const nl = normalizeGreekJs(lem);
            if (!nl || nl === nd.norm_lemma || seenSim.has(nl)) continue;
            seenSim.add(nl);
            similarTerms.push({
              norm_lemma: nl,
              lemma: lem,
              relation: 'neighbor',
              similarity: cos,
            });
          }
          for (const [lem, sc] of (ge.up ?? []).slice(0, 4)) {
            const nl = normalizeGreekJs(lem);
            if (!nl || nl === nd.norm_lemma || seenSim.has(nl)) continue;
            seenSim.add(nl);
            similarTerms.push({
              norm_lemma: nl,
              lemma: lem,
              relation: 'hypernym',
              similarity: Math.min(0.95, Math.max(0.3, sc)),
            });
          }
          for (const [lem, sc] of (ge.dn ?? []).slice(0, 4)) {
            const nl = normalizeGreekJs(lem);
            if (!nl || nl === nd.norm_lemma || seenSim.has(nl)) continue;
            seenSim.add(nl);
            similarTerms.push({
              norm_lemma: nl,
              lemma: lem,
              relation: 'hyponym',
              similarity: Math.min(0.95, Math.max(0.3, sc)),
            });
          }
        }
      }
      return {
        norm_lemma: nd.norm_lemma,
        lemma: nd.lemma,
        gloss: nd.gloss,
        kind: nd.kind,
        is_function_word: nd.kind === 'function',
        similar_terms: similarTerms,
      };
    });

    const nodeLookup = new Map(selectedNodes.map((n) => [n.id, n]));
    const queryEdges: SubgraphQueryEdge[] = dg.edges
      .filter(
        (e) =>
          (subIds.has(e.source) && subIds.has(e.target)) || subEdgeIds.has(e.id)
      )
      .map((e) => {
        const s = nodeLookup.get(e.source);
        const t = nodeLookup.get(e.target);
        return {
          source_norm: s?.norm_lemma ?? e.source,
          target_norm: t?.norm_lemma ?? e.target,
          relation: e.relation,
          role_code: e.role_code,
          negated: e.negated,
        };
      });

    const anchorIds = new Set<number>([props.activeVerseId]);
    for (const nd of selectedNodes) {
      for (const v of nd.verses.slice(0, 3)) anchorIds.add(v.verse_id);
    }

    setSubgraphLoading(true);
    void engineClient
      .searchThematicSubgraph({
        version_code: rg.version_code,
        nodes: queryNodes,
        edges: queryEdges,
        anchor_verse_ids: [...anchorIds],
        include_similar: incSim,
        max_results: 45,
      })
      .then((res) => {
        setSubgraphResult(res);
        setSubgraphLoading(false);
      })
      .catch(() => setSubgraphLoading(false));
  });

  function toggleSubgraphNode(nodeId: string) {
    setSubgraphNodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      if (next.size > 0) setSidebarTab('subgraph');
      return next;
    });
  }

  function selectEdgeAsSubgraph(edge: ThematicEdge) {
    setSubgraphNodeIds(new Set<string>([edge.source, edge.target]));
    setSubgraphEdgeIds(new Set<string>([edge.id]));
    setSidebarTab('subgraph');
  }

  function clearSubgraph() {
    setSubgraphNodeIds(new Set<string>());
    setSubgraphEdgeIds(new Set<string>());
    setSubgraphResult(null);
    setSidebarTab('inspector');
  }

  function openEdgeInItf(edge: ThematicEdge) {
    const dg = displayGraph();
    const src = dg.nodes.find((n) => n.id === edge.source);
    const tgt = dg.nodes.find((n) => n.id === edge.target);
    if (!src || !tgt) return;
    setItfSeedNodes([
      {
        norm_lemma: src.norm_lemma,
        lemma: src.lemma,
        gloss: src.gloss,
        kind: src.kind,
        is_function_word: src.kind === 'function',
        similar_terms: [],
      },
      {
        norm_lemma: tgt.norm_lemma,
        lemma: tgt.lemma,
        gloss: tgt.gloss,
        kind: tgt.kind,
        is_function_word: tgt.kind === 'function',
        similar_terms: [],
      },
    ]);
    setItfSeedEdges([
      {
        source_norm: src.norm_lemma,
        target_norm: tgt.norm_lemma,
        relation: edge.relation,
        role_code: edge.role_code,
        negated: edge.negated,
      },
    ]);
    setStudioView('itf');
  }

  function openSubgraphInItf() {
    const dg = displayGraph();
    const subIds = subgraphNodeIds();
    const selectedNodes = dg.nodes.filter((nd) => subIds.has(nd.id));
    if (selectedNodes.length === 0) return;
    const nodeLookup = new Map(selectedNodes.map((n) => [n.id, n]));
    const subEdgeIds = subgraphEdgeIds();
    const edges: SubgraphQueryEdge[] = dg.edges
      .filter((e) => (subIds.has(e.source) && subIds.has(e.target)) || subEdgeIds.has(e.id))
      .map((e) => ({
        source_norm: nodeLookup.get(e.source)?.norm_lemma ?? e.source,
        target_norm: nodeLookup.get(e.target)?.norm_lemma ?? e.target,
        relation: e.relation,
        role_code: e.role_code,
        negated: e.negated,
      }));
    setItfSeedNodes(
      selectedNodes.map((nd) => ({
        norm_lemma: nd.norm_lemma,
        lemma: nd.lemma,
        gloss: nd.gloss,
        kind: nd.kind,
        is_function_word: nd.kind === 'function',
        similar_terms: [],
      }))
    );
    setItfSeedEdges(edges);
    setStudioView('itf');
  }

  const filteredSubgraphHits = createMemo(() => {
    const res = subgraphResult();
    if (!res) return [];
    const f = subgraphFilter();
    if (f === 'all') return res.hits;
    if (f === 'exact') return res.hits.filter((h) => h.match_tier === 'exact');
    if (f === 'similar') return res.hits.filter((h) => h.match_tier === 'similar' || h.match_tier === 'partial');
    return res.hits.filter((h) => h.polarity_flipped || h.verse_negated);
  });

  const displayGraph = createMemo<RenderGraph>(() => {
    const g = rawGraph();
    if (!g) return { nodes: [], edges: [] };
    const pre = abstraction() === 'L1' ? applyL1Abstraction(g, glaux()) : { nodes: g.nodes, edges: g.edges };
    return layoutGraph(pre.nodes, pre.edges, layout(), labelMode(), selectedNodeId());
  });

  const nodeById = createMemo(() => {
    const m = new Map<string, PositionedNode>();
    for (const nd of displayGraph().nodes) m.set(nd.id, nd);
    return m;
  });

  const selectedNode = createMemo(() =>
    selectedNodeId() ? nodeById().get(selectedNodeId()!) ?? null : null
  );

  const selectedEdge = createMemo(() =>
    selectedEdgeId()
      ? displayGraph().edges.find((e) => e.id === selectedEdgeId()) ?? null
      : null
  );

  const selectedGlauxEntry = createMemo<GlauxDistEntry | null>(() => {
    const nd = selectedNode();
    const g = glaux();
    if (!nd || !g || rawGraph()?.language === 'heb') return null;
    return g.entries[nd.norm_lemma] ?? g.entries[normalizeGreekJs(nd.lemma)] ?? null;
  });

  // Compute live corpus distributional neighbors when a node is selected
  createEffect(() => {
    const nd = selectedNode();
    const g = rawGraph();
    if (!nd || !g || nd.sample_token_id == null) {
      setNodeDist(null);
      return;
    }
    setNodeDistLoading(true);
    void engineClient
      .getDistributionalNeighbors(g.version_code, nd.sample_token_id, 10)
      .then((res) => {
        setNodeDist(res);
        setNodeDistLoading(false);
      })
      .catch(() => setNodeDistLoading(false));
  });

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2400);
  }

  function resetView() {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }

  async function copyMermaid() {
    const dg = displayGraph();
    const src = buildMermaidSource(dg.nodes, dg.edges, labelMode());
    try {
      await navigator.clipboard.writeText(src);
      showToast('Copied Mermaid thematic graph to clipboard');
    } catch {
      showToast('Clipboard blocked — use Export SVG');
    }
  }

  function downloadSvg() {
    if (!svgRef) return;
    const clone = svgRef.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const blob = new Blob([clone.outerHTML], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `thematic-formation-${anchorRef().shortRef.replace(/[:\s]+/g, '-').toLowerCase()}-${scope()}.svg`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded SVG diagram');
  }

  const isHebGraph = createMemo(() => rawGraph()?.language === 'heb');

  // Precompute multi-edge curve offsets so parallel relations between the same pair stay readable
  const edgeGeometries = createMemo(() => {
    const dg = displayGraph();
    const map = nodeById();
    const pairCounts = new Map<string, number>();
    const pairIndex = new Map<string, number>();
    for (const e of dg.edges) {
      const key = e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`;
      pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
    }

    return dg.edges
      .map((e) => {
        const s = map.get(e.source);
        const t = map.get(e.target);
        if (!s || !t) return null;
        const key = e.source < e.target ? `${e.source}|${e.target}` : `${e.target}|${e.source}`;
        const total = pairCounts.get(key) ?? 1;
        const idx = pairIndex.get(key) ?? 0;
        pairIndex.set(key, idx + 1);

        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const ux = dx / dist;
        const uy = dy / dist;

        // Trim line endpoints to stop cleanly at target shape boundary
        const startPad = Math.min(s.w * 0.48, s.h * 0.65);
        const endPad = Math.min(t.w * 0.52, t.h * 0.68) + 5;
        const x1 = s.x + ux * startPad;
        const y1 = s.y + uy * startPad;
        const x2 = t.x - ux * endPad;
        const y2 = t.y - uy * endPad;

        const curveSign = total > 1 ? (idx - (total - 1) / 2) * 44 : 18;
        const mx = (x1 + x2) / 2 - uy * curveSign;
        const my = (y1 + y2) / 2 + ux * curveSign;

        // Midpoint of quadratic bezier at t=0.5
        const lx = 0.25 * x1 + 0.5 * mx + 0.25 * x2;
        const ly = 0.25 * y1 + 0.5 * my + 0.25 * y2;

        return {
          edge: e,
          d: `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
          lx,
          ly,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  });

  const isHighlightedEdge = (e: ThematicEdge) => {
    if (selectedEdgeId()) return e.id === selectedEdgeId();
    if (selectedNodeId()) return e.source === selectedNodeId() || e.target === selectedNodeId();
    return true;
  };

  const isHighlightedNode = (nd: PositionedNode) => {
    if (selectedNodeId()) {
      if (nd.id === selectedNodeId()) return true;
      return displayGraph().edges.some(
        (e) =>
          (e.source === selectedNodeId() && e.target === nd.id) ||
          (e.target === selectedNodeId() && e.source === nd.id)
      );
    }
    if (selectedEdge()) {
      return nd.id === selectedEdge()!.source || nd.id === selectedEdge()!.target;
    }
    return true;
  };

  const scopeOptions = createMemo(() => {
    const opts: { value: ThematicScope; label: string }[] = [
      { value: 'verse', label: `Verse (${anchorRef().shortRef})` },
      { value: 'pericope', label: 'Pericope (±5v)' },
      { value: 'chapter', label: `Ch. ${anchorRef().chapter}` },
      { value: 'book', label: anchorRef().bookName },
    ];
    if (props.searchResult && props.searchResult.hits.length > 0) {
      opts.push({ value: 'verses', label: `Search (${props.searchResult.hits.length})` });
    }
    return opts;
  });

  return (
    <div class="tf-studio">
      {/* STUDIO MODE SWITCHER */}
      <div class="tf-studio-modes">
        <SegmentTabs
          ariaLabel="Studio Mode"
          value={studioView()}
          onChange={(v) => setStudioView(v as StudioViewMode)}
          options={[
            { value: 'formations', label: 'Thematic Formations (SFL)' },
            { value: 'itf', label: 'Intertextual (ITF Mean + Multiple)' },
            { value: 'neighborhood', label: 'Semantic Neighborhood (POS Hierarchy)' },
          ]}
        />
        <Show when={studioView() === 'formations'}>
          <div class="tf-studio-mode-actions">
            <label
              class="tf-check-pill"
              title="Include low-abstraction function words and logical operators (negators, conditionals, prepositions) for polarity and operator diffing"
            >
              <input
                type="checkbox"
                checked={includeFunctionWords()}
                onChange={(e) => setIncludeFunctionWords(e.currentTarget.checked)}
              />
              <span>Function Words</span>
            </label>
            <button
              type="button"
              class={`btn btn-xs ${subgraphSelectMode() ? 'btn-primary' : ''}`}
              onClick={() => setSubgraphSelectMode((v) => !v)}
              title="Toggle subgraph highlight mode (or Shift+Click any nodes to build a cross-reference subgraph)"
            >
              <GitCompare size={12} />
              {subgraphSelectMode()
                ? `Selecting Subgraph (${subgraphNodeIds().size})`
                : subgraphNodeIds().size > 0
                  ? `Subgraph (${subgraphNodeIds().size})`
                  : 'Select Subgraph'}
            </button>
            <Show when={subgraphNodeIds().size > 0}>
              <button type="button" class="btn btn-xs" onClick={clearSubgraph}>
                Clear ({subgraphNodeIds().size})
              </button>
            </Show>
          </div>
        </Show>
      </div>

      <Show
        when={studioView() === 'formations'}
        fallback={
          <Show
            when={studioView() === 'itf'}
            fallback={
              <SemanticNeighborhoodGraph
                versionCode={rawGraph()?.version_code ?? props.activeVersion}
                seedLemma={neighborhoodSeed()}
                glaux={glaux()}
                onSelectSeed={setNeighborhoodSeed}
                onJumpLemmaSearch={(lemma) => {
                  props.onRunCommand(`.${lemma}`, rawGraph()?.version_code ?? props.activeVersion);
                  props.onClose?.();
                }}
              />
            }
          >
            <IntertextualFormationsView
              activeVersion={props.activeVersion}
              rawGraph={rawGraph()}
              glaux={glaux()}
              seedNodes={itfSeedNodes()}
              seedEdges={itfSeedEdges()}
              anchorVerseIds={[props.activeVerseId]}
              onSelectSeed={(nodes, edges) => {
                setItfSeedNodes(nodes);
                setItfSeedEdges(edges);
              }}
              onJumpVerse={(vid) => props.onJumpVerse(vid)}
              onClose={props.onClose}
            />
          </Show>
        }
      >
      {/* TOP CONTROL BAR */}
      <div class="tf-toolbar">
        <div class="tf-toolbar-group">
          <SegmentTabs
            ariaLabel="Thematic graph scope"
            value={scope()}
            onChange={(v) => setScope(v as ThematicScope)}
            options={scopeOptions()}
          />
        </div>

        <div class="tf-toolbar-group">
          <SegmentTabs
            ariaLabel="Label language mode"
            value={labelMode()}
            onChange={(v) => setLabelMode(v as LabelMode)}
            options={[
              { value: 'both', label: 'Orig + Gloss' },
              { value: 'gloss', label: 'Gloss' },
              { value: 'original', label: 'Original' },
            ]}
          />
          <SegmentTabs
            ariaLabel="Graph layout"
            value={layout()}
            onChange={(v) => setLayout(v as LayoutMode)}
            options={[
              { value: 'sfl', label: 'SFL Flow' },
              { value: 'force', label: 'Constellation' },
              { value: 'radial', label: 'Radial Ego' },
            ]}
          />
          <Show when={!isHebGraph()}>
            <SegmentTabs
              ariaLabel="Abstraction level"
              value={abstraction()}
              onChange={(v) => setAbstraction(v as AbstractionMode)}
              options={[
                { value: 'L0', label: 'L0 Wording' },
                { value: 'L1', label: 'L1 Field DAG' },
              ]}
            />
          </Show>
        </div>

        <div class="tf-toolbar-group">
          <label class="tf-density-label" title="Maximum nodes displayed">
            <span>Nodes: {maxNodes()}</span>
            <input
              type="range"
              min="12"
              max="48"
              step="2"
              value={maxNodes()}
              onInput={(e) => setMaxNodes(Number(e.currentTarget.value))}
            />
          </label>
          <button type="button" class="btn btn-xs" onClick={() => void copyMermaid()} title="Copy Mermaid diagram">
            <Copy size={12} /> Mermaid
          </button>
          <button type="button" class="btn btn-xs" onClick={downloadSvg} title="Download standalone SVG">
            <Download size={12} /> SVG
          </button>
        </div>
      </div>

      {/* LEGEND & METADATA STRIP */}
      <div class="tf-legend-bar">
        <div class="tf-legend-items">
          <span class="tf-leg-pill tf-leg-participant">
            <span class="tf-shape-rect" /> Participant (Nominal)
          </span>
          <span class="tf-leg-pill tf-leg-process">
            <span class="tf-shape-ellipse" /> Process (Verbal)
          </span>
          <span class="tf-leg-pill tf-leg-quality">
            <span class="tf-shape-diamond" /> Quality / Circumstance
          </span>
          <Show when={includeFunctionWords()}>
            <span class="tf-leg-pill tf-leg-function">
              <span class="tf-shape-fn" /> Function / Operator
            </span>
          </Show>
          <span class="tf-leg-pill tf-leg-neg">
            <span class="tf-shape-neg" /> Negated (¬)
          </span>
        </div>
        <div class="tf-legend-meta">
          <Show when={rawGraph()}>
            {(g) => (
              <span>
                <strong>{g().version_code}</strong> · {g().total_verses}v · {g().total_clauses} clauses ·{' '}
                {displayGraph().nodes.length} nodes · {displayGraph().edges.length} edges
                {g().used_syntax_trees ? ' · MACULA Syntax' : ' · Morph Fallback'}
              </span>
            )}
          </Show>
          <Show when={toastMsg()}>
            <span role="status" aria-live="polite" class="tf-toast">
              {toastMsg()}
            </span>
          </Show>
        </div>
      </div>

      {/* MAIN SPLIT WORKSPACE: INTERACTIVE SVG CANVAS + INSPECTOR */}
      <div class="tf-workspace">
        <div
          class={`tf-canvas-wrap ${dragging() ? 'is-dragging' : ''}`}
          onPointerDown={(e) => {
            if ((e.target as Element).closest('[data-interactive="true"]')) return;
            setDragging(true);
            dragOrigin = { x: e.clientX, y: e.clientY, px: pan().x, py: pan().y };
          }}
          onPointerMove={(e) => {
            if (!dragging()) return;
            setPan({
              x: dragOrigin.px + (e.clientX - dragOrigin.x),
              y: dragOrigin.py + (e.clientY - dragOrigin.y),
            });
          }}
          onPointerUp={() => setDragging(false)}
          onPointerLeave={() => setDragging(false)}
          onWheel={(e) => {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 1.1 : 0.91;
            setZoom((z) => Math.max(0.45, Math.min(2.6, z * delta)));
          }}
        >
          <div class="tf-zoom-controls">
            <button type="button" class="btn btn-xs" onClick={() => setZoom((z) => Math.min(2.6, z * 1.18))} title="Zoom in">
              <ZoomIn size={13} />
            </button>
            <button type="button" class="btn btn-xs" onClick={() => setZoom((z) => Math.max(0.45, z / 1.18))} title="Zoom out">
              <ZoomOut size={13} />
            </button>
            <button type="button" class="btn btn-xs" onClick={resetView} title="Reset pan & zoom">
              <RotateCcw size={13} />
            </button>
          </div>

          <Show
            when={!loading() && displayGraph().nodes.length > 0}
            fallback={
              <div class="tf-empty-center">
                <EmptyState
                  icon={<Network size={22} />}
                  title={loading() ? 'Extracting Lemke/SFL Thematic Formation Graph…' : 'No thematic edges in this scope'}
                  description="Switch to Pericope, Chapter, or Whole Book to visualize recurring Participant–Process–Quality formations with bilingual glosses."
                />
              </div>
            }
          >
            <svg
              ref={svgRef}
              class="tf-svg"
              viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
              role="img"
              aria-label={`Thematic formation graph for ${anchorRef().shortRef}`}
              onClick={(e) => {
                if (!(e.target as Element).closest('[data-interactive="true"]')) {
                  setSelectedNodeId(null);
                  setSelectedEdgeId(null);
                }
              }}
            >
              <defs>
                <marker
                  id="tf-arrow"
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--tf-edge-stroke)" />
                </marker>
                <marker
                  id="tf-arrow-neg"
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--tf-neg-stroke)" />
                </marker>
                <marker
                  id="tf-arrow-hi"
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--accent)" />
                </marker>
              </defs>

              <g transform={`translate(${pan().x}, ${pan().y}) scale(${zoom()})`}>
                {/* EDGES */}
                <For each={edgeGeometries()}>
                  {(g) => {
                    const active = () => isHighlightedEdge(g.edge);
                    const isSel = () => selectedEdgeId() === g.edge.id;
                    const inSub = () =>
                      subgraphEdgeIds().has(g.edge.id) ||
                      (subgraphNodeIds().has(g.edge.source) && subgraphNodeIds().has(g.edge.target));
                    const strokeW = Math.min(4.2, 1.35 + Math.log2(g.edge.weight + 1) * 0.7);
                    return (
                      <g
                        data-interactive="true"
                        class={`tf-edge ${active() ? '' : 'is-dim'} ${isSel() ? 'is-selected' : ''} ${inSub() ? 'in-subgraph' : ''}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          if (ev.shiftKey || subgraphSelectMode()) {
                            selectEdgeAsSubgraph(g.edge);
                            return;
                          }
                          setSelectedNodeId(null);
                          setSelectedEdgeId(g.edge.id);
                          setSidebarTab('inspector');
                        }}
                      >
                        <path d={g.d} fill="none" stroke="transparent" stroke-width="14" />
                        <path
                          d={g.d}
                          fill="none"
                          stroke={
                            isSel()
                              ? 'var(--accent)'
                              : g.edge.negated
                                ? 'var(--tf-neg-stroke)'
                                : 'var(--tf-edge-stroke)'
                          }
                          stroke-width={isSel() ? strokeW + 1 : strokeW}
                          stroke-dasharray={g.edge.negated ? '5 4' : undefined}
                          marker-end={
                            isSel()
                              ? 'url(#tf-arrow-hi)'
                              : g.edge.negated
                                ? 'url(#tf-arrow-neg)'
                                : 'url(#tf-arrow)'
                          }
                        />
                        <g transform={`translate(${g.lx.toFixed(1)}, ${g.ly.toFixed(1)})`}>
                          <rect
                            x="-36"
                            y="-9"
                            width="72"
                            height="18"
                            rx="9"
                            class={`tf-edge-pill ${g.edge.negated ? 'is-neg' : ''}`}
                          />
                          <text
                            text-anchor="middle"
                            dominant-baseline="central"
                            class={`tf-edge-label ${g.edge.negated ? 'is-neg' : ''}`}
                          >
                            {g.edge.negated ? '¬ ' : ''}
                            {g.edge.relation}
                            {g.edge.weight > 1 ? ` ×${g.edge.weight}` : ''}
                          </text>
                        </g>
                      </g>
                    );
                  }}
                </For>

                {/* NODES (Lemke / SFL Shape Grammar) */}
                <For each={displayGraph().nodes}>
                  {(nd) => {
                    const active = () => isHighlightedNode(nd);
                    const isSel = () => selectedNodeId() === nd.id;
                    const inSub = () => subgraphNodeIds().has(nd.id);
                    const primaryText = () =>
                      labelMode() === 'gloss' ? nd.gloss || nd.lemma : nd.lemma;
                    const secondaryText = () =>
                      labelMode() === 'both' ? nd.gloss : '';
                    const isOrigPrimary = () => labelMode() !== 'gloss';

                    return (
                      <g
                        data-interactive="true"
                        class={`tf-node tf-node-${nd.kind} ${active() ? '' : 'is-dim'} ${isSel() ? 'is-selected' : ''} ${inSub() ? 'in-subgraph' : ''}`}
                        transform={`translate(${nd.x.toFixed(1)}, ${nd.y.toFixed(1)})`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          if (ev.shiftKey || subgraphSelectMode()) {
                            toggleSubgraphNode(nd.id);
                            return;
                          }
                          setSelectedEdgeId(null);
                          setSelectedNodeId(nd.id);
                          setSidebarTab('inspector');
                        }}
                      >
                        <Show when={nd.kind === 'participant'}>
                          <rect
                            x={-nd.w / 2}
                            y={-nd.h / 2}
                            width={nd.w}
                            height={nd.h}
                            rx="7"
                            class="tf-node-shape"
                          />
                        </Show>
                        <Show when={nd.kind === 'process'}>
                          <ellipse
                            cx="0"
                            cy="0"
                            rx={nd.w / 2}
                            ry={nd.h / 2}
                            class="tf-node-shape"
                          />
                        </Show>
                        <Show when={nd.kind === 'quality'}>
                          <polygon
                            points={`0,${-nd.h / 2} ${nd.w / 2},0 0,${nd.h / 2} ${-nd.w / 2},0`}
                            class="tf-node-shape"
                          />
                        </Show>
                        <Show when={nd.kind === 'function'}>
                          <polygon
                            points={`${-nd.w / 2 + 10},${-nd.h / 2} ${nd.w / 2 - 10},${-nd.h / 2} ${nd.w / 2},0 ${nd.w / 2 - 10},${nd.h / 2} ${-nd.w / 2 + 10},${nd.h / 2} ${-nd.w / 2},0`}
                            class="tf-node-shape"
                          />
                        </Show>

                        <text
                          y={secondaryText() ? -6 : 1}
                          text-anchor="middle"
                          dominant-baseline="central"
                          class={`tf-node-title ${isOrigPrimary() && isHebGraph() ? 'text-heb' : isOrigPrimary() ? 'text-grc' : ''}`}
                        >
                          {primaryText()}
                        </text>
                        <Show when={secondaryText()}>
                          <text
                            y="10"
                            text-anchor="middle"
                            dominant-baseline="central"
                            class="tf-node-gloss"
                          >
                            {secondaryText()}
                          </text>
                        </Show>

                        {/* Subgraph selected checkmark */}
                        <Show when={inSub()}>
                          <g transform={`translate(${(-nd.w / 2 + 4).toFixed(1)}, ${(-nd.h / 2 + 2).toFixed(1)})`}>
                            <circle r="8" fill="#10b981" />
                            <text text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="9" font-weight="700">
                              ✓
                            </text>
                          </g>
                        </Show>

                        {/* Frequency or L1-collapsed badge */}
                        <Show when={nd.count > 1 || (nd.collapsedMembers && nd.collapsedMembers.length > 0)}>
                          <g transform={`translate(${(nd.w / 2 - 4).toFixed(1)}, ${(-nd.h / 2 + 2).toFixed(1)})`}>
                            <rect x="-13" y="-8" width="26" height="15" rx="7.5" class="tf-count-badge" />
                            <text text-anchor="middle" dominant-baseline="central" class="tf-count-text">
                              {nd.collapsedMembers && nd.collapsedMembers.length > 0
                                ? `↑${nd.collapsedMembers.length}`
                                : `${nd.count}×`}
                            </text>
                          </g>
                        </Show>
                      </g>
                    );
                  }}
                </For>
              </g>
            </svg>
          </Show>
        </div>

        {/* INSPECTOR & SUBGRAPH CROSS-REFERENCES SIDEBAR */}
        <aside class="tf-inspector">
          <Show when={subgraphNodeIds().size > 0}>
            <div class="tf-sidebar-tabs">
              <button
                type="button"
                class={`tf-sidebar-tab ${sidebarTab() === 'subgraph' ? 'active' : ''}`}
                onClick={() => setSidebarTab('subgraph')}
              >
                <GitCompare size={12} /> Subgraph X-Refs ({subgraphResult()?.hits.length ?? '…'})
              </button>
              <button
                type="button"
                class={`tf-sidebar-tab ${sidebarTab() === 'inspector' ? 'active' : ''}`}
                onClick={() => setSidebarTab('inspector')}
              >
                Inspector
              </button>
            </div>
          </Show>

          <Show when={subgraphNodeIds().size > 0 && sidebarTab() === 'subgraph'}>
            <div class="tf-insp-body">
              <div class="tf-insp-head" style={{ 'margin-bottom': '6px' }}>
                <div class="tf-insp-label" style={{ margin: 0 }}>
                  Highlighted Subgraph ({subgraphNodeIds().size} nodes)
                </div>
                <button
                  type="button"
                  class="btn btn-xs btn-primary"
                  onClick={openSubgraphInItf}
                  title="Compare Mean Prototype + Multiple Realizations across corpora"
                >
                  Open in ITF Mean + Multiple →
                </button>
              </div>
              <div class="tf-chip-wrap" style={{ 'margin-bottom': '8px' }}>
                <For each={displayGraph().nodes.filter((n) => subgraphNodeIds().has(n.id))}>
                  {(nd) => (
                    <button
                      type="button"
                      class="tf-mini-chip clickable"
                      onClick={() => toggleSubgraphNode(nd.id)}
                      title="Click to remove from subgraph query"
                    >
                      <span class={isHebGraph() ? 'text-heb' : 'text-grc'}>{nd.lemma}</span>
                      <Show when={nd.gloss}>
                        <span class="tf-chip-gloss">{nd.gloss}</span>
                      </Show>
                      <span class="pane-meta">×</span>
                    </button>
                  )}
                </For>
              </div>

              <label class="tf-check-pill" style={{ 'margin-bottom': '8px' }}>
                <input
                  type="checkbox"
                  checked={includeSimilarSubgraph()}
                  onChange={(e) => setIncludeSimilarSubgraph(e.currentTarget.checked)}
                />
                <span>Include Vector-Space Substitutes (synonyms / hypernyms / hyponyms)</span>
              </label>

              <Show when={(subgraphResult()?.expanded_terms?.length ?? 0) > 0}>
                <div class="tf-insp-section">
                  <div class="tf-subhead">Vector Substitutes Matched Across Corpus</div>
                  <div class="tf-chip-wrap">
                    <For each={subgraphResult()?.expanded_terms ?? []}>
                      {(slot) => (
                        <For each={slot.substitutes.slice(0, 4)}>
                          {(sub) => (
                            <span class="tf-mini-chip">
                              <span class={isHebGraph() ? 'text-heb' : 'text-grc'}>
                                {slot.query_lemma} → {sub.lemma}
                              </span>
                              <span class="pane-meta">{sub.similarity.toFixed(2)}</span>
                            </span>
                          )}
                        </For>
                      )}
                    </For>
                  </div>
                </div>
              </Show>

              <Show when={subgraphResult()}>
                {(res) => (
                  <>
                    <div class="tf-sub-filters">
                      <button
                        type="button"
                        class={`tf-sub-filter ${subgraphFilter() === 'all' ? 'active' : ''}`}
                        onClick={() => setSubgraphFilter('all')}
                      >
                        All ({res().hits.length})
                      </button>
                      <button
                        type="button"
                        class={`tf-sub-filter ${subgraphFilter() === 'exact' ? 'active' : ''}`}
                        onClick={() => setSubgraphFilter('exact')}
                      >
                        Exact ({res().exact_count})
                      </button>
                      <button
                        type="button"
                        class={`tf-sub-filter ${subgraphFilter() === 'similar' ? 'active' : ''}`}
                        onClick={() => setSubgraphFilter('similar')}
                      >
                        Similar ({res().similar_count})
                      </button>
                      <button
                        type="button"
                        class={`tf-sub-filter is-neg ${subgraphFilter() === 'negated' ? 'active' : ''}`}
                        onClick={() => setSubgraphFilter('negated')}
                      >
                        Negated Flip ¬ ({res().negated_flip_count})
                      </button>
                    </div>

                    <div class="tf-xref-list">
                      <For each={filteredSubgraphHits()}>
                        {(hit) => (
                          <button
                            type="button"
                            class={`tf-xref-card ${hit.polarity_flipped ? 'is-flipped' : ''}`}
                            onClick={() => {
                              props.onJumpVerse(hit.verse_id);
                              props.onClose?.();
                            }}
                          >
                            <div class="tf-xref-head">
                              <span class="tf-xref-ref">{hit.reference}</span>
                              <div class="tf-xref-badges">
                                <span class={`tf-tier-badge is-${hit.match_tier}`}>
                                  {hit.match_tier === 'exact'
                                    ? 'EXACT'
                                    : `${hit.match_tier.toUpperCase()} ${hit.similarity_score.toFixed(2)}`}
                                </span>
                                <Show when={hit.polarity_flipped}>
                                  <span class="tf-flip-badge">¬ FLIPPED</span>
                                </Show>
                              </div>
                            </div>

                            <div class="tf-xref-slots">
                              <For each={hit.matched_slots}>
                                {(sl) => (
                                  <span
                                    class={`tf-slot-pill ${sl.match_kind === 'exact' ? 'is-exact' : 'is-sim'}`}
                                  >
                                    <Show
                                      when={sl.match_kind === 'exact'}
                                      fallback={
                                        <>
                                          {sl.query_lemma} → <strong>{sl.matched_lemma}</strong>
                                          {sl.matched_gloss ? ` (${sl.matched_gloss})` : ''}{' '}
                                          {sl.similarity.toFixed(2)}
                                        </>
                                      }
                                    >
                                      <strong>{sl.matched_lemma}</strong>
                                      {sl.matched_gloss ? ` (${sl.matched_gloss})` : ''}
                                    </Show>
                                  </span>
                                )}
                              </For>
                            </div>

                            <Show when={hit.added_operators.length > 0 || hit.missing_operators.length > 0}>
                              <div class="tf-op-diff-row">
                                <For each={hit.added_operators}>
                                  {(op) => (
                                    <span class={`tf-op-chip is-add ${op.is_negation ? 'is-neg' : ''}`}>
                                      + {op.lemma}
                                      {op.gloss ? ` (${op.gloss})` : ''}
                                    </span>
                                  )}
                                </For>
                                <For each={hit.missing_operators}>
                                  {(op) => (
                                    <span class={`tf-op-chip is-miss ${op.is_negation ? 'is-neg' : ''}`}>
                                      − {op.lemma}
                                      {op.gloss ? ` (${op.gloss})` : ''}
                                    </span>
                                  )}
                                </For>
                              </div>
                            </Show>

                            <div class="tf-xref-snippet">{hit.snippet}</div>
                          </button>
                        )}
                      </For>
                    </div>
                  </>
                )}
              </Show>

              <Show when={subgraphLoading()}>
                <div class="pane-meta" style={{ padding: '8px 0' }}>
                  Searching corpus for exact, similar &amp; polarity-flipped subgraph cross-references…
                </div>
              </Show>
            </div>
          </Show>

          <Show when={(subgraphNodeIds().size === 0 || sidebarTab() === 'inspector') && selectedNode()}>
            {(nd) => {
              const gEntry = () => selectedGlauxEntry();
              const procType = () => {
                const pt = gEntry()?.pt;
                return pt != null && glaux()?.processTypes?.[String(pt)]
                  ? glaux()!.processTypes[String(pt)]
                  : null;
              };
              return (
                <div class="tf-insp-body">
                  <div class="tf-insp-head">
                    <div>
                      <div
                        class={isHebGraph() ? 'text-heb' : 'text-grc'}
                        style={{ 'font-size': isHebGraph() ? '1.45rem' : '1.18rem', 'font-weight': 600 }}
                      >
                        {nd().lemma}
                      </div>
                      <Show when={nd().gloss}>
                        <div class="tf-insp-gloss">"{nd().gloss}"</div>
                      </Show>
                    </div>
                    <Badge variant="accent">{nd().kind}</Badge>
                  </div>

                  <div class="tf-insp-actions">
                    <button
                      type="button"
                      class="btn btn-xs btn-primary"
                      onClick={() => {
                        props.onRunCommand(`.${nd().norm_lemma}`, rawGraph()?.version_code);
                        props.onClose?.();
                      }}
                    >
                      Search Lemma <ArrowUpRight size={11} />
                    </button>
                    <button
                      type="button"
                      class={`btn btn-xs ${subgraphNodeIds().has(nd().id) ? 'btn-primary' : ''}`}
                      onClick={() => toggleSubgraphNode(nd().id)}
                      title="Include or remove this term in the Subgraph Cross-Reference query"
                    >
                      <GitCompare size={11} />
                      {subgraphNodeIds().has(nd().id) ? 'In Subgraph ✓' : '+ Add to Subgraph'}
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => {
                        setNeighborhoodSeed(nd().lemma);
                        setStudioView('neighborhood');
                      }}
                      title="Open POS-colored Semantic Neighborhood hierarchy centered on this term"
                    >
                      <Layers size={11} /> Neighborhood →
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => setLayout('radial')}
                      title="Center radial ego-network on this node"
                    >
                      <Maximize2 size={11} /> Ego View
                    </button>
                  </div>

                  {/* L1 Collapsed hyponyms */}
                  <Show when={nd().collapsedMembers && nd().collapsedMembers!.length > 0}>
                    <div class="tf-insp-section">
                      <div class="tf-insp-label">L1 Collapsed Hyponyms ({nd().collapsedMembers!.length})</div>
                      <div class="tf-chip-wrap">
                        <For each={nd().collapsedMembers}>
                          {(m) => <span class="tf-mini-chip">{m}</span>}
                        </For>
                      </div>
                    </div>
                  </Show>

                  {/* 3.71M GLAUx Koine Distributional Profile (Greek) */}
                  <Show when={gEntry()}>
                    {(ge) => (
                      <div class="tf-insp-section">
                        <div class="tf-insp-label">
                          <Sparkles size={11} /> GLAUx 3.71M Distributional Profile
                        </div>
                        <div class="tf-metric-row">
                          <span>Wishart Abstraction:</span>
                          <strong>{ge().w.toFixed(2)} / 10</strong>
                        </div>
                        <div class="tf-abs-track" title="1.0 = most abstract/general · 10.0 = most specific/concrete">
                          <div class="tf-abs-fill" style={{ width: `${Math.min(100, Math.max(8, ge().w * 10))}%` }} />
                        </div>
                        <div class="tf-metric-sub">
                          H_slot: {ge().h.toFixed(2)} bits · {ge().f.toLocaleString()}× in Hellenistic Greek
                        </div>
                        <Show when={procType()}>
                          {(pt) => (
                            <div class="tf-proc-badge">
                              Empirical Process: <strong>{pt().head}</strong> ({pt().sfl})
                            </div>
                          )}
                        </Show>
                        <Show when={ge().ch && ge().ch!.length > 0}>
                          <div class="tf-dag-chain">
                            <span class="pane-meta">DAG Chain: </span>
                            <span class="text-grc">
                              {ge().l} → {ge().ch!.join(' → ')}
                            </span>
                          </div>
                        </Show>
                        <Show when={ge().nb && ge().nb!.length > 0}>
                          <div class="tf-subhead">GLAUx Paradigmatic Substitutes</div>
                          <div class="tf-chip-wrap">
                            <For each={ge().nb!.slice(0, 6)}>
                              {([lem, cos]) => (
                                <button
                                  type="button"
                                  class="tf-mini-chip clickable"
                                  onClick={() => {
                                    props.onRunCommand(`.${lem}`, rawGraph()?.version_code);
                                    props.onClose?.();
                                  }}
                                >
                                  <span class="text-grc">{lem}</span>
                                  <span class="pane-meta">{cos.toFixed(2)}</span>
                                </button>
                              )}
                            </For>
                          </div>
                        </Show>
                      </div>
                    )}
                  </Show>

                  {/* Live Biblical Corpus Distributional Neighbors (OT Hebrew + NT Greek) */}
                  <Show when={nodeDist() || nodeDistLoading()}>
                    <div class="tf-insp-section">
                      <div class="tf-insp-label">
                        Corpus Distributional Substitutes ({rawGraph()?.version_code})
                      </div>
                      <Show
                        when={!nodeDistLoading() && nodeDist()}
                        fallback={<div class="pane-meta">Computing Shifted-PPMI cosine…</div>}
                      >
                        {(dn) => (
                          <>
                            <div class="tf-metric-sub">
                              Corpus Abstraction: <strong>{dn().abstraction_index.toFixed(1)}</strong> · H_ctx:{' '}
                              {dn().context_entropy.toFixed(1)} bits
                            </div>
                            <div class="tf-chip-wrap" style={{ 'margin-top': '5px' }}>
                              <For each={dn().neighbors.slice(0, 6)}>
                                {(nb) => (
                                  <button
                                    type="button"
                                    class="tf-mini-chip clickable"
                                    title={
                                      nb.shared_contexts.length > 0
                                        ? `Shared slots: ${nb.shared_contexts.join(', ')}`
                                        : `Cosine ${nb.cosine.toFixed(2)}`
                                    }
                                    onClick={() => {
                                      props.onRunCommand(`.${nb.norm_lemma}`, dn().version_code);
                                      props.onClose?.();
                                    }}
                                  >
                                    <span class={isHebGraph() ? 'text-heb' : 'text-grc'}>{nb.lemma}</span>
                                    <Show when={nb.gloss}>
                                      <span class="tf-chip-gloss">{nb.gloss}</span>
                                    </Show>
                                    <span class="pane-meta">{nb.cosine.toFixed(2)}</span>
                                  </button>
                                )}
                              </For>
                            </div>
                          </>
                        )}
                      </Show>
                    </div>
                  </Show>

                  {/* Verse Provenance */}
                  <div class="tf-insp-section">
                    <div class="tf-insp-label">Verse Provenance ({nd().verses.length})</div>
                    <div class="tf-verse-chips">
                      <For each={nd().verses}>
                        {(v) => (
                          <button
                            type="button"
                            class="tf-verse-chip"
                            onClick={() => {
                              props.onJumpVerse(v.verse_id);
                              props.onClose?.();
                            }}
                          >
                            {v.reference}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </div>
              );
            }}
          </Show>

          <Show when={(subgraphNodeIds().size === 0 || sidebarTab() === 'inspector') && !selectedNode() && selectedEdge()}>
            {(ed) => {
              const src = () => nodeById().get(ed().source);
              const tgt = () => nodeById().get(ed().target);
              return (
                <div class="tf-insp-body">
                  <div class="tf-insp-label">Thematic Relation Edge</div>
                  <div class="tf-edge-card">
                    <div class={isHebGraph() ? 'text-heb' : 'text-grc'} style={{ 'font-weight': 600 }}>
                      {src()?.lemma} {src()?.gloss ? `(${src()?.gloss})` : ''}
                    </div>
                    <div class={`tf-edge-card-rel ${ed().negated ? 'is-neg' : ''}`}>
                      ↓ {ed().negated ? '¬ NOT ' : ''}
                      {ed().relation} ({ed().weight}×)
                    </div>
                    <div class={isHebGraph() ? 'text-heb' : 'text-grc'} style={{ 'font-weight': 600 }}>
                      {tgt()?.lemma} {tgt()?.gloss ? `(${tgt()?.gloss})` : ''}
                    </div>
                  </div>
                  <div class="tf-insp-actions" style={{ 'margin-top': '8px' }}>
                    <button
                      type="button"
                      class="btn btn-xs btn-primary"
                      onClick={() => selectEdgeAsSubgraph(ed())}
                    >
                      <Search size={11} /> Find Subgraph Cross-Refs →
                    </button>
                    <button
                      type="button"
                      class="btn btn-xs"
                      onClick={() => openEdgeInItf(ed())}
                    >
                      <Layers size={11} /> Open in ITF Mean + Multiple →
                    </button>
                  </div>
                  <div class="tf-insp-section">
                    <div class="tf-insp-label">Attested Verses ({ed().verses.length})</div>
                    <div class="tf-verse-chips">
                      <For each={ed().verses}>
                        {(v) => (
                          <button
                            type="button"
                            class="tf-verse-chip"
                            onClick={() => {
                              props.onJumpVerse(v.verse_id);
                              props.onClose?.();
                            }}
                          >
                            {v.reference}
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </div>
              );
            }}
          </Show>

          <Show when={(subgraphNodeIds().size === 0 || sidebarTab() === 'inspector') && !selectedNode() && !selectedEdge()}>
            <div class="tf-insp-body">
              <div class="tf-insp-label">Top Recurring Thematic Formations</div>
              <p class="pane-meta" style={{ margin: '0 0 8px' }}>
                Click any node or arrow to inspect its field, or <strong>Shift+Click</strong> nodes (or toggle Select Subgraph) to find exact, vector-similar, and negated cross-references.
              </p>
              <div class="tf-pattern-list">
                <For each={rawGraph()?.top_formations ?? []}>
                  {(pat, idx) => {
                    const matchedEdge = () => rawGraph()?.edges[idx()];
                    return (
                      <div class={`tf-pattern-row ${pat.negated ? 'is-neg' : ''}`}>
                        <button
                          type="button"
                          class="tf-pattern-jump-btn"
                          onClick={() => {
                            props.onJumpVerse(pat.sample_verse_id);
                            props.onClose?.();
                          }}
                        >
                          <div class="tf-pattern-gloss">{pat.gloss_summary}</div>
                          <div class={`tf-pattern-orig ${isHebGraph() ? 'text-heb' : 'text-grc'}`}>
                            {pat.label}
                          </div>
                        </button>
                        <div class="tf-pattern-meta">
                          <span>{pat.sample_reference}</span>
                          <div style={{ display: 'flex', 'align-items': 'center', gap: '4px' }}>
                            <Show when={matchedEdge()}>
                              {(me) => (
                                <button
                                  type="button"
                                  class="btn btn-xs"
                                  onClick={() => openEdgeInItf(me())}
                                  title="Open this formation in ITF Mean + Multiple"
                                >
                                  ITF →
                                </button>
                              )}
                            </Show>
                            <Badge variant={pat.negated ? 'accent' : 'soft'}>{pat.weight}×</Badge>
                          </div>
                        </div>
                      </div>
                    );
                  }}
                </For>
              </div>
            </div>
          </Show>
        </aside>
      </div>
      </Show>
    </div>
  );
}
