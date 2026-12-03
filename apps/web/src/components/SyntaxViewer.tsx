import { For, Show, createMemo, createSignal } from 'solid-js';
import { GitBranch, Link2, SplitSquareVertical } from 'lucide-solid';
import { Badge, EmptyState, SegmentTabs } from './ui';
import type { SyntaxNode, VerseSyntax } from '../types';

interface SyntaxViewerProps {
  syntax: VerseSyntax | null;
  reference: string;
  onSearchLemma?: (lemma: string, versionCode: string) => void;
  onOpenPhrasing?: () => void;
  expanded?: boolean;
}

const ROLE_META: Record<string, { abbr: string; label: string; tone: string }> = {
  s: { abbr: 'S', label: 'Subject', tone: 'role-s' },
  v: { abbr: 'V', label: 'Predicator / Verb', tone: 'role-v' },
  vc: { abbr: 'VC', label: 'Copula', tone: 'role-v' },
  o: { abbr: 'O', label: 'Object', tone: 'role-o' },
  o2: { abbr: 'O2', label: '2nd Object', tone: 'role-o' },
  io: { abbr: 'IO', label: 'Indirect Obj', tone: 'role-o' },
  p: { abbr: 'P', label: 'Predicate', tone: 'role-p' },
  adv: { abbr: 'A', label: 'Adjunct', tone: 'role-adv' },
  cj: { abbr: 'cj', label: 'Conjunction', tone: 'role-cj' },
  aux: { abbr: 'aux', label: 'Auxiliary', tone: 'role-cj' },
  apposition: { abbr: 'app', label: 'Apposition', tone: 'role-mod' },
};

function roleInfo(role: string) {
  const key = role.trim().toLowerCase();
  if (!key) return null;
  return ROLE_META[key] ?? { abbr: key.toUpperCase(), label: key, tone: 'role-mod' };
}

function collectWords(node: SyntaxNode, out: SyntaxNode[]) {
  if (node.node_type === 'w') {
    out.push(node);
  } else {
    for (const c of node.children) collectWords(c, out);
  }
}

function flattenClauses(node: SyntaxNode, depth: number, out: { depth: number; node: SyntaxNode; words: SyntaxNode[] }[]) {
  if (node.node_type === 'cl') {
    const directWords: SyntaxNode[] = [];
    const childClauses: SyntaxNode[] = [];
    for (const c of node.children) {
      if (c.node_type === 'cl') {
        childClauses.push(c);
      } else {
        collectWords(c, directWords);
      }
    }
    if (directWords.length > 0) {
      out.push({ depth, node, words: directWords });
    }
    for (const cc of childClauses) {
      flattenClauses(cc, depth + 1, out);
    }
  } else {
    const w: SyntaxNode[] = [];
    collectWords(node, w);
    if (w.length > 0) out.push({ depth, node, words: w });
  }
}

export function SyntaxViewer(props: SyntaxViewerProps) {
  const [viewMode, setViewMode] = createSignal<'boxes' | 'tree' | 'discourse'>('boxes');
  const [activeXmlId, setActiveXmlId] = createSignal<string | null>(null);

  const isHeb = () => props.syntax?.language === 'heb';
  const langClass = () => (isHeb() ? 'text-heb' : 'text-grc');
  const targetVer = () => (isHeb() ? 'WLC' : 'N1904');

  const wordByXmlId = createMemo(() => {
    const map = new Map<string, SyntaxNode>();
    const syn = props.syntax;
    if (!syn) return map;
    const all: SyntaxNode[] = [];
    collectWords(syn.root, all);
    for (const w of all) {
      if (w.xml_id) map.set(w.xml_id, w);
    }
    return map;
  });

  // Compute all xml_ids linked to the currently hovered/selected word via referent or subjref
  const linkedIds = createMemo(() => {
    const set = new Set<string>();
    const id = activeXmlId();
    if (!id) return set;
    set.add(id);
    const map = wordByXmlId();
    const cur = map.get(id);
    const parseRefs = (raw: string) =>
      raw
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    if (cur) {
      for (const r of [...parseRefs(cur.referent), ...parseRefs(cur.subjref)]) set.add(r);
    }
    // Reverse lookup: any word pointing to `id`
    for (const [wid, w] of map.entries()) {
      const refs = [...parseRefs(w.referent), ...parseRefs(w.subjref)];
      if (refs.includes(id)) set.add(wid);
    }
    return set;
  });

  const activeLinkSummary = createMemo(() => {
    const id = activeXmlId();
    if (!id) return null;
    const map = wordByXmlId();
    const cur = map.get(id);
    if (!cur) return null;
    const refs = [
      ...cur.referent.split(/[\s,;]+/).filter(Boolean),
      ...cur.subjref.split(/[\s,;]+/).filter(Boolean),
    ];
    const resolved = refs
      .map((r) => map.get(r))
      .filter((x): x is SyntaxNode => Boolean(x));
    if (resolved.length === 0 && !cur.frame) return null;
    return {
      source: cur,
      targets: resolved,
      frame: cur.frame,
    };
  });

  const discourseClauses = createMemo(() => {
    const syn = props.syntax;
    if (!syn) return [];
    const rows: { depth: number; node: SyntaxNode; words: SyntaxNode[] }[] = [];
    flattenClauses(syn.root, 0, rows);
    return rows;
  });

  function renderWordLeaf(w: SyntaxNode) {
    const hasLink = Boolean(w.referent || w.subjref);
    const isLinked = () => Boolean(w.xml_id && linkedIds().has(w.xml_id));
    const isSource = () => Boolean(w.xml_id && activeXmlId() === w.xml_id);
    const r = roleInfo(w.role);

    return (
      <button
        type="button"
        class={`syn-word-card ${isLinked() ? 'syn-linked' : ''} ${isSource() ? 'syn-source' : ''}`}
        onMouseEnter={() => w.xml_id && setActiveXmlId(w.xml_id)}
        onMouseLeave={() => setActiveXmlId(null)}
        onClick={() => {
          if (w.lemma && props.onSearchLemma) {
            props.onSearchLemma(`.${w.lemma}`, targetVer());
          }
        }}
        title={`${w.surface} (${w.lemma}) · ${w.morph}${w.frame ? ` · Frame: ${w.frame}` : ''}`}
      >
        <div class="syn-word-top">
          <Show when={r}>
            {(ri) => <span class={`syn-role-pill ${ri().tone}`}>{ri().abbr}</span>}
          </Show>
          <Show when={hasLink}>
            <span class="syn-ref-badge" title="Participant / pronoun referent link">
              <Link2 size={10} />
            </span>
          </Show>
        </div>
        <span class={`syn-surface ${langClass()}`}>{w.surface}</span>
        <Show when={w.gloss}>
          <span class="syn-gloss">{w.gloss}</span>
        </Show>
        <Show when={w.morph}>
          <span class="syn-morph">{w.morph}</span>
        </Show>
      </button>
    );
  }

  function renderBoxNode(node: SyntaxNode, depth: number) {
    if (node.node_type === 'w') {
      return renderWordLeaf(node);
    }

    const r = roleInfo(node.role);
    const isClause = node.node_type === 'cl';
    const label = isClause
      ? node.clause_type
        ? `Clause · ${node.clause_type}`
        : 'Clause'
      : node.node_type.toUpperCase() || 'Group';

    return (
      <div
        class={`syn-box ${isClause ? 'syn-clause-box' : 'syn-group-box'} ${r ? r.tone : ''}`}
        data-depth={Math.min(depth, 4)}
      >
        <div class="syn-box-head">
          <div style={{ display: 'flex', 'align-items': 'center', gap: '5px' }}>
            <Show when={r}>
              {(ri) => (
                <span class={`syn-role-pill ${ri().tone}`} title={ri().label}>
                  {ri().abbr} · {ri().label}
                </span>
              )}
            </Show>
            <span class="syn-box-type">{label}</span>
          </div>
          <Show when={node.rule}>
            <span class="syn-rule-tag">{node.rule}</span>
          </Show>
        </div>
        <div class={`syn-box-children ${isHeb() ? 'rtl' : ''}`}>
          <For each={node.children}>{(child) => renderBoxNode(child, depth + 1)}</For>
        </div>
      </div>
    );
  }

  function renderTreeNode(node: SyntaxNode, depth: number) {
    const r = roleInfo(node.role);
    if (node.node_type === 'w') {
      const isLinked = () => Boolean(node.xml_id && linkedIds().has(node.xml_id));
      return (
        <div
          class={`syn-tree-leaf ${isLinked() ? 'syn-linked' : ''}`}
          style={{ 'margin-left': `${depth * 14}px` }}
          onMouseEnter={() => node.xml_id && setActiveXmlId(node.xml_id)}
          onMouseLeave={() => setActiveXmlId(null)}
        >
          <Show when={r}>
            {(ri) => <span class={`syn-role-pill ${ri().tone}`}>{ri().abbr}</span>}
          </Show>
          <span class={`syn-tree-surf ${langClass()}`}>{node.surface}</span>
          <span class="syn-tree-gloss">{node.gloss}</span>
          <span class="syn-morph">{node.morph}</span>
          <Show when={node.referent || node.subjref}>
            <span class="syn-ref-badge" title={`Ref: ${node.referent || node.subjref}`}>
              <Link2 size={10} /> ref
            </span>
          </Show>
        </div>
      );
    }

    return (
      <div class="syn-tree-branch">
        <div class="syn-tree-node-row" style={{ 'margin-left': `${depth * 14}px` }}>
          <Show when={r}>
            {(ri) => <span class={`syn-role-pill ${ri().tone}`}>{ri().abbr}</span>}
          </Show>
          <span class="syn-box-type">{node.node_type.toUpperCase()}</span>
          <Show when={node.rule}>
            <span class="syn-rule-tag">{node.rule}</span>
          </Show>
          <Show when={node.clause_type}>
            <span class="pane-meta">{node.clause_type}</span>
          </Show>
        </div>
        <For each={node.children}>{(child) => renderTreeNode(child, depth + 1)}</For>
      </div>
    );
  }

  return (
    <Show
      when={props.syntax}
      fallback={
        <EmptyState
          icon={<GitBranch size={20} />}
          title="Loading MACULA / OpenText Syntax Trees…"
          description="Full Greek NT LOWFAT syntax trees & Hebrew OT clause structures stream in the background."
        />
      }
    >
      {(syn) => (
        <div class="select-text">
          <div class="syn-toolbar">
            <SegmentTabs
              ariaLabel="Syntax display mode"
              value={viewMode()}
              onChange={setViewMode}
              options={[
                { value: 'boxes', label: 'Clause Boxes' },
                { value: 'tree', label: 'Syntax Tree' },
                { value: 'discourse', label: 'Discourse' },
              ]}
            />
            <Show when={props.onOpenPhrasing}>
              <button
                type="button"
                class="btn btn-xs"
                onClick={props.onOpenPhrasing}
                title="Open Interactive Phrasing / Arcing Studio"
              >
                <SplitSquareVertical size={12} /> Phrasing Studio
              </button>
            </Show>
          </div>

          {/* Role Color Legend (compact single line) */}
          <div class="syn-legend">
            <span class="syn-role-pill role-s">S Subject</span>
            <span class="syn-role-pill role-v">V Verb</span>
            <span class="syn-role-pill role-o">O Object</span>
            <span class="syn-role-pill role-p">P Predicate</span>
            <span class="syn-role-pill role-adv">A Adjunct</span>
            <span class="pane-meta" style={{ 'margin-left': 'auto' }}>
              {syn().language === 'heb' ? 'MACULA Hebrew OT' : 'MACULA Greek LOWFAT'}
            </span>
          </div>

          {/* Live Participant / Antecedent Highlight Bar */}
          <Show when={activeLinkSummary()}>
            {(link) => (
              <div class="syn-link-banner">
                <Link2 size={12} />
                <span class={langClass()} style={{ 'font-weight': 600 }}>
                  {link().source.surface}
                </span>
                <Show when={link().targets.length > 0}>
                  <span>refers to</span>
                  <For each={link().targets}>
                    {(t) => (
                      <Badge variant="accent">
                        <span class={langClass()}>{t.surface}</span> ({t.gloss || t.lemma})
                      </Badge>
                    )}
                  </For>
                </Show>
                <Show when={link().frame}>
                  <span class="pane-meta">Frame: {link().frame}</span>
                </Show>
              </div>
            )}
          </Show>

          {/* 1. OPENTEXT-STYLE CLAUSE BOXES */}
          <Show when={viewMode() === 'boxes'}>
            <div class="syn-canvas">{renderBoxNode(syn().root, 0)}</div>
          </Show>

          {/* 2. HIERARCHICAL SYNTAX TREE */}
          <Show when={viewMode() === 'tree'}>
            <div class="section-card syn-tree-wrap">{renderTreeNode(syn().root, 0)}</div>
          </Show>

          {/* 3. INDENTED DISCOURSE / PHRASING OUTLINE */}
          <Show when={viewMode() === 'discourse'}>
            <div class="section-card">
              <div class="lex-title">Clause-by-Clause Discourse Flow — {props.reference}</div>
              <For each={discourseClauses()}>
                {(row) => (
                  <div
                    class="syn-discourse-row"
                    style={{ 'margin-left': `${Math.min(row.depth, 5) * 16}px` }}
                  >
                    <div class="syn-discourse-head">
                      <Show when={row.node.role}>
                        <span class="syn-role-pill role-adv">{row.node.role.toUpperCase()}</span>
                      </Show>
                      <span class="syn-rule-tag">{row.node.rule || 'Clause'}</span>
                    </div>
                    <div class={`syn-discourse-text ${langClass()}`} style={{ direction: isHeb() ? 'rtl' : 'ltr' }}>
                      {row.words.map((w) => w.surface).join(' ')}
                    </div>
                    <div class="syn-discourse-gloss">
                      {row.words
                        .map((w) => w.gloss)
                        .filter(Boolean)
                        .join(' ')}
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      )}
    </Show>
  );
}
