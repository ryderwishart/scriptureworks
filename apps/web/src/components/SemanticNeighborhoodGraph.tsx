import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import { engineClient } from '../worker/client';
import type {
  GlauxDistPack,
  LemmaMetaInfo,
  PosGroup,
  SemanticNeighborhoodEdge,
  SemanticNeighborhoodGraph as SemanticNeighborhoodData,
  SemanticNeighborhoodNode,
} from '../types';

export interface SemanticNeighborhoodGraphProps {
  versionCode: string;
  seedLemma: string | null;
  glaux: GlauxDistPack | null;
  onJumpLemmaSearch?: (lemma: string) => void;
  onSelectSeed?: (lemma: string) => void;
}

const CANVAS_W = 920;
const CANVAS_H = 580;

const POS_META: Record<
  PosGroup,
  { label: string; color: string; bg: string; border: string }
> = {
  noun: {
    label: 'Noun',
    color: '#38bdf8',
    bg: 'rgba(56, 189, 248, 0.14)',
    border: 'rgba(56, 189, 248, 0.6)',
  },
  verb: {
    label: 'Verb',
    color: '#f59e0b',
    bg: 'rgba(245, 158, 11, 0.15)',
    border: 'rgba(245, 158, 11, 0.62)',
  },
  adj: {
    label: 'Adj',
    color: '#34d399',
    bg: 'rgba(52, 211, 153, 0.14)',
    border: 'rgba(52, 211, 153, 0.58)',
  },
  adv: {
    label: 'Adv',
    color: '#a78bfa',
    bg: 'rgba(167, 139, 250, 0.15)',
    border: 'rgba(167, 139, 250, 0.58)',
  },
  function: {
    label: 'Function',
    color: '#f472b6',
    bg: 'rgba(244, 114, 182, 0.14)',
    border: 'rgba(244, 114, 182, 0.58)',
  },
};

function normalizeTermForLookup(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .replace(/[\u0591-\u05c7]/g, '')
    .trim();
}

function mapGlauxPos(p: string | undefined): PosGroup {
  const c = (p ?? '').trim().toLowerCase();
  if (c === 'v' || c === 'verb') return 'verb';
  if (c === 'a' || c === 'adj' || c === 'adjective') return 'adj';
  if (c === 'd' || c === 'adv' || c === 'adverb') return 'adv';
  if (c === 'c' || c === 'r' || c === 'p' || c === 'g' || c === 'function') {
    return 'function';
  }
  return 'noun';
}

function normalizePosGroup(posGroup: string | undefined, posRaw: string | undefined): PosGroup {
  const g = (posGroup ?? '').toLowerCase();
  if (g === 'noun' || g === 'verb' || g === 'adj' || g === 'adv' || g === 'function') {
    return g;
  }
  const p = (posRaw ?? '').toLowerCase();
  if (p.includes('verb')) return 'verb';
  if (p.includes('adj')) return 'adj';
  if (p.includes('adv')) return 'adv';
  if (
    p.includes('conj') ||
    p.includes('prep') ||
    p.includes('part') ||
    p.includes('pron') ||
    p.includes('det') ||
    p.includes('art') ||
    p.includes('neg')
  ) {
    return 'function';
  }
  return 'noun';
}

interface LayoutNode extends SemanticNeighborhoodNode {
  x: number;
  y: number;
  w: number;
  h: number;
  resolvedPos: PosGroup;
  isSeed: boolean;
}

function layoutHierarchy(
  nodes: SemanticNeighborhoodNode[],
  edges: SemanticNeighborhoodEdge[],
  seedNorm: string,
  showGloss: boolean
): LayoutNode[] {
  if (nodes.length === 0) return [];

  const maxW = 192;
  const minW = 94;
  const minY = 54;
  const maxY = CANVAS_H - 54;

  // Map abstraction [1..10] -> [minY..maxY] (1.0 most abstract at top -> 10.0 most concrete at bottom)
  const positioned: LayoutNode[] = nodes.map((nd) => {
    const abs = Math.max(1, Math.min(10, nd.abstraction_index || 5));
    const yNorm = (abs - 1) / 9;
    const baseY = minY + yNorm * (maxY - minY);
    const titleLen = nd.lemma.length;
    const glossLen = showGloss && nd.gloss ? Math.min(20, nd.gloss.length) : 0;
    const w = Math.min(maxW, Math.max(minW, Math.max(titleLen * 8.5, glossLen * 6.5) + 32));
    const h = showGloss && nd.gloss ? 44 : 30;
    return {
      ...nd,
      resolvedPos: normalizePosGroup(nd.pos_group, nd.pos),
      x: CANVAS_W / 2,
      y: baseY,
      w,
      h,
      isSeed: nd.norm_lemma === seedNorm || nd.id === seedNorm,
    };
  });

  const idxById = new Map<string, number>();
  positioned.forEach((n, i) => idxById.set(n.id, i));

  // Initial deterministic x spread grouped above / around / below seed
  const seedNode = positioned.find((n) => n.isSeed) ?? positioned[0];
  const seedAbs = seedNode.abstraction_index;
  const upper: LayoutNode[] = [];
  const middle: LayoutNode[] = [];
  const lower: LayoutNode[] = [];

  for (const n of positioned) {
    if (n.id === seedNode.id) continue;
    if (n.abstraction_index < seedAbs - 0.35) upper.push(n);
    else if (n.abstraction_index > seedAbs + 0.35) lower.push(n);
    else middle.push(n);
  }

  const spreadBand = (band: LayoutNode[], centerOffset = 0) => {
    band.sort((a, b) => b.similarity_to_seed - a.similarity_to_seed);
    const leftSide = band.filter((_, i) => i % 2 === 0);
    const rightSide = band.filter((_, i) => i % 2 === 1);
    const ordered = [...leftSide.reverse(), ...rightSide];
    const span = Math.min(CANVAS_W - 190, Math.max(220, ordered.length * 138));
    ordered.forEach((n, i) => {
      const frac = ordered.length === 1 ? 0.5 : i / (ordered.length - 1);
      n.x = CANVAS_W / 2 + centerOffset + (frac - 0.5) * span;
    });
  };

  seedNode.x = CANVAS_W / 2;
  spreadBand(upper, 0);
  spreadBand(lower, 0);
  // Peers spread around both left and right flanks so they don't cover seed
  middle.sort((a, b) => b.similarity_to_seed - a.similarity_to_seed);
  middle.forEach((n, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const rank = Math.floor(i / 2) + 1;
    n.x = CANVAS_W / 2 + side * Math.min(350, 148 + rank * 88);
  });

  // Relax horizontally (with slight vertical jitter allowed) to prevent overlapping labels
  const dispX = new Float64Array(positioned.length);
  const dispY = new Float64Array(positioned.length);

  for (let iter = 0; iter < 85; iter++) {
    dispX.fill(0);
    dispY.fill(0);

    // Pairwise box repulsion
    for (let i = 0; i < positioned.length; i++) {
      for (let j = i + 1; j < positioned.length; j++) {
        const a = positioned[i];
        const b = positioned[j];
        const padX = (a.w + b.w) * 0.5 + 18;
        const padY = (a.h + b.h) * 0.5 + 14;
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);
        if (absDx < padX && absDy < padY) {
          const overlapX = padX - absDx;
          const overlapY = padY - absDy;
          const dirX = dx === 0 ? (i % 2 === 0 ? -1 : 1) : Math.sign(dx);
          const dirY = dy === 0 ? (i % 2 === 0 ? -1 : 1) : Math.sign(dy);
          // Primarily resolve horizontally so abstraction y-rank stays faithful
          dispX[i] += dirX * overlapX * 0.42;
          dispX[j] -= dirX * overlapX * 0.42;
          if (overlapX > padX * 0.45) {
            dispY[i] += dirY * overlapY * 0.14;
            dispY[j] -= dirY * overlapY * 0.14;
          }
        }
      }
    }

    // Gentle edge attraction horizontally toward connected terms
    for (const e of edges) {
      const si = idxById.get(e.source);
      const ti = idxById.get(e.target);
      if (si === undefined || ti === undefined) continue;
      const dx = positioned[ti].x - positioned[si].x;
      const pull = dx * 0.045 * (0.35 + e.similarity);
      dispX[si] += pull;
      dispX[ti] -= pull;
    }

    for (let i = 0; i < positioned.length; i++) {
      const n = positioned[i];
      if (n.isSeed) {
        // Keep seed close to horizontal center
        n.x = n.x * 0.85 + (CANVAS_W / 2) * 0.15;
        continue;
      }
      // Pull softly back toward target abstraction Y
      const targetY =
        minY + ((Math.max(1, Math.min(10, n.abstraction_index || 5)) - 1) / 9) * (maxY - minY);
      const yAnchorForce = (targetY - n.y) * 0.28;
      n.x = Math.max(96 + n.w * 0.5, Math.min(CANVAS_W - 36 - n.w * 0.5, n.x + Math.max(-28, Math.min(28, dispX[i]))));
      n.y = Math.max(minY, Math.min(maxY, n.y + Math.max(-10, Math.min(10, dispY[i] + yAnchorForce))));
    }
  }

  return positioned;
}

export function SemanticNeighborhoodGraph(props: SemanticNeighborhoodGraphProps) {
  const [searchInput, setSearchInput] = createSignal(props.seedLemma ?? '');
  const [activeSeed, setActiveSeed] = createSignal(props.seedLemma ?? '');
  const [rawData, setRawData] = createSignal<SemanticNeighborhoodData | null>(null);
  const [glauxMetaMap, setGlauxMetaMap] = createSignal<Record<string, LemmaMetaInfo>>({});
  const [loading, setLoading] = createSignal(false);

  const [enabledPos, setEnabledPos] = createSignal<Record<PosGroup, boolean>>({
    noun: true,
    verb: true,
    adj: true,
    adv: true,
    function: true,
  });
  const [minSimilarity, setMinSimilarity] = createSignal(0.18);
  const [showGloss, setShowGloss] = createSignal(true);
  const [clickedNodeId, setClickedNodeId] = createSignal<string | null>(null);

  const [zoom, setZoom] = createSignal(1);
  const [pan, setPan] = createSignal({ x: 0, y: 0 });
  const [dragging, setDragging] = createSignal(false);
  let dragOrigin = { x: 0, y: 0, px: 0, py: 0 };

  const isHebrew = createMemo(() => {
    const v = props.versionCode.toLowerCase();
    return v === 'wlc' || v.includes('heb') || rawData()?.language === 'heb';
  });

  const quickSeeds = createMemo(() =>
    isHebrew()
      ? [
          { lemma: 'אהב', label: 'אהב (love)' },
          { lemma: 'דבר', label: 'דבר (word/speak)' },
          { lemma: 'חסד', label: 'חסד (steadfast love)' },
          { lemma: 'רוח', label: 'רוח (spirit)' },
          { lemma: 'אור', label: 'אור (light)' },
        ]
      : [
          { lemma: 'ἀγαπάω', label: 'ἀγαπάω (love)' },
          { lemma: 'λόγος', label: 'λόγος (word)' },
          { lemma: 'πίστις', label: 'πίστις (faith)' },
          { lemma: 'χάρις', label: 'χάρις (grace)' },
          { lemma: 'φῶς', label: 'φῶς (light)' },
        ]
  );

  // Sync incoming seedLemma prop
  createEffect(() => {
    const incoming = props.seedLemma;
    if (incoming && incoming.trim()) {
      setSearchInput(incoming);
      setActiveSeed(incoming);
    } else if (!activeSeed()) {
      const fallback = isHebrew() ? 'אהב' : 'ἀγαπάω';
      setSearchInput(fallback);
      setActiveSeed(fallback);
    }
  });

  // Query Rust semantic neighborhood whenever version or seed changes
  createEffect(() => {
    const ver = props.versionCode;
    const rawSeed = activeSeed().trim();
    if (!rawSeed) return;
    const norm = normalizeTermForLookup(rawSeed);
    setLoading(true);
    setClickedNodeId(null);

    void engineClient
      .getSemanticNeighborhood(ver, norm, 26)
      .then(async (res) => {
        setRawData(res);
        setLoading(false);

        // If Greek & GLAUx is loaded, batch-fetch biblical glosses for any GLAUx neighbors not in res
        const glaux = props.glaux;
        if (glaux && res && res.language !== 'heb') {
          const entry = glaux.entries[res.seed_norm] ?? glaux.entries[norm];
          if (entry) {
            const existing = new Set(res.nodes.map((n) => n.norm_lemma));
            const extraNorms = new Set<string>();
            for (const [l] of (entry.up ?? []).slice(0, 8)) {
              const nl = normalizeTermForLookup(l);
              if (!existing.has(nl)) extraNorms.add(nl);
            }
            for (const [l] of (entry.dn ?? []).slice(0, 8)) {
              const nl = normalizeTermForLookup(l);
              if (!existing.has(nl)) extraNorms.add(nl);
            }
            for (const [l] of (entry.nb ?? []).slice(0, 10)) {
              const nl = normalizeTermForLookup(l);
              if (!existing.has(nl)) extraNorms.add(nl);
            }
            if (extraNorms.size > 0) {
              const meta = await engineClient.lookupLemmaMetaBatch(ver, [...extraNorms]);
              setGlauxMetaMap(meta);
            } else {
              setGlauxMetaMap({});
            }
          }
        }
      })
      .catch(() => {
        setLoading(false);
      });
  });

  // Fuse Rust corpus neighborhood with GLAUx 3.71M Koine hierarchy & neighbors
  const fusedGraph = createMemo(() => {
    const base = rawData();
    if (!base) {
      return {
        seedNorm: normalizeTermForLookup(activeSeed()),
        nodes: [] as SemanticNeighborhoodNode[],
        edges: [] as SemanticNeighborhoodEdge[],
      };
    }

    const glaux = props.glaux;
    const metaMap = glauxMetaMap();
    const useGlaux = glaux && base.language !== 'heb';

    const nodeMap = new Map<string, SemanticNeighborhoodNode>();
    for (const nd of base.nodes) {
      let updated = { ...nd };
      if (useGlaux) {
        const ge = glaux.entries[nd.norm_lemma] ?? glaux.entries[normalizeTermForLookup(nd.lemma)];
        if (ge) {
          updated = {
            ...updated,
            abstraction_index: ge.w,
            pos_group: updated.pos_group || mapGlauxPos(ge.p),
          };
        }
      }
      nodeMap.set(updated.norm_lemma, updated);
    }

    const edgeMap = new Map<string, SemanticNeighborhoodEdge>();
    const addEdge = (e: SemanticNeighborhoodEdge) => {
      if (e.source === e.target) return;
      const key = e.directed
        ? `${e.source}->${e.target}|${e.relation}`
        : `${[e.source, e.target].sort().join('--')}|${e.relation}`;
      const prev = edgeMap.get(key);
      if (!prev || e.similarity > prev.similarity) {
        edgeMap.set(key, e);
      }
    };

    for (const e of base.edges) addEdge(e);

    if (useGlaux) {
      const seedEntry = glaux.entries[base.seed_norm];
      const ensureGlauxNode = (lemma: string, sim: number): string => {
        const nl = normalizeTermForLookup(lemma);
        if (nodeMap.has(nl)) {
          const cur = nodeMap.get(nl)!;
          if (sim > cur.similarity_to_seed) {
            nodeMap.set(nl, { ...cur, similarity_to_seed: sim });
          }
          return cur.id;
        }
        const ge = glaux.entries[nl] ?? glaux.entries[lemma];
        const meta = metaMap[nl];
        const newNode: SemanticNeighborhoodNode = {
          id: nl,
          lemma: meta?.lemma || ge?.l || lemma,
          norm_lemma: nl,
          gloss: meta?.gloss || '',
          pos: meta?.pos || ge?.p || 'noun',
          pos_group: meta?.pos_group || mapGlauxPos(ge?.p),
          freq: meta?.freq ?? ge?.f ?? 0,
          abstraction_index: ge?.w ?? 5.5,
          similarity_to_seed: sim,
          hop: 1,
        };
        nodeMap.set(nl, newNode);
        return newNode.id;
      };

      if (seedEntry) {
        for (const [l, score] of (seedEntry.up ?? []).slice(0, 7)) {
          const targetId = ensureGlauxNode(l, Math.min(0.95, Math.max(0.25, score)));
          addEdge({
            source: targetId,
            target: base.seed_norm,
            similarity: Math.min(0.98, Math.max(0.22, score)),
            directed: true,
            relation: 'hypernym',
            shared_contexts: ['GLAUx hypernym'],
          });
        }
        for (const [l, score] of (seedEntry.dn ?? []).slice(0, 7)) {
          const targetId = ensureGlauxNode(l, Math.min(0.95, Math.max(0.25, score)));
          addEdge({
            source: base.seed_norm,
            target: targetId,
            similarity: Math.min(0.98, Math.max(0.22, score)),
            directed: true,
            relation: 'hypernym',
            shared_contexts: ['GLAUx hyponym'],
          });
        }
        for (const [l, cos] of (seedEntry.nb ?? []).slice(0, 8)) {
          const targetId = ensureGlauxNode(l, cos);
          const a = nodeMap.get(base.seed_norm);
          const b = nodeMap.get(targetId);
          const dir = a && b && Math.abs(a.abstraction_index - b.abstraction_index) > 0.4;
          addEdge({
            source: dir && a && b && a.abstraction_index < b.abstraction_index ? a.id : targetId,
            target: dir && a && b && a.abstraction_index < b.abstraction_index ? b.id : base.seed_norm,
            similarity: cos,
            directed: !!dir,
            relation: dir ? 'hypernym' : 'peer',
            shared_contexts: ['GLAUx 3.71M'],
          });
        }
      }

      // Cross-link nodes already present using GLAUx neighborhood edges
      const presentNorms = [...nodeMap.keys()];
      for (const nKey of presentNorms) {
        const ge = glaux.entries[nKey];
        if (!ge) continue;
        for (const [l, sc] of ge.up ?? []) {
          const nl = normalizeTermForLookup(l);
          if (nodeMap.has(nl) && nl !== nKey) {
            addEdge({
              source: nl,
              target: nKey,
              similarity: Math.min(0.96, Math.max(0.22, sc)),
              directed: true,
              relation: 'hypernym',
              shared_contexts: ['GLAUx'],
            });
          }
        }
        for (const [l, cos] of ge.nb ?? []) {
          const nl = normalizeTermForLookup(l);
          if (nodeMap.has(nl) && nl !== nKey && cos >= 0.35) {
            const a = nodeMap.get(nKey)!;
            const b = nodeMap.get(nl)!;
            const dir = Math.abs(a.abstraction_index - b.abstraction_index) > 0.45;
            addEdge({
              source: dir && a.abstraction_index <= b.abstraction_index ? a.id : b.id,
              target: dir && a.abstraction_index <= b.abstraction_index ? b.id : a.id,
              similarity: cos,
              directed: dir,
              relation: dir ? 'hypernym' : 'peer',
              shared_contexts: ['GLAUx'],
            });
          }
        }
      }
    }

    // Ensure every edge respects top-down abstraction direction when abstraction differs meaningfully
    const normalizedEdges = [...edgeMap.values()].map((e) => {
      const s = nodeMap.get(e.source);
      const t = nodeMap.get(e.target);
      if (s && t && s.abstraction_index > t.abstraction_index + 0.35) {
        return {
          ...e,
          source: t.id,
          target: s.id,
          directed: true,
          relation: 'hypernym',
        };
      }
      return e;
    });

    return {
      seedNorm: base.seed_norm,
      nodes: [...nodeMap.values()].slice(0, 34),
      edges: normalizedEdges,
    };
  });

  const posCounts = createMemo(() => {
    const counts: Record<PosGroup, number> = {
      noun: 0,
      verb: 0,
      adj: 0,
      adv: 0,
      function: 0,
    };
    for (const nd of fusedGraph().nodes) {
      const pg = normalizePosGroup(nd.pos_group, nd.pos);
      counts[pg] = (counts[pg] ?? 0) + 1;
    }
    return counts;
  });

  const visibleNodesAndEdges = createMemo(() => {
    const fg = fusedGraph();
    const posFilter = enabledPos();
    const minSim = minSimilarity();
    const focused = clickedNodeId();

    // Always keep seed & clicked node visible; filter other nodes by POS & similarity
    const visibleNodes = fg.nodes.filter((nd) => {
      if (nd.norm_lemma === fg.seedNorm || nd.id === focused) return true;
      const pg = normalizePosGroup(nd.pos_group, nd.pos);
      if (!posFilter[pg]) return false;
      return nd.similarity_to_seed >= minSim || nd.hop === 1;
    });
    const visibleSet = new Set(visibleNodes.map((n) => n.id));
    const visibleEdges = fg.edges.filter(
      (e) =>
        visibleSet.has(e.source) &&
        visibleSet.has(e.target) &&
        (e.similarity >= minSim || e.source === focused || e.target === focused)
    );
    return {
      seedNorm: fg.seedNorm,
      nodes: layoutHierarchy(visibleNodes, visibleEdges, fg.seedNorm, showGloss()),
      edges: visibleEdges,
    };
  });

  const nodeById = createMemo(() => {
    const m = new Map<string, LayoutNode>();
    for (const n of visibleNodesAndEdges().nodes) m.set(n.id, n);
    return m;
  });

  // Compute hop distances & direct/2-hop connection map from clickedNodeId
  const clickFocusAnalysis = createMemo(() => {
    const focusId = clickedNodeId();
    const { edges } = visibleNodesAndEdges();
    if (!focusId) return null;

    const directEdges = new Map<string, number>(); // neighborId -> best similarity
    const adj = new Map<string, Array<{ to: string; sim: number }>>();
    for (const e of edges) {
      if (!adj.has(e.source)) adj.set(e.source, []);
      if (!adj.has(e.target)) adj.set(e.target, []);
      adj.get(e.source)!.push({ to: e.target, sim: e.similarity });
      adj.get(e.target)!.push({ to: e.source, sim: e.similarity });
      if (e.source === focusId) {
        directEdges.set(e.target, Math.max(directEdges.get(e.target) ?? 0, e.similarity));
      } else if (e.target === focusId) {
        directEdges.set(e.source, Math.max(directEdges.get(e.source) ?? 0, e.similarity));
      }
    }

    const hopDist = new Map<string, number>();
    const bestPathSim = new Map<string, number>();
    hopDist.set(focusId, 0);
    bestPathSim.set(focusId, 1);

    const queue: string[] = [focusId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const curHop = hopDist.get(cur) ?? 0;
      const curSim = bestPathSim.get(cur) ?? 1;
      for (const nxt of adj.get(cur) ?? []) {
        const nextHop = curHop + 1;
        const pathSim = curHop === 0 ? nxt.sim : curSim * nxt.sim;
        if (!hopDist.has(nxt.to) || nextHop < hopDist.get(nxt.to)!) {
          hopDist.set(nxt.to, nextHop);
          bestPathSim.set(nxt.to, pathSim);
          if (nextHop < 3) queue.push(nxt.to);
        } else if (nextHop === hopDist.get(nxt.to)! && pathSim > (bestPathSim.get(nxt.to) ?? 0)) {
          bestPathSim.set(nxt.to, pathSim);
        }
      }
    }

    return { focusId, directEdges, hopDist, bestPathSim };
  });

  const inspectedNode = createMemo(() => {
    const id = clickedNodeId() ?? visibleNodesAndEdges().seedNorm;
    return nodeById().get(id) ?? visibleNodesAndEdges().nodes[0] ?? null;
  });

  // Group all actual edges incident to inspectedNode into Hypernyms, Peers, Hyponyms
  const inspectedConnections = createMemo(() => {
    const nd = inspectedNode();
    if (!nd) return { hypernyms: [], peers: [], hyponyms: [] };
    const map = nodeById();
    const seen = new Set<string>();

    interface ConnItem {
      other: LayoutNode;
      similarity: number;
      distance: number;
      directed: boolean;
      relation: string;
      shared_contexts: string[];
    }

    const hypernyms: ConnItem[] = [];
    const peers: ConnItem[] = [];
    const hyponyms: ConnItem[] = [];

    for (const e of visibleNodesAndEdges().edges) {
      if (e.source !== nd.id && e.target !== nd.id) continue;
      const otherId = e.source === nd.id ? e.target : e.source;
      if (seen.has(otherId)) continue;
      const other = map.get(otherId);
      if (!other) continue;
      seen.add(otherId);
      const item: ConnItem = {
        other,
        similarity: e.similarity,
        distance: Math.max(0, 1 - e.similarity),
        directed: e.directed,
        relation: e.relation,
        shared_contexts: e.shared_contexts,
      };
      if (other.abstraction_index < nd.abstraction_index - 0.35 || (e.directed && e.target === nd.id)) {
        hypernyms.push(item);
      } else if (other.abstraction_index > nd.abstraction_index + 0.35 || (e.directed && e.source === nd.id)) {
        hyponyms.push(item);
      } else {
        peers.push(item);
      }
    }

    const bySim = (a: ConnItem, b: ConnItem) => b.similarity - a.similarity;
    hypernyms.sort(bySim);
    peers.sort(bySim);
    hyponyms.sort(bySim);
    return { hypernyms, peers, hyponyms };
  });

  function handleSearchSubmit(e: Event) {
    e.preventDefault();
    const val = searchInput().trim();
    if (!val) return;
    setActiveSeed(val);
    props.onSelectSeed?.(val);
  }

  function recenterOn(lemma: string) {
    setSearchInput(lemma);
    setActiveSeed(lemma);
    props.onSelectSeed?.(lemma);
  }

  function togglePos(pg: PosGroup) {
    setEnabledPos((prev) => ({ ...prev, [pg]: !prev[pg] }));
  }

  return (
    <div class="sn-root">
      {/* Control strip */}
      <div class="sn-toolbar">
        <form class="sn-search-form" onSubmit={handleSearchSubmit}>
          <input
            type="text"
            class="sn-search-input"
            value={searchInput()}
            onInput={(e) => setSearchInput(e.currentTarget.value)}
            placeholder={isHebrew() ? 'Hebrew lemma (e.g. אהב, חסד)...' : 'Greek lemma (e.g. ἀγαπάω, λόγος)...'}
          />
          <button type="submit" class="tf-btn">
            Explore
          </button>
        </form>

        <div class="sn-quick-chips">
          <For each={quickSeeds()}>
            {(q) => (
              <button
                type="button"
                class={`tf-seg ${normalizeTermForLookup(activeSeed()) === normalizeTermForLookup(q.lemma) ? 'active' : ''}`}
                onClick={() => recenterOn(q.lemma)}
              >
                {q.label}
              </button>
            )}
          </For>
        </div>
      </div>

      <div class="sn-filters-bar">
        <div class="sn-pos-pills">
          <span class="tf-control-label">POS</span>
          <For each={(['noun', 'verb', 'adj', 'adv', 'function'] as PosGroup[])}>
            {(pg) => {
              const meta = POS_META[pg];
              const count = () => posCounts()[pg] ?? 0;
              return (
                <button
                  type="button"
                  class={`sn-pos-pill ${enabledPos()[pg] ? 'active' : ''}`}
                  style={{
                    '--pos-color': meta.color,
                    '--pos-bg': meta.bg,
                    '--pos-border': meta.border,
                  }}
                  onClick={() => togglePos(pg)}
                >
                  <span class="sn-pos-dot" style={{ background: meta.color }} />
                  {meta.label}
                  <span class="sn-pos-count">{count()}</span>
                </button>
              );
            }}
          </For>
        </div>

        <div class="tf-control-group">
          <span class="tf-control-label">Min Sim</span>
          <input
            type="range"
            min="0.05"
            max="0.75"
            step="0.05"
            value={minSimilarity()}
            onInput={(e) => setMinSimilarity(parseFloat(e.currentTarget.value))}
          />
          <span class="tf-badge">{minSimilarity().toFixed(2)}</span>
        </div>

        <label class="tf-check-pill">
          <input
            type="checkbox"
            checked={showGloss()}
            onChange={(e) => setShowGloss(e.currentTarget.checked)}
          />
          <span>Show Glosses</span>
        </label>

        <Show when={clickedNodeId()}>
          <button
            type="button"
            class="tf-btn"
            onClick={() => setClickedNodeId(null)}
          >
            Clear Click Focus
          </button>
        </Show>
      </div>

      {/* Main Split: Hierarchy Canvas + Inspector */}
      <div class="tf-main">
        <div
          class={`tf-canvas-wrap ${dragging() ? 'dragging' : ''}`}
          onWheel={(e) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.1 : 0.91;
            setZoom((z) => Math.max(0.55, Math.min(2.4, Number((z * factor).toFixed(2)))));
          }}
          onMouseDown={(e) => {
            if ((e.target as HTMLElement).closest('.sn-node')) return;
            setDragging(true);
            dragOrigin = { x: e.clientX, y: e.clientY, px: pan().x, py: pan().y };
          }}
          onMouseMove={(e) => {
            if (!dragging()) return;
            setPan({
              x: dragOrigin.px + (e.clientX - dragOrigin.x),
              y: dragOrigin.py + (e.clientY - dragOrigin.y),
            });
          }}
          onMouseUp={() => setDragging(false)}
          onMouseLeave={() => setDragging(false)}
        >
          <Show when={loading()}>
            <div class="tf-loading-pill">Computing semantic neighborhood…</div>
          </Show>

          <svg
            class="tf-svg"
            viewBox={`0 0 ${CANVAS_W} ${CANVAS_H}`}
            preserveAspectRatio="xMidYMid meet"
            onClick={(e) => {
              if (!(e.target as HTMLElement).closest('.sn-node')) {
                setClickedNodeId(null);
              }
            }}
          >
            <defs>
              <marker
                id="sn-arrow-strong"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="rgba(226, 232, 240, 0.88)" />
              </marker>
              <marker
                id="sn-arrow-gold"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#fbbf24" />
              </marker>
              <marker
                id="sn-arrow-muted"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="rgba(148, 163, 184, 0.42)" />
              </marker>
            </defs>

            <g transform={`translate(${pan().x}, ${pan().y}) scale(${zoom()})`}>
              {/* Abstraction Axis Guides (1.0 most abstract top -> 10.0 most concrete bottom) */}
              <g class="sn-axis-guides">
                <For
                  each={[
                    { val: 1.0, label: '1.0 Abstract (Hypernyms)' },
                    { val: 4.0, label: '4.0 General' },
                    { val: 7.0, label: '7.0 Specific' },
                    { val: 10.0, label: '10.0 Concrete (Hyponyms)' },
                  ]}
                >
                  {(tick) => {
                    const y = 54 + ((tick.val - 1) / 9) * (CANVAS_H - 108);
                    return (
                      <g>
                        <line
                          x1={18}
                          y1={y}
                          x2={CANVAS_W - 18}
                          y2={y}
                          stroke="rgba(148, 163, 184, 0.14)"
                          stroke-dasharray="4 5"
                        />
                        <text
                          x={22}
                          y={y - 5}
                          fill="rgba(148, 163, 184, 0.65)"
                          font-size="10"
                          font-weight="600"
                        >
                          {tick.label}
                        </text>
                      </g>
                    );
                  }}
                </For>
              </g>

              {/* Edges */}
              <g class="sn-edges">
                <For each={visibleNodesAndEdges().edges}>
                  {(e) => {
                    const map = nodeById();
                    const s = map.get(e.source);
                    const t = map.get(e.target);
                    if (!s || !t) return null;

                    const focus = clickFocusAnalysis();
                    const isDirectToClicked =
                      focus != null && (e.source === focus.focusId || e.target === focus.focusId);
                    const sHop = focus ? focus.hopDist.get(e.source) ?? 99 : 99;
                    const tHop = focus ? focus.hopDist.get(e.target) ?? 99 : 99;
                    const isTwoHopEdge = focus != null && !isDirectToClicked && Math.max(sHop, tHop) <= 2;

                    // Default prioritizes highest similarity & fades weaker edges;
                    // Clicking a node reveals ALL its actual connections with heaviness = similarity strength!
                    let strokeWidth = 1 + e.similarity * 2.4;
                    let opacity = e.similarity >= 0.62 ? 0.85 : e.similarity >= 0.42 ? 0.45 : 0.14;
                    let stroke =
                      e.similarity >= 0.62
                        ? 'rgba(226, 232, 240, 0.88)'
                        : e.relation === 'hypernym'
                          ? 'rgba(148, 163, 184, 0.72)'
                          : 'rgba(100, 116, 139, 0.58)';
                    let dashArray: string | undefined = undefined;
                    let marker =
                      e.directed
                        ? e.similarity >= 0.62
                          ? 'url(#sn-arrow-strong)'
                          : 'url(#sn-arrow-muted)'
                        : undefined;

                    if (focus) {
                      if (isDirectToClicked) {
                        strokeWidth = 1.6 + e.similarity * 5.2;
                        opacity = 0.35 + e.similarity * 0.65;
                        stroke = '#fbbf24';
                        marker = e.directed ? 'url(#sn-arrow-gold)' : undefined;
                      } else if (isTwoHopEdge) {
                        strokeWidth = 1.1 + e.similarity * 2.4;
                        opacity = 0.25 + e.similarity * 0.35;
                        stroke = '#7dd3fc';
                        dashArray = '5 4';
                      } else {
                        strokeWidth = 0.8;
                        opacity = 0.06;
                      }
                    }

                    // Offset start/end slightly toward box border so arrows remain crisp
                    const dx = t.x - s.x;
                    const dy = t.y - s.y;
                    const dist = Math.max(1, Math.hypot(dx, dy));
                    const sx = s.x + (dx / dist) * (s.w * 0.28);
                    const sy = s.y + (dy / dist) * (s.h * 0.46);
                    const tx = t.x - (dx / dist) * (t.w * 0.28);
                    const ty = t.y - (dy / dist) * (t.h * 0.52);
                    const mx = (sx + tx) / 2;
                    const my = (sy + ty) / 2;
                    const curveOffset = e.directed ? 0 : (e.source < e.target ? 14 : -14);
                    const nx = -(ty - sy) / dist;
                    const ny = (tx - sx) / dist;
                    const cx = mx + nx * curveOffset;
                    const cy = my + ny * curveOffset;
                    const lx = (sx + 2 * cx + tx) / 4;
                    const ly = (sy + 2 * cy + ty) / 4;

                    return (
                      <g style={{ opacity }}>
                        <path
                          d={`M ${sx} ${sy} Q ${cx} ${cy} ${tx} ${ty}`}
                          fill="none"
                          stroke={stroke}
                          stroke-width={strokeWidth}
                          stroke-dasharray={dashArray}
                          stroke-linecap="round"
                          marker-end={marker}
                        />
                        <Show when={isDirectToClicked}>
                          <g transform={`translate(${lx}, ${ly})`}>
                            <rect
                              x={-30}
                              y={-9}
                              width={60}
                              height={17}
                              rx={6}
                              fill="rgba(15, 23, 42, 0.92)"
                              stroke="rgba(251, 191, 36, 0.6)"
                              stroke-width={1}
                            />
                            <text
                              text-anchor="middle"
                              y={3}
                              fill="#fde68a"
                              font-size="9.5"
                              font-weight="600"
                            >
                              {e.similarity.toFixed(2)} · d{(1 - e.similarity).toFixed(2)}
                            </text>
                          </g>
                        </Show>
                      </g>
                    );
                  }}
                </For>
              </g>

              {/* Nodes */}
              <g class="sn-nodes">
                <For each={visibleNodesAndEdges().nodes}>
                  {(nd) => {
                    const meta = POS_META[nd.resolvedPos];
                    const focus = clickFocusAnalysis();
                    const isClicked = focus?.focusId === nd.id;
                    const hop = focus ? focus.hopDist.get(nd.id) : undefined;
                    const directSim = focus ? focus.directEdges.get(nd.id) : undefined;
                    const dimmed = focus != null && !isClicked && (hop === undefined || hop > 2);

                    return (
                      <g
                        class={`sn-node ${nd.isSeed ? 'is-seed' : ''} ${isClicked ? 'is-clicked' : ''}`}
                        transform={`translate(${nd.x}, ${nd.y})`}
                        style={{
                          opacity: dimmed ? 0.2 : 1,
                          cursor: 'pointer',
                        }}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setClickedNodeId((prev) => (prev === nd.id ? null : nd.id));
                        }}
                        onDblClick={(ev) => {
                          ev.stopPropagation();
                          recenterOn(nd.lemma);
                        }}
                      >
                        <rect
                          x={-nd.w / 2}
                          y={-nd.h / 2}
                          width={nd.w}
                          height={nd.h}
                          rx={nd.isSeed ? 12 : 9}
                          fill={isClicked ? 'rgba(30, 41, 59, 0.98)' : 'rgba(15, 23, 42, 0.94)'}
                          stroke={isClicked ? '#fbbf24' : meta.border}
                          stroke-width={isClicked || nd.isSeed ? 2.4 : 1.35}
                        />
                        {/* POS Color Strip */}
                        <rect
                          x={-nd.w / 2}
                          y={-nd.h / 2}
                          width={5}
                          height={nd.h}
                          rx={2}
                          fill={meta.color}
                        />

                        <text
                          x={2}
                          y={showGloss() && nd.gloss ? -3 : 4}
                          text-anchor="middle"
                          fill="#f8fafc"
                          font-size={nd.isSeed ? '13' : '12'}
                          font-weight={nd.isSeed || isClicked ? '700' : '600'}
                        >
                          {nd.lemma}
                        </text>

                        <Show when={showGloss() && nd.gloss}>
                          <text
                            x={2}
                            y={12}
                            text-anchor="middle"
                            fill="rgba(203, 213, 225, 0.82)"
                            font-size="10"
                          >
                            {nd.gloss.length > 20 ? `${nd.gloss.slice(0, 19)}…` : nd.gloss}
                          </text>
                        </Show>

                        {/* Hop / Distance badge when another node is clicked */}
                        <Show when={focus != null && !isClicked && hop !== undefined && hop <= 2}>
                          <g transform={`translate(${nd.w / 2 - 4}, ${-nd.h / 2})`}>
                            <rect
                              x={-22}
                              y={-9}
                              width={44}
                              height={15}
                              rx={7}
                              fill={hop === 1 ? '#b45309' : '#0369a1'}
                            />
                            <text
                              text-anchor="middle"
                              y={2}
                              fill="#fff"
                              font-size="8.5"
                              font-weight="700"
                            >
                              {hop === 1 && directSim !== undefined
                                ? `1h·${directSim.toFixed(2)}`
                                : `${hop}-hop`}
                            </text>
                          </g>
                        </Show>
                      </g>
                    );
                  }}
                </For>
              </g>
            </g>
          </svg>

          <div class="tf-canvas-controls">
            <button type="button" onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.18).toFixed(2)))}>
              +
            </button>
            <button type="button" onClick={() => setZoom((z) => Math.max(0.55, +(z - 0.18).toFixed(2)))}>
              −
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
            >
              Reset
            </button>
          </div>
        </div>

        {/* Right Inspector */}
        <aside class="tf-inspector">
          <Show
            when={inspectedNode()}
            fallback={
              <div class="tf-inspector-empty">
                <p>Click any term to highlight all of its semantic connections with distance and similarity strength.</p>
              </div>
            }
          >
            {(nd) => {
              const meta = () => POS_META[nd().resolvedPos];
              return (
                <div class="tf-inspector-body">
                  <div class="tf-inspector-head">
                    <span
                      class="tf-kind-tag"
                      style={{
                        background: meta().bg,
                        color: meta().color,
                        border: `1px solid ${meta().border}`,
                      }}
                    >
                      {meta().label}
                    </span>
                    <span class="tf-badge">Abs {nd().abstraction_index.toFixed(1)}</span>
                    <Show when={nd().freq > 0}>
                      <span class="tf-badge">{nd().freq}×</span>
                    </Show>
                  </div>

                  <h4 class="tf-insp-lemma">{nd().lemma}</h4>
                  <Show when={nd().gloss}>
                    <p class="tf-insp-gloss">“{nd().gloss}”</p>
                  </Show>

                  <div class="tf-insp-actions">
                    <Show when={!nd().isSeed}>
                      <button
                        type="button"
                        class="tf-btn tf-btn-primary"
                        onClick={() => recenterOn(nd().lemma)}
                      >
                        Re-center Neighborhood
                      </button>
                    </Show>
                    <Show when={props.onJumpLemmaSearch}>
                      <button
                        type="button"
                        class="tf-btn"
                        onClick={() => props.onJumpLemmaSearch?.(nd().lemma)}
                      >
                        Search in Bible
                      </button>
                    </Show>
                  </div>

                  <Show when={inspectedConnections().hypernyms.length > 0}>
                    <div class="tf-insp-section">
                      <h5>Hypernyms (More Abstract ↑)</h5>
                      <div class="tf-dist-list">
                        <For each={inspectedConnections().hypernyms}>
                          {(c) => (
                            <button
                              type="button"
                              class="tf-dist-row sn-conn-row"
                              onClick={() => setClickedNodeId(c.other.id)}
                            >
                              <span
                                class="sn-pos-dot"
                                style={{ background: POS_META[c.other.resolvedPos].color }}
                              />
                              <span class="tf-dist-lemma">{c.other.lemma}</span>
                              <span class="tf-dist-gloss">{c.other.gloss || c.other.pos}</span>
                              <span class="tf-dist-sim">
                                {c.similarity.toFixed(2)} (d {c.distance.toFixed(2)})
                              </span>
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>

                  <Show when={inspectedConnections().peers.length > 0}>
                    <div class="tf-insp-section">
                      <h5>Semantic Peers (Same Level ↔)</h5>
                      <div class="tf-dist-list">
                        <For each={inspectedConnections().peers}>
                          {(c) => (
                            <button
                              type="button"
                              class="tf-dist-row sn-conn-row"
                              onClick={() => setClickedNodeId(c.other.id)}
                            >
                              <span
                                class="sn-pos-dot"
                                style={{ background: POS_META[c.other.resolvedPos].color }}
                              />
                              <span class="tf-dist-lemma">{c.other.lemma}</span>
                              <span class="tf-dist-gloss">{c.other.gloss || c.other.pos}</span>
                              <span class="tf-dist-sim">
                                {c.similarity.toFixed(2)} (d {c.distance.toFixed(2)})
                              </span>
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>

                  <Show when={inspectedConnections().hyponyms.length > 0}>
                    <div class="tf-insp-section">
                      <h5>Hyponyms (More Concrete ↓)</h5>
                      <div class="tf-dist-list">
                        <For each={inspectedConnections().hyponyms}>
                          {(c) => (
                            <button
                              type="button"
                              class="tf-dist-row sn-conn-row"
                              onClick={() => setClickedNodeId(c.other.id)}
                            >
                              <span
                                class="sn-pos-dot"
                                style={{ background: POS_META[c.other.resolvedPos].color }}
                              />
                              <span class="tf-dist-lemma">{c.other.lemma}</span>
                              <span class="tf-dist-gloss">{c.other.gloss || c.other.pos}</span>
                              <span class="tf-dist-sim">
                                {c.similarity.toFixed(2)} (d {c.distance.toFixed(2)})
                              </span>
                            </button>
                          )}
                        </For>
                      </div>
                    </div>
                  </Show>

                  <div class="tf-insp-tip">
                    Click any node to reveal all its connections with line heaviness proportional to similarity and distance. Double-click to re-center.
                  </div>
                </div>
              );
            }}
          </Show>
        </aside>
      </div>
    </div>
  );
}
