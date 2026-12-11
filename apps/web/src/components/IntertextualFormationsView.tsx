import { For, Show, createEffect, createMemo, createSignal, onMount } from 'solid-js';
import {
  ArrowUpRight,
  BookOpen,
  Copy,
  Download,
  ExternalLink,
  GitCompare,
  Layers,
  Loader,
  Pin,
  Sparkles,
  X,
} from 'lucide-solid';
import { Badge, EmptyState, SegmentTabs } from './ui';
import { engineClient } from '../worker/client';
import type {
  AncientPassageView,
  GlauxDistPack,
  ItfAnalysis,
  ItfMeanEdge,
  ItfMeanSlot,
  ItfWitness,
  PackIndexEntry,
  PackManifest,
  SubgraphQueryEdge,
  SubgraphQueryNode,
  SubgraphSimilarTerm,
  ThematicFormationGraph,
  ThematicNode,
} from '../types';

export interface IntertextualFormationsViewProps {
  activeVersion: string;
  rawGraph: ThematicFormationGraph | null;
  glaux: GlauxDistPack | null;
  seedNodes: SubgraphQueryNode[];
  seedEdges: SubgraphQueryEdge[];
  anchorVerseIds: number[];
  onSelectSeed: (nodes: SubgraphQueryNode[], edges: SubgraphQueryEdge[]) => void;
  onJumpVerse: (verseId: number, versionCode?: string) => void;
  onClose?: () => void;
}

type CorpusScopeChoice = 'GRC_BOTH' | 'LXX' | 'N1904';
type ItfCanvasMode = 'mean' | 'multiples';
type ItfWitnessFilter = 'all' | 'exact' | 'substituted' | 'flipped';

interface CandidateMotif {
  key: string;
  label: string;
  glossLabel: string;
  nodes: SubgraphQueryNode[];
  edges: SubgraphQueryEdge[];
  anchorVerseIds: number[];
}

interface PositionedMeanSlot {
  slot: ItfMeanSlot;
  x: number;
  y: number;
  w: number;
  h: number;
}

function normalizeGreekJs(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\ufe20-\ufe2f]/g, '')
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .replace(/[^α-ωa-z]/g, '');
}

function enrichNodeWithGlaux(
  nd: SubgraphQueryNode,
  glauxPack: GlauxDistPack | null,
  isHeb: boolean,
  includeSimilar: boolean
): SubgraphQueryNode {
  if (!includeSimilar || isHeb || nd.is_function_word) {
    return { ...nd, similar_terms: [] };
  }
  const seen = new Set<string>();
  const terms: SubgraphSimilarTerm[] = [];
  for (const s of nd.similar_terms ?? []) {
    const nl = normalizeGreekJs(s.norm_lemma);
    if (!nl || nl === nd.norm_lemma || seen.has(nl)) continue;
    seen.add(nl);
    terms.push(s);
  }
  if (glauxPack) {
    const ge = glauxPack.entries[nd.norm_lemma] ?? glauxPack.entries[normalizeGreekJs(nd.lemma)];
    if (ge) {
      for (const [lem, cos] of (ge.nb ?? []).slice(0, 8)) {
        const nl = normalizeGreekJs(lem);
        if (!nl || nl === nd.norm_lemma || seen.has(nl)) continue;
        seen.add(nl);
        terms.push({ norm_lemma: nl, lemma: lem, relation: 'similar', similarity: cos });
      }
      for (const [lem, sc] of (ge.up ?? []).slice(0, 4)) {
        const nl = normalizeGreekJs(lem);
        if (!nl || nl === nd.norm_lemma || seen.has(nl)) continue;
        seen.add(nl);
        terms.push({
          norm_lemma: nl,
          lemma: lem,
          relation: 'hypernym',
          similarity: Math.min(0.95, Math.max(0.3, sc)),
        });
      }
      for (const [lem, sc] of (ge.dn ?? []).slice(0, 4)) {
        const nl = normalizeGreekJs(lem);
        if (!nl || nl === nd.norm_lemma || seen.has(nl)) continue;
        seen.add(nl);
        terms.push({
          norm_lemma: nl,
          lemma: lem,
          relation: 'hyponym',
          similarity: Math.min(0.95, Math.max(0.3, sc)),
        });
      }
    }
  }
  return { ...nd, similar_terms: terms };
}

function toQueryNode(nd: ThematicNode): SubgraphQueryNode {
  return {
    norm_lemma: nd.norm_lemma,
    lemma: nd.lemma,
    gloss: nd.gloss,
    kind: nd.kind,
    is_function_word: nd.kind === 'function',
    similar_terms: [],
  };
}

function deriveCandidateMotifs(graph: ThematicFormationGraph | null): CandidateMotif[] {
  if (!graph || graph.edges.length === 0 || graph.nodes.length === 0) return [];
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const motifs: CandidateMotif[] = [];
  const seenKeys = new Set<string>();

  for (const edge of graph.edges) {
    if (motifs.length >= 4) break;
    const src = nodeMap.get(edge.source);
    const tgt = nodeMap.get(edge.target);
    if (!src || !tgt) continue;

    // Anchor around the process node if one endpoint is a process, pulling up to 3 connected nodes
    const pivot = tgt.kind === 'process' ? tgt : src.kind === 'process' ? src : src;
    const pickedIds = new Set<string>([src.id, tgt.id]);
    for (const e2 of graph.edges) {
      if (pickedIds.size >= 3) break;
      if (e2.source === pivot.id && nodeMap.has(e2.target)) pickedIds.add(e2.target);
      else if (e2.target === pivot.id && nodeMap.has(e2.source)) pickedIds.add(e2.source);
    }

    const sortedIds = Array.from(pickedIds).sort();
    const key = sortedIds.join('|');
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    const motifNodes = Array.from(pickedIds)
      .map((id) => nodeMap.get(id)!)
      .filter(Boolean);
    const motifEdges: SubgraphQueryEdge[] = graph.edges
      .filter((e) => pickedIds.has(e.source) && pickedIds.has(e.target))
      .map((e) => ({
        source_norm: nodeMap.get(e.source)?.norm_lemma ?? e.source,
        target_norm: nodeMap.get(e.target)?.norm_lemma ?? e.target,
        relation: e.relation,
        role_code: e.role_code,
        negated: e.negated,
      }));

    const anchorSet = new Set<number>();
    for (const v of edge.verses.slice(0, 4)) anchorSet.add(v.verse_id);
    for (const mn of motifNodes) {
      for (const v of mn.verses.slice(0, 2)) anchorSet.add(v.verse_id);
    }

    motifs.push({
      key,
      label: motifNodes.map((n) => n.lemma).join(' · '),
      glossLabel: motifNodes.map((n) => n.gloss || n.lemma).join(' · '),
      nodes: motifNodes.map(toQueryNode),
      edges: motifEdges,
      anchorVerseIds: Array.from(anchorSet),
    });
  }

  return motifs;
}

function witnessKey(w: ItfWitness): string {
  return w.is_extra_biblical
    ? `${w.corpus_code}:p${w.passage_id ?? 0}`
    : `${w.corpus_code}:v${w.verse_id}`;
}

const EPOCH_ORDER = ['Pre-Biblical', 'Second Temple & Papyri', 'Post-Biblical'] as const;

const PHASE1_CODES = new Set(['GLAUX-2T', 'PAPYRI-GRC', 'DSS-QUMRAN']);

function inferEpoch(entry: PackIndexEntry): string {
  if (entry.epoch) return entry.epoch;
  const code = entry.manifest.code.toUpperCase();
  if (code === 'ANE-SEMITIC' || code === 'CLASSICAL-GRC') return 'Pre-Biblical';
  if (
    code === 'GLAUX-2T' ||
    code === 'PAPYRI-GRC' ||
    code === 'DSS-QUMRAN' ||
    code === 'EPIGRAPHY-IIP'
  ) {
    return 'Second Temple & Papyri';
  }
  return 'Post-Biblical';
}

function witnessIsCrossLingual(w: ItfWitness): boolean {
  return w.slots.some((s) => s.present && s.match_kind === 'cross_lingual');
}

function witnessIsRtl(w: ItfWitness, fallbackHeb: boolean): boolean {
  if (w.language) {
    return w.language === 'heb' || w.language === 'arc' || w.language === 'syr';
  }
  return fallbackHeb;
}

function truncLabel(s: string, maxLen: number): string {
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

function stabilityBadgeLabel(stability: number): string {
  const pct = Math.round(stability * 100);
  if (pct >= 80) return `Fixed ${pct}%`;
  if (pct >= 50) return `Mod ${pct}%`;
  return `Var ${pct}%`;
}

export function IntertextualFormationsView(props: IntertextualFormationsViewProps) {
  const [corpusChoice, setCorpusChoice] = createSignal<CorpusScopeChoice>('GRC_BOTH');
  const [includeSimilar, setIncludeSimilar] = createSignal(true);
  const [canvasMode, setCanvasMode] = createSignal<ItfCanvasMode>('mean');
  const [witnessFilter, setWitnessFilter] = createSignal<ItfWitnessFilter>('all');
  const [stratumFilter, setStratumFilter] = createSignal<string | null>(null);
  const [variantFilter, setVariantFilter] = createSignal<{ slotIndex: number; normLemma: string; lemma: string } | null>(null);

  const [hoveredWitnessKey, setHoveredWitnessKey] = createSignal<string | null>(null);
  const [pinnedWitnessKey, setPinnedWitnessKey] = createSignal<string | null>(null);

  const [analysis, setAnalysis] = createSignal<ItfAnalysis | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [toastMsg, setToastMsg] = createSignal('');

  const [optionalPacks, setOptionalPacks] = createSignal<PackIndexEntry[]>([]);
  const [loadedAncientCodes, setLoadedAncientCodes] = createSignal<Set<string>>(new Set());
  const [enabledAncientCodes, setEnabledAncientCodes] = createSignal<Set<string>>(new Set());
  const [loadingPackCodes, setLoadingPackCodes] = createSignal<Set<string>>(new Set());
  const [batchLoading, setBatchLoading] = createSignal(false);
  const [drawerPassage, setDrawerPassage] = createSignal<AncientPassageView | null>(null);
  const [drawerLoading, setDrawerLoading] = createSignal(false);

  const isHeb = createMemo(() => props.rawGraph?.language === 'heb');
  const candidateMotifs = createMemo(() => deriveCandidateMotifs(props.rawGraph));

  onMount(() => {
    void Promise.all([engineClient.getOptionalPacks(), engineClient.listAncientPacks()])
      .then(([opt, loaded]) => {
        setOptionalPacks(opt);
        const loadedSet = new Set<string>(loaded.map((m: PackManifest) => m.code.toUpperCase()));
        setLoadedAncientCodes(loadedSet);
        if (loadedSet.size > 0) {
          setEnabledAncientCodes(new Set<string>(loadedSet));
        }
      })
      .catch(() => {});
  });

  async function toggleOrLoadAncientPack(entry: PackIndexEntry) {
    const code = entry.manifest.code.toUpperCase();
    if (loadedAncientCodes().has(code)) {
      setEnabledAncientCodes((prev) => {
        const next = new Set(prev);
        if (next.has(code)) next.delete(code);
        else next.add(code);
        return next;
      });
      return;
    }
    setLoadingPackCodes((prev) => new Set(prev).add(code));
    try {
      const updated = await engineClient.loadOptionalPack(entry.file);
      const nextLoaded = new Set<string>(updated.map((m) => m.code.toUpperCase()));
      setLoadedAncientCodes(nextLoaded);
      setEnabledAncientCodes((prev) => new Set(prev).add(code));
      showToast(`Loaded ${entry.manifest.title}`);
    } catch (err) {
      showToast(`Failed loading ${code}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoadingPackCodes((prev) => {
        const next = new Set(prev);
        next.delete(code);
        return next;
      });
    }
  }

  async function loadPackGroup(filterFn: (e: PackIndexEntry) => boolean, label: string) {
    const targets = optionalPacks().filter(
      (e) => filterFn(e) && !loadedAncientCodes().has(e.manifest.code.toUpperCase())
    );
    if (targets.length === 0) {
      setEnabledAncientCodes((prev) => {
        const next = new Set(prev);
        for (const e of optionalPacks().filter(filterFn)) {
          if (loadedAncientCodes().has(e.manifest.code.toUpperCase())) {
            next.add(e.manifest.code.toUpperCase());
          }
        }
        return next;
      });
      return;
    }
    setBatchLoading(true);
    try {
      for (const entry of targets) {
        await toggleOrLoadAncientPack(entry);
      }
      showToast(`Loaded ${label} corpora`);
    } finally {
      setBatchLoading(false);
    }
  }

  async function openWitnessTarget(w: ItfWitness) {
    if (w.is_extra_biblical && w.passage_id != null) {
      setDrawerLoading(true);
      try {
        const p = await engineClient.getAncientPassage(w.corpus_code, w.passage_id);
        setDrawerPassage(p);
      } finally {
        setDrawerLoading(false);
      }
    } else {
      props.onJumpVerse(w.verse_id, w.corpus_code);
      props.onClose?.();
    }
  }

  const packsByEpoch = createMemo(() => {
    const map = new Map<string, PackIndexEntry[]>();
    for (const ep of EPOCH_ORDER) map.set(ep, []);
    for (const e of optionalPacks()) {
      const ep = inferEpoch(e);
      if (!map.has(ep)) map.set(ep, []);
      map.get(ep)!.push(e);
    }
    return Array.from(map.entries()).filter(([, list]) => list.length > 0);
  });

  // Auto-seed the top formation from the current pericope when entering ITF with no active selection
  createEffect(() => {
    if (props.seedNodes.length === 0) {
      const candidates = candidateMotifs();
      if (candidates.length > 0) {
        props.onSelectSeed(candidates[0].nodes, candidates[0].edges);
      }
    }
  });

  // Reset sub-filters when seed changes
  createEffect(() => {
    const _sig = props.seedNodes.map((n) => n.norm_lemma).join('|');
    if (_sig) {
      setStratumFilter(null);
      setVariantFilter(null);
      setPinnedWitnessKey(null);
      setHoveredWitnessKey(null);
    }
  });

  // Execute multi-corpus ITF analysis whenever seed, corpus scope, or vector toggle changes
  createEffect(() => {
    const nodes = props.seedNodes;
    if (nodes.length === 0) {
      setAnalysis(null);
      return;
    }
    const edges = props.seedEdges;
    const glauxPack = props.glaux;
    const incSim = includeSimilar();
    const heb = isHeb();
    const choice = corpusChoice();
    const ver = props.rawGraph?.version_code ?? props.activeVersion;
    const ancient_corpus_codes = Array.from(enabledAncientCodes());

    const corpus_codes = heb
      ? ['WLC']
      : choice === 'LXX'
        ? ['LXX']
        : choice === 'N1904'
          ? ['N1904']
          : ['LXX', 'N1904'];

    const enrichedNodes = nodes.map((nd) => enrichNodeWithGlaux(nd, glauxPack, heb, incSim));

    setLoading(true);
    void engineClient
      .analyzeItf({
        version_code: ver,
        corpus_codes,
        ancient_corpus_codes,
        nodes: enrichedNodes,
        edges,
        anchor_verse_ids: props.anchorVerseIds,
        include_similar: incSim,
        max_witnesses: 120,
      })
      .then((res) => {
        setAnalysis(res);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  });

  const activeWitness = createMemo<ItfWitness | null>(() => {
    const res = analysis();
    if (!res) return null;
    const key = hoveredWitnessKey() ?? pinnedWitnessKey();
    if (!key) return null;
    return res.witnesses.find((w) => witnessKey(w) === key) ?? null;
  });

  const filteredWitnesses = createMemo<ItfWitness[]>(() => {
    const res = analysis();
    if (!res) return [];
    const wf = witnessFilter();
    const sf = stratumFilter();
    const vf = variantFilter();

    return res.witnesses.filter((w) => {
      if (wf === 'exact' && w.match_tier !== 'exact') return false;
      if (wf === 'substituted' && w.match_tier === 'exact') return false;
      if (wf === 'flipped' && !w.polarity_flipped) return false;
      if (sf && w.stratum !== sf) return false;
      if (vf) {
        const ws = w.slots[vf.slotIndex];
        if (!ws || !ws.present || ws.matched_norm !== vf.normLemma) return false;
      }
      return true;
    });
  });

  // Layout Mean Prototype Slot Cards in 3-column SFL Flow
  const meanLayout = createMemo(() => {
    const res = analysis();
    if (!res || res.mean_slots.length === 0) {
      return { width: 960, height: 420, cards: [] as PositionedMeanSlot[], edges: [] as { edge: ItfMeanEdge; d: string; lx: number; ly: number }[] };
    }

    const slots = res.mean_slots;
    const edges = res.mean_edges;
    const cardW = 228;
    const cardH = 134;

    const outActorCount = new Map<number, number>();
    const inGoalCount = new Map<number, number>();
    for (const e of edges) {
      if (e.role_code === 's') {
        outActorCount.set(e.source_slot, (outActorCount.get(e.source_slot) ?? 0) + 1);
      } else {
        inGoalCount.set(e.target_slot, (inGoalCount.get(e.target_slot) ?? 0) + 1);
      }
    }

    const colLeft: ItfMeanSlot[] = [];
    const colCenter: ItfMeanSlot[] = [];
    const colRight: ItfMeanSlot[] = [];

    for (const sl of slots) {
      if (sl.kind === 'process' || sl.kind === 'function') {
        colCenter.push(sl);
      } else if (sl.kind === 'quality') {
        colRight.push(sl);
      } else {
        const a = outActorCount.get(sl.slot_index) ?? 0;
        const g = inGoalCount.get(sl.slot_index) ?? 0;
        if (a > g || (a === g && colLeft.length <= colRight.length)) {
          colLeft.push(sl);
        } else {
          colRight.push(sl);
        }
      }
    }

    const maxColLen = Math.max(colLeft.length, colCenter.length, colRight.length, 1);
    const width = 960;
    const height = Math.max(360, maxColLen * (cardH + 34) + 56);
    const positioned = new Map<number, PositionedMeanSlot>();

    const placeCol = (list: ItfMeanSlot[], xCenter: number) => {
      if (list.length === 0) return;
      const stepY = cardH + 32;
      const totalH = (list.length - 1) * stepY;
      const startY = height / 2 - totalH / 2;
      list.forEach((sl, idx) => {
        positioned.set(sl.slot_index, {
          slot: sl,
          x: xCenter,
          y: startY + idx * stepY,
          w: cardW,
          h: cardH,
        });
      });
    };

    placeCol(colLeft, 152);
    placeCol(colCenter, width / 2);
    placeCol(colRight, width - 152);

    const cards = slots
      .map((s) => positioned.get(s.slot_index)!)
      .filter(Boolean);

    const pairCounts = new Map<string, number>();
    const pairIdx = new Map<string, number>();
    for (const e of edges) {
      const k =
        e.source_slot < e.target_slot
          ? `${e.source_slot}|${e.target_slot}`
          : `${e.target_slot}|${e.source_slot}`;
      pairCounts.set(k, (pairCounts.get(k) ?? 0) + 1);
    }

    const geomEdges = edges
      .map((e) => {
        const s = positioned.get(e.source_slot);
        const t = positioned.get(e.target_slot);
        if (!s || !t) return null;
        const k =
          e.source_slot < e.target_slot
            ? `${e.source_slot}|${e.target_slot}`
            : `${e.target_slot}|${e.source_slot}`;
        const total = pairCounts.get(k) ?? 1;
        const idx = pairIdx.get(k) ?? 0;
        pairIdx.set(k, idx + 1);

        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const ux = dx / dist;
        const uy = dy / dist;

        const padX = (cardW / 2) * 0.92;
        const padY = (cardH / 2) * 0.92;
        const startPad = Math.min(Math.abs(ux) > 0.01 ? padX / Math.abs(ux) : padY, Math.abs(uy) > 0.01 ? padY / Math.abs(uy) : padX);
        const endPad = startPad + 7;

        const x1 = s.x + ux * startPad;
        const y1 = s.y + uy * startPad;
        const x2 = t.x - ux * endPad;
        const y2 = t.y - uy * endPad;

        const curve = total > 1 ? (idx - (total - 1) / 2) * 44 : 18;
        const mx = (x1 + x2) / 2 - uy * curve;
        const my = (y1 + y2) / 2 + ux * curve;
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

    return { width, height, cards, edges: geomEdges };
  });

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2400);
  }

  async function copyMarkdown() {
    const res = analysis();
    if (!res) return;
    const lines: string[] = [];
    lines.push(`# Intertextual Thematic Formation (ITF): ${res.mean_slots.map((s) => s.centroid_lemma).join(' · ')}`);
    lines.push(
      `- **Corpora:** ${res.corpora_searched.join(', ')} | **Witnesses:** ${res.total_witnesses} (${res.exact_count} exact, ${res.similar_count} similar, ${res.partial_count} partial) | **Mean Stability:** ${Math.round(res.mean_lexical_stability * 100)}% | **Heteroglossia (Polarity Flip):** ${Math.round(res.heteroglossia_index * 100)}%`
    );
    lines.push('');
    lines.push('## Mean Prototype Slots');
    for (const s of res.mean_slots) {
      const topVars = s.variants
        .slice(0, 5)
        .map((v) => `${v.lemma}${v.gloss ? ` (${v.gloss})` : ''} ${Math.round(v.share * 100)}%`)
        .join(', ');
      lines.push(
        `- **Slot ${s.slot_index + 1} (${s.kind})** — Centroid: \`${s.centroid_lemma}\` | Stability: ${Math.round(s.stability * 100)}% | Coverage: ${Math.round(s.coverage * 100)}% | Variants: ${topVars}`
      );
    }
    lines.push('');
    lines.push('## Multiple Realizations Matrix');
    const slotHeaders = res.mean_slots.map((s) => `${s.centroid_lemma} (${s.kind})`).join(' | ');
    lines.push(`| Ref | Corpus | Stratum | Tier | ${slotHeaders} | Polarity | Text |`);
    lines.push(`| --- | --- | --- | --- | ${res.mean_slots.map(() => '---').join(' | ')} | --- | --- |`);
    for (const w of filteredWitnesses().slice(0, 40)) {
      const cells = w.slots.map((sl) =>
        sl.present ? `${sl.matched_lemma}${sl.matched_gloss ? ` (${sl.matched_gloss})` : ''}` : '—'
      );
      const pol = w.polarity_flipped ? '¬ FLIPPED' : w.verse_negated ? '¬ Neg' : 'Affirmed';
      lines.push(
        `| ${w.reference} | ${w.corpus_code} | ${w.stratum} | ${w.match_tier} | ${cells.join(' | ')} | ${pol} | ${w.snippet.replace(/\|/g, '/')} |`
      );
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      showToast('Copied ITF Mean + Multiple Markdown to clipboard');
    } catch {
      showToast('Clipboard permission denied');
    }
  }

  return (
    <div class="itf-root">
      {/* TOP BAR: CANDIDATE MOTIF SEEDS + CORPUS & DISPLAY CONTROLS */}
      <div class="itf-topbar">
        <div class="itf-seed-row">
          <span class="itf-label-muted">
            <GitCompare size={12} /> Active Formation:
          </span>
          <Show
            when={props.seedNodes.length > 0}
            fallback={<span class="pane-meta">Select nodes in Thematic Formations or pick a pericope motif</span>}
          >
            <div class="itf-seed-chips">
              <For each={props.seedNodes}>
                {(nd) => (
                  <span class="tf-mini-chip">
                    <span class={isHeb() ? 'text-heb' : 'text-grc'}>{nd.lemma}</span>
                    <Show when={nd.gloss}>
                      <span class="tf-chip-gloss">{nd.gloss}</span>
                    </Show>
                  </span>
                )}
              </For>
            </div>
          </Show>
          <Show when={candidateMotifs().length > 1}>
            <div class="itf-motif-switcher">
              <span class="pane-meta">Pericope Motifs:</span>
              <For each={candidateMotifs()}>
                {(m) => {
                  const isActive = () =>
                    m.nodes.length === props.seedNodes.length &&
                    m.nodes.every((n, i) => props.seedNodes[i]?.norm_lemma === n.norm_lemma);
                  return (
                    <button
                      type="button"
                      class={`itf-motif-btn ${isActive() ? 'active' : ''}`}
                      onClick={() => props.onSelectSeed(m.nodes, m.edges)}
                      title={m.glossLabel}
                    >
                      <span class={isHeb() ? 'text-heb' : 'text-grc'}>{m.label}</span>
                    </button>
                  );
                }}
              </For>
            </div>
          </Show>
        </div>

        <div class="itf-controls-row">
          <Show
            when={!isHeb()}
            fallback={<Badge variant="soft">WLC · Hebrew Bible Strata</Badge>}
          >
            <SegmentTabs
              ariaLabel="ITF Corpus Scope"
              value={corpusChoice()}
              onChange={(v) => setCorpusChoice(v as CorpusScopeChoice)}
              options={[
                { value: 'GRC_BOTH', label: 'LXX + N1904 (Intertextual)' },
                { value: 'LXX', label: 'LXX (OT Greek)' },
                { value: 'N1904', label: 'N1904 (NT Greek)' },
              ]}
            />
          </Show>

          <label
            class="tf-check-pill"
            title="Expand each slot with empirical GLAUx + corpus distributional substitutes"
          >
            <input
              type="checkbox"
              checked={includeSimilar()}
              onChange={(e) => setIncludeSimilar(e.currentTarget.checked)}
            />
            <span>Vector Substitutes</span>
          </label>

          <SegmentTabs
            ariaLabel="ITF Canvas View"
            value={canvasMode()}
            onChange={(v) => setCanvasMode(v as ItfCanvasMode)}
            options={[
              { value: 'mean', label: 'Mean Prototype' },
              { value: 'multiples', label: 'Small Multiples (Top 8)' },
            ]}
          />

          <button
            type="button"
            class="btn btn-xs"
            disabled={!analysis()}
            onClick={() => void copyMarkdown()}
            title="Copy Mean Prototype + Multiple Realizations Markdown"
          >
            <Copy size={12} /> Copy Markdown
          </button>

          <Show when={toastMsg()}>
            <span class="tf-toast" role="status" aria-live="polite">
              {toastMsg()}
            </span>
          </Show>
        </div>

        {/* ANCIENT ORIGINAL-LANGUAGE CORPORA SHELF (ON-DEMAND PHASE 1–3 PACKS) */}
        <Show when={optionalPacks().length > 0}>
          <div class="itf-ancient-shelf">
            <div class="itf-ancient-shelf-head">
              <span class="itf-label-muted">
                <BookOpen size={12} /> Ancient Original-Language Corpora (On-Demand OPFS Cache)
              </span>
              <div class="itf-ancient-batch-btns">
                <button
                  type="button"
                  class="btn btn-xs"
                  disabled={batchLoading()}
                  onClick={() =>
                    void loadPackGroup(
                      (e) => PHASE1_CODES.has(e.manifest.code.toUpperCase()),
                      'Phase 1 (Second Temple, Papyri & DSS)'
                    )
                  }
                  title="Load Second Temple Greek, Greek Papyri & Dead Sea Scrolls"
                >
                  <Download size={11} /> Load Phase 1
                </button>
                <button
                  type="button"
                  class="btn btn-xs"
                  disabled={batchLoading()}
                  onClick={() => void loadPackGroup(() => true, 'All 10 Ancient')}
                  title="Load all Pre-Biblical, Second Temple, and Post-Biblical original-language corpora"
                >
                  <Download size={11} /> Load All ({optionalPacks().length})
                </button>
              </div>
            </div>

            <div class="itf-ancient-epochs">
              <For each={packsByEpoch()}>
                {([epochName, list]) => (
                  <div class="itf-epoch-row">
                    <span class="itf-epoch-tag">{epochName}</span>
                    <div class="itf-epoch-pills">
                      <For each={list}>
                        {(entry) => {
                          const code = entry.manifest.code.toUpperCase();
                          const isLoaded = () => loadedAncientCodes().has(code);
                          const isEnabled = () => enabledAncientCodes().has(code);
                          const isLoading = () => loadingPackCodes().has(code);
                          const sizeMb = (entry.size / (1024 * 1024)).toFixed(1);
                          return (
                            <button
                              type="button"
                              class={`itf-ancient-pill ${isLoaded() ? (isEnabled() ? 'is-active' : 'is-loaded') : 'is-unloaded'}`}
                              disabled={isLoading()}
                              onClick={() => void toggleOrLoadAncientPack(entry)}
                              title={`${entry.manifest.title} (${entry.manifest.license}) — ${entry.manifest.attribution}`}
                            >
                              <span class="itf-ancient-code">{entry.manifest.code}</span>
                              <span class="itf-ancient-meta">
                                {isLoading() ? (
                                  <Loader size={10} class="spin" />
                                ) : isLoaded() ? (
                                  isEnabled() ? 'ON' : 'OFF'
                                ) : (
                                  `+ ${sizeMb} MB`
                                )}
                              </span>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                )}
              </For>
            </div>
          </div>
        </Show>
      </div>

      <Show
        when={!loading() && analysis() && analysis()!.total_witnesses > 0 ? analysis()! : null}
        fallback={
          <div class="itf-empty">
            <EmptyState
              icon={<Layers size={24} />}
              title={
                loading()
                  ? 'Computing Intertextual Thematic Formation (Mean + Multiple)…'
                  : props.seedNodes.length === 0
                    ? 'No formation seeded yet'
                    : 'No multi-corpus realizations matched this formation'
              }
              description={
                loading()
                  ? 'Sweeping original-language corpora, aggregating slot distributions, and aligning witnesses.'
                  : 'Try enabling Vector Substitutes or selecting a 2–3 node formation from the Thematic Formations tab.'
              }
            />
          </div>
        }
      >
        {(resAccessor) => {
          const res = () => resAccessor();
          const active = () => activeWitness();
          const layout = () => meanLayout();

          return (
            <>
              {/* SUMMARY METRICS + INTERACTIVE CANONICAL / DIACHRONIC STRATUM BAR */}
              <div class="itf-metrics-strip">
                <div class="itf-stat-pills">
                  <div class="itf-stat-pill">
                    <span class="itf-stat-k">Witnesses</span>
                    <strong class="itf-stat-v">{res().total_witnesses}</strong>
                    <span class="itf-stat-sub">
                      {res().exact_count} exact · {res().similar_count + res().partial_count} var
                    </span>
                  </div>
                  <div class="itf-stat-pill">
                    <span class="itf-stat-k">Mean Lexical Stability</span>
                    <strong class="itf-stat-v">{Math.round(res().mean_lexical_stability * 100)}%</strong>
                    <span class="itf-stat-sub">1 − normalized slot entropy</span>
                  </div>
                  <div class="itf-stat-pill is-hetero">
                    <span class="itf-stat-k">Heteroglossia (Polarity Flip)</span>
                    <strong class="itf-stat-v">{Math.round(res().heteroglossia_index * 100)}%</strong>
                    <span class="itf-stat-sub">{res().polarity_flip_count} negated flips</span>
                  </div>
                  <div class="itf-stat-pill">
                    <span class="itf-stat-k">Intertextual Spread</span>
                    <strong class="itf-stat-v">{res().intertextual_spread}</strong>
                    <span class="itf-stat-sub">
                      {res().corpus_breakdown.map((c) => `${c.corpus_code} ${c.count}`).join(' · ')}
                    </span>
                  </div>
                </div>

                <Show when={res().stratum_breakdown.length > 0}>
                  <div class="itf-stratum-wrap">
                    <div class="itf-stratum-head">
                      <span>Diachronic / Canonical Stratum Distribution (click to filter witnesses)</span>
                      <Show when={stratumFilter()}>
                        <button
                          type="button"
                          class="itf-clear-chip"
                          onClick={() => setStratumFilter(null)}
                        >
                          Clear: {stratumFilter()} <X size={10} />
                        </button>
                      </Show>
                    </div>
                    <div class="itf-stratum-bar">
                      <For each={res().stratum_breakdown}>
                        {(st) => {
                          const pct = Math.max(8, (st.count / Math.max(1, res().total_witnesses)) * 100);
                          const isSel = () => stratumFilter() === st.stratum;
                          return (
                            <button
                              type="button"
                              class={`itf-stratum-seg ${st.corpus_code === 'LXX' ? 'is-lxx' : st.corpus_code === 'WLC' ? 'is-wlc' : st.corpus_code === 'N1904' || st.corpus_code === 'SRGNT' ? 'is-nt' : 'is-anc'} ${isSel() ? 'active' : ''}`}
                              style={{ flex: `${pct} 1 0%` }}
                              onClick={() =>
                                setStratumFilter((cur) => (cur === st.stratum ? null : st.stratum))
                              }
                              title={`${st.stratum}: ${st.count} witnesses (${st.flipped_count} negated flips)`}
                            >
                              <span class="itf-stratum-name">{st.stratum}</span>
                              <span class="itf-stratum-cnt">
                                {st.count}
                                {st.flipped_count > 0 ? ` · ¬${st.flipped_count}` : ''}
                              </span>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>

              {/* TOP HALF: MEAN PROTOTYPE GRAPH OR SMALL MULTIPLES */}
              <div class="itf-canvas-panel">
                <div class="itf-canvas-header">
                  <div class="itf-canvas-title">
                    <Sparkles size={13} />
                    <span>
                      {canvasMode() === 'mean'
                        ? 'Mean Prototype Formation (Centroid Slot Distributions & Edge Stability)'
                        : 'Small Multiples — Top 8 Intertextual Realizations'}
                    </span>
                  </div>
                  <Show when={active()}>
                    {(aw) => (
                      <div class="itf-active-witness-banner">
                        <span>
                          Overlaying witness: <strong>{aw().reference}</strong> ({aw().corpus_code} · {aw().stratum})
                        </span>
                        <Show when={aw().polarity_flipped}>
                          <span class="tf-flip-badge">¬ POLARITY FLIPPED</span>
                        </Show>
                        <Show when={pinnedWitnessKey()}>
                          <button
                            type="button"
                            class="itf-clear-chip"
                            onClick={() => setPinnedWitnessKey(null)}
                          >
                            Unpin <X size={10} />
                          </button>
                        </Show>
                      </div>
                    )}
                  </Show>
                </div>

                <Show
                  when={canvasMode() === 'mean'}
                  fallback={
                    <div class="itf-multiples-grid">
                      <For each={filteredWitnesses().slice(0, 8)}>
                        {(w) => {
                          const key = witnessKey(w);
                          const isPinned = () => pinnedWitnessKey() === key;
                          return (
                            <div
                              class={`itf-mini-card ${w.polarity_flipped ? 'is-flipped' : ''} ${isPinned() ? 'is-pinned' : ''}`}
                              onMouseEnter={() => setHoveredWitnessKey(key)}
                              onMouseLeave={() => setHoveredWitnessKey(null)}
                              onClick={() =>
                                setPinnedWitnessKey((cur) => (cur === key ? null : key))
                              }
                            >
                              <div class="itf-mini-card-head">
                                <div class="itf-mini-card-ref-row">
                                  <span class={`itf-corpus-badge is-${w.corpus_code.toLowerCase()}`}>
                                    {w.corpus_code}
                                  </span>
                                  <button
                                    type="button"
                                    class="itf-ref-link"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void openWitnessTarget(w);
                                    }}
                                  >
                                    {w.reference} <ArrowUpRight size={10} />
                                  </button>
                                </div>
                                <div class="itf-mini-card-badges">
                                  <Show when={witnessIsCrossLingual(w)}>
                                    <span class="itf-cross-badge">CROSS-LING</span>
                                  </Show>
                                  <Show when={w.polarity_flipped}>
                                    <span class="tf-flip-badge">¬ FLIP</span>
                                  </Show>
                                  <span class={`tf-tier-badge is-${w.match_tier}`}>
                                    {w.match_tier.toUpperCase()}
                                  </span>
                                </div>
                              </div>

                              <div class="itf-mini-stratum">
                                {w.stratum}
                                {w.date_label ? ` · ${w.date_label}` : ''}
                              </div>

                              <svg
                                class="itf-mini-svg"
                                viewBox={`0 0 ${Math.max(240, w.slots.length * 92)} 76`}
                                role="img"
                                aria-label={`Clause realization for ${w.reference}`}
                              >
                                <For each={res().mean_edges}>
                                  {(me) => {
                                    const sx = 46 + me.source_slot * 88;
                                    const tx = 46 + me.target_slot * 88;
                                    const neg = w.verse_negated !== me.seed_negated;
                                    return (
                                      <line
                                        x1={sx}
                                        y1={38}
                                        x2={tx}
                                        y2={38}
                                        stroke={neg ? '#e11d48' : 'var(--tf-edge-stroke)'}
                                        stroke-width="1.8"
                                        stroke-dasharray={neg ? '4 2.5' : undefined}
                                      />
                                    );
                                  }}
                                </For>
                                <For each={w.slots}>
                                  {(sl, idx) => {
                                    const cx = 46 + idx() * 88;
                                    const kind = res().mean_slots[idx()]?.kind ?? 'participant';
                                    const isSub = sl.present && sl.match_kind !== 'exact';
                                    return (
                                      <g transform={`translate(${cx}, 38)`}>
                                        <rect
                                          x="-40"
                                          y="-22"
                                          width="80"
                                          height="44"
                                          rx={kind === 'process' ? 20 : 6}
                                          class={`itf-mini-node ${!sl.present ? 'is-missing' : isSub ? 'is-sub' : 'is-exact'}`}
                                        />
                                        <text
                                          y="-5"
                                          text-anchor="middle"
                                          dominant-baseline="central"
                                          class={`itf-mini-node-lem ${isHeb() ? 'text-heb' : 'text-grc'}`}
                                        >
                                          {sl.present ? truncLabel(sl.matched_lemma, 10) : '—'}
                                        </text>
                                        <text
                                          y="10"
                                          text-anchor="middle"
                                          dominant-baseline="central"
                                          class="itf-mini-node-gl"
                                        >
                                          {sl.present ? truncLabel(sl.matched_gloss || sl.match_kind, 11) : 'absent'}
                                        </text>
                                      </g>
                                    );
                                  }}
                                </For>
                              </svg>

                              <div class="itf-mini-snippet">{w.snippet}</div>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  }
                >
                  <svg
                    class="itf-mean-svg"
                    viewBox={`0 0 ${layout().width} ${layout().height}`}
                    role="img"
                    aria-label="Mean Intertextual Thematic Formation Prototype"
                  >
                    <defs>
                      <marker
                        id="itf-arrow"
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
                        id="itf-arrow-neg"
                        viewBox="0 0 10 10"
                        refX="8.5"
                        refY="5"
                        markerWidth="6.5"
                        markerHeight="6.5"
                        orient="auto-start-reverse"
                      >
                        <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#e11d48" />
                      </marker>
                    </defs>

                    {/* MEAN EDGES */}
                    <For each={layout().edges}>
                      {(ge) => {
                        const aw = active();
                        const witnessFlipped = aw ? aw.polarity_flipped : false;
                        const hasHetero = ge.edge.negated_count > 0;
                        const isNeg = witnessFlipped || ge.edge.seed_negated;
                        const strokeW = 1.6 + ge.edge.stability * 2.2;
                        const labelText = `${ge.edge.relation} · ${Math.round(ge.edge.stability * 100)}%${hasHetero ? ` · ¬${Math.round(ge.edge.polarity_flip_rate * 100)}%` : ''}`;
                        const pillW = Math.max(84, labelText.length * 5.8 + 16);

                        return (
                          <g class="itf-mean-edge">
                            <path
                              d={ge.d}
                              fill="none"
                              stroke={isNeg ? '#e11d48' : hasHetero ? '#f59e0b' : 'var(--tf-edge-stroke)'}
                              stroke-width={strokeW}
                              stroke-dasharray={isNeg ? '5 4' : undefined}
                              marker-end={isNeg ? 'url(#itf-arrow-neg)' : 'url(#itf-arrow)'}
                            />
                            <g transform={`translate(${ge.lx.toFixed(1)}, ${ge.ly.toFixed(1)})`}>
                              <rect
                                x={-pillW / 2}
                                y="-10"
                                width={pillW}
                                height="20"
                                rx="10"
                                class={`tf-edge-pill ${isNeg ? 'is-neg' : ''}`}
                              />
                              <text
                                text-anchor="middle"
                                dominant-baseline="central"
                                class={`tf-edge-label ${isNeg ? 'is-neg' : ''}`}
                              >
                                {labelText}
                              </text>
                            </g>
                          </g>
                        );
                      }}
                    </For>

                    {/* MEAN SLOT CARDS */}
                    <For each={layout().cards}>
                      {(card) => {
                        const sl = card.slot;
                        const aw = active();
                        const witnessSlot = aw?.slots[sl.slot_index] ?? null;
                        const isAbsentInWitness = aw !== null && (!witnessSlot || !witnessSlot.present);
                        const topVariants = sl.variants.slice(0, 4);
                        const activeMatchedInTop =
                          witnessSlot &&
                          witnessSlot.present &&
                          topVariants.some((v) => v.norm_lemma === witnessSlot.matched_norm);

                        return (
                          <g
                            class={`itf-slot-card is-${sl.kind} ${isAbsentInWitness ? 'is-dim' : ''}`}
                            transform={`translate(${(card.x - card.w / 2).toFixed(1)}, ${(card.y - card.h / 2).toFixed(1)})`}
                          >
                            <rect
                              x="0"
                              y="0"
                              width={card.w}
                              height={card.h}
                              rx="9"
                              class="itf-card-bg"
                            />
                            {/* Kind Accent Top Strip */}
                            <rect
                              x="0"
                              y="0"
                              width={card.w}
                              height="5"
                              rx="3"
                              class={`itf-card-strip is-${sl.kind}`}
                            />

                            {/* Header: Centroid Lemma + Stability Pill */}
                            <text
                              x="10"
                              y="21"
                              class={`itf-card-centroid ${isHeb() ? 'text-heb' : 'text-grc'}`}
                            >
                              {truncLabel(sl.centroid_lemma, 13)}
                            </text>
                            <text x="10" y="34" class="itf-card-gloss">
                              {truncLabel(sl.centroid_gloss || sl.kind, 22)} · cov {Math.round(sl.coverage * 100)}%
                            </text>

                            <g transform={`translate(${card.w - 64}, 10)`}>
                              <rect
                                x="0"
                                y="0"
                                width="56"
                                height="16"
                                rx="8"
                                class={`itf-stab-pill ${sl.stability >= 0.8 ? 'is-fixed' : sl.stability >= 0.5 ? 'is-mod' : 'is-var'}`}
                              />
                              <text
                                x="28"
                                y="8"
                                text-anchor="middle"
                                dominant-baseline="central"
                                class="itf-stab-text"
                              >
                                {stabilityBadgeLabel(sl.stability)}
                              </text>
                            </g>

                            <line x1="8" y1="42" x2={card.w - 8} y2="42" stroke="var(--border)" stroke-width="1" />

                            {/* Top 4 Paradigmatic Variants with Share Bars */}
                            <For each={topVariants}>
                              {(v, vi) => {
                                const ry = 49 + vi() * 19;
                                const barW = Math.max(8, Math.round(v.share * (card.w - 22)));
                                const isWitnessMatch =
                                  witnessSlot?.present && witnessSlot.matched_norm === v.norm_lemma;
                                const isFilterMatch =
                                  variantFilter()?.slotIndex === sl.slot_index &&
                                  variantFilter()?.normLemma === v.norm_lemma;

                                return (
                                  <g
                                    class={`itf-var-row ${isWitnessMatch ? 'is-witness-hit' : ''} ${isFilterMatch ? 'is-filtered' : ''}`}
                                    transform={`translate(9, ${ry})`}
                                    onClick={() =>
                                      setVariantFilter((cur) =>
                                        cur && cur.slotIndex === sl.slot_index && cur.normLemma === v.norm_lemma
                                          ? null
                                          : { slotIndex: sl.slot_index, normLemma: v.norm_lemma, lemma: v.lemma }
                                      )
                                    }
                                  >
                                    <rect
                                      x="0"
                                      y="0"
                                      width={card.w - 18}
                                      height="16"
                                      rx="4"
                                      class="itf-var-track"
                                    />
                                    <rect
                                      x="0"
                                      y="0"
                                      width={barW}
                                      height="16"
                                      rx="4"
                                      class={`itf-var-fill ${v.match_kind === 'exact' ? 'is-exact' : 'is-sub'}`}
                                    />
                                    <text
                                      x="5"
                                      y="8.5"
                                      dominant-baseline="central"
                                      class={`itf-var-lem ${isHeb() ? 'text-heb' : 'text-grc'}`}
                                    >
                                      {truncLabel(v.lemma, 12)}
                                      {v.gloss ? ` (${truncLabel(v.gloss, 9)})` : ''}
                                    </text>
                                    <text
                                      x={card.w - 23}
                                      y="8.5"
                                      text-anchor="end"
                                      dominant-baseline="central"
                                      class="itf-var-pct"
                                    >
                                      {Math.round(v.share * 100)}%
                                    </text>
                                  </g>
                                );
                              }}
                            </For>

                            {/* Tail Witness Match Badge if matched variant is outside top 4 */}
                            <Show when={witnessSlot && witnessSlot.present && !activeMatchedInTop}>
                              <g transform={`translate(9, ${card.h - 20})`}>
                                <rect
                                  x="0"
                                  y="0"
                                  width={card.w - 18}
                                  height="15"
                                  rx="4"
                                  fill="color-mix(in oklch, var(--semantic-emerald) 22%, var(--background))"
                                  stroke="var(--semantic-emerald)"
                                  stroke-width="1"
                                />
                                <text
                                  x="6"
                                  y="8"
                                  dominant-baseline="central"
                                  class="itf-var-lem"
                                >
                                  Witness: {witnessSlot!.matched_lemma} ({witnessSlot!.match_kind})
                                </text>
                              </g>
                            </Show>
                          </g>
                        );
                      }}
                    </For>
                  </svg>
                </Show>
              </div>

              {/* BOTTOM HALF: MULTIPLE REALIZATION ALIGNED MATRIX */}
              <div class="itf-matrix-panel">
                <div class="itf-matrix-toolbar">
                  <div class="tf-sub-filters" style={{ 'margin-bottom': 0 }}>
                    <button
                      type="button"
                      class={`tf-sub-filter ${witnessFilter() === 'all' ? 'active' : ''}`}
                      onClick={() => setWitnessFilter('all')}
                    >
                      All ({res().total_witnesses})
                    </button>
                    <button
                      type="button"
                      class={`tf-sub-filter ${witnessFilter() === 'exact' ? 'active' : ''}`}
                      onClick={() => setWitnessFilter('exact')}
                    >
                      Exact ({res().exact_count})
                    </button>
                    <button
                      type="button"
                      class={`tf-sub-filter ${witnessFilter() === 'substituted' ? 'active' : ''}`}
                      onClick={() => setWitnessFilter('substituted')}
                    >
                      Substituted ({res().similar_count + res().partial_count})
                    </button>
                    <button
                      type="button"
                      class={`tf-sub-filter is-neg ${witnessFilter() === 'flipped' ? 'active' : ''}`}
                      onClick={() => setWitnessFilter('flipped')}
                    >
                      Polarity Flipped ¬ ({res().polarity_flip_count})
                    </button>
                  </div>

                  <div class="itf-active-filters">
                    <Show when={variantFilter()}>
                      {(vf) => (
                        <button
                          type="button"
                          class="itf-clear-chip"
                          onClick={() => setVariantFilter(null)}
                        >
                          Slot {vf().slotIndex + 1} = {vf().lemma} <X size={10} />
                        </button>
                      )}
                    </Show>
                    <span class="pane-meta">
                      Showing {filteredWitnesses().length} of {res().total_witnesses} witnesses · Hover row to overlay on Mean Prototype, click to pin
                    </span>
                  </div>
                </div>

                <div class="itf-matrix-scroll">
                  <table class="itf-matrix-table">
                    <thead>
                      <tr>
                        <th>Witness</th>
                        <For each={res().mean_slots}>
                          {(sl) => (
                            <th>
                              <div class="itf-th-slot">
                                <span class={isHeb() ? 'text-heb' : 'text-grc'}>{sl.centroid_lemma}</span>
                                <span class="itf-th-meta">
                                  {sl.kind} · {Math.round(sl.stability * 100)}%
                                </span>
                              </div>
                            </th>
                          )}
                        </For>
                        <th>Polarity &amp; Ops</th>
                        <th>Original Text</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={filteredWitnesses()}>
                        {(w) => {
                          const key = witnessKey(w);
                          const isPinned = () => pinnedWitnessKey() === key;
                          return (
                            <tr
                              class={`itf-row ${w.polarity_flipped ? 'is-flipped' : ''} ${isPinned() ? 'is-pinned' : ''}`}
                              onMouseEnter={() => setHoveredWitnessKey(key)}
                              onMouseLeave={() => setHoveredWitnessKey(null)}
                              onClick={() =>
                                setPinnedWitnessKey((cur) => (cur === key ? null : key))
                              }
                            >
                              <td class="itf-cell-witness">
                                <div class="itf-witness-top">
                                  <span class={`itf-corpus-badge is-${w.corpus_code.toLowerCase()}`}>
                                    {w.corpus_code}
                                  </span>
                                  <button
                                    type="button"
                                    class="itf-ref-link"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void openWitnessTarget(w);
                                    }}
                                    title={
                                      w.is_extra_biblical
                                        ? `Inspect ${w.reference} (${w.work_title || w.corpus_code})`
                                        : `Jump to ${w.reference} in ${w.corpus_code}`
                                    }
                                  >
                                    {w.reference} <ArrowUpRight size={10} />
                                  </button>
                                  <Show when={isPinned()}>
                                    <Pin size={10} class="itf-pin-icon" />
                                  </Show>
                                </div>
                                <div class="itf-witness-stratum">
                                  {w.stratum}
                                  {w.date_label ? ` · ${w.date_label}` : ''}
                                  {w.genre ? ` · ${w.genre}` : ''}
                                </div>
                                <Show when={witnessIsCrossLingual(w)}>
                                  <span class="itf-cross-badge">CROSS-LING</span>
                                </Show>
                              </td>

                              <For each={w.slots}>
                                {(sl) => {
                                  const rtl = witnessIsRtl(w, isHeb());
                                  return (
                                  <td class={`itf-cell-slot ${!sl.present ? 'is-missing' : sl.match_kind === 'exact' ? 'is-exact' : 'is-sub'}`}>
                                    <Show
                                      when={sl.present}
                                      fallback={<span class="pane-meta">—</span>}
                                    >
                                      <div class="itf-slot-word" dir={rtl ? 'rtl' : 'ltr'}>
                                        <span class={rtl ? 'text-heb' : 'text-grc'}>
                                          {sl.matched_surface || sl.matched_lemma}
                                        </span>
                                        <Show when={sl.matched_surface && sl.matched_surface !== sl.matched_lemma}>
                                          <span class={`itf-slot-lem ${rtl ? 'text-heb' : 'text-grc'}`}>
                                            ({sl.matched_lemma})
                                          </span>
                                        </Show>
                                      </div>
                                      <div class="itf-slot-sub">
                                        <Show when={sl.matched_gloss}>
                                          <span class="itf-slot-gloss">{sl.matched_gloss}</span>
                                        </Show>
                                        <span class={`itf-match-tag is-${sl.match_kind}`}>
                                          {sl.match_kind === 'exact'
                                            ? 'EXACT'
                                            : sl.match_kind === 'cross_lingual'
                                              ? 'GLOSS BRIDGE'
                                              : sl.match_kind === 'hypernym'
                                                ? `↑ HYP ${sl.similarity.toFixed(2)}`
                                                : sl.match_kind === 'hyponym'
                                                  ? `↓ HYPO ${sl.similarity.toFixed(2)}`
                                                  : `SYN ${sl.similarity.toFixed(2)}`}
                                        </span>
                                      </div>
                                    </Show>
                                  </td>
                                );
                                }}
                              </For>

                              <td class="itf-cell-ops">
                                <div class="itf-ops-wrap">
                                  <Show
                                    when={w.polarity_flipped}
                                    fallback={
                                      <span class="itf-pol-ok">
                                        {w.verse_negated ? '¬ Negated' : 'Affirmed'}
                                      </span>
                                    }
                                  >
                                    <span class="tf-flip-badge">¬ FLIPPED</span>
                                  </Show>
                                  <For each={w.added_operators.slice(0, 3)}>
                                    {(op) => (
                                      <span class={`tf-op-chip is-add ${op.is_negation ? 'is-neg' : ''}`}>
                                        +{op.lemma}
                                      </span>
                                    )}
                                  </For>
                                  <For each={w.missing_operators.slice(0, 2)}>
                                    {(op) => (
                                      <span class={`tf-op-chip is-miss ${op.is_negation ? 'is-neg' : ''}`}>
                                        −{op.lemma}
                                      </span>
                                    )}
                                  </For>
                                </div>
                              </td>

                              <td
                                class={`itf-cell-snippet ${witnessIsRtl(w, isHeb()) ? 'text-heb' : 'text-grc'}`}
                                dir={witnessIsRtl(w, isHeb()) ? 'rtl' : 'ltr'}
                              >
                                {w.snippet}
                              </td>
                            </tr>
                          );
                        }}
                      </For>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* ANCIENT PASSAGE READER DRAWER */}
              <Show when={drawerPassage() || drawerLoading()}>
                <div class="itf-drawer">
                  <Show
                    when={!drawerLoading() && drawerPassage()}
                    fallback={<div class="pane-meta">Loading ancient passage tokens…</div>}
                  >
                    {(p) => (
                      <>
                        <div class="itf-drawer-head">
                          <div>
                            <div class="itf-drawer-title">
                              <span class="itf-corpus-badge is-anc">{p().corpus_code}</span>
                              <strong>{p().reference}</strong>
                              <Show when={p().work_title}>
                                <span>— {p().work_title}</span>
                              </Show>
                            </div>
                            <div class="itf-drawer-meta">
                              {p().epoch} · {p().stratum}
                              {p().date_label ? ` · ${p().date_label}` : ''}
                              {p().genre ? ` · ${p().genre}` : ''} · License: {p().license}
                            </div>
                          </div>
                          <button
                            type="button"
                            class="btn btn-xs"
                            onClick={() => setDrawerPassage(null)}
                            aria-label="Close passage reader"
                          >
                            <X size={12} /> Close
                          </button>
                        </div>

                        <div
                          class={`itf-drawer-text ${p().is_rtl ? 'text-heb' : 'text-grc'}`}
                          dir={p().is_rtl ? 'rtl' : 'ltr'}
                        >
                          {p().text}
                        </div>

                        <div class="itf-drawer-tokens" dir={p().is_rtl ? 'rtl' : 'ltr'}>
                          <For each={p().tokens}>
                            {(tok) => (
                              <div class="itf-tok-chip" title={`${tok.lemma} ${tok.morph} ${tok.deprel}`}>
                                <span class={`itf-tok-surf ${p().is_rtl ? 'text-heb' : 'text-grc'}`}>
                                  {tok.surface}
                                </span>
                                <span class="itf-tok-lem">{tok.lemma}</span>
                                <Show when={tok.gloss}>
                                  <span class="itf-tok-gl">{tok.gloss}</span>
                                </Show>
                                <Show when={tok.morph || tok.deprel}>
                                  <span class="itf-tok-dep">
                                    {[tok.morph, tok.deprel].filter(Boolean).join(' · ')}
                                  </span>
                                </Show>
                              </div>
                            )}
                          </For>
                        </div>

                        <div class="itf-drawer-attr">
                          <span>{p().attribution}</span>
                          <Show when={p().source_url}>
                            <a
                              href={p().source_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="itf-attr-link"
                            >
                              Source <ExternalLink size={10} />
                            </a>
                          </Show>
                        </div>
                      </>
                    )}
                  </Show>
                </div>
              </Show>
            </>
          );
        }}
      </Show>
    </div>
  );
}
