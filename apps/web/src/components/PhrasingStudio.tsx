import { For, Show, createEffect, createSignal } from 'solid-js';
import { Copy, Download, IndentDecrease, IndentIncrease, Plus, RotateCcw, Trash2 } from 'lucide-solid';
import { Badge } from './ui';
import type { SyntaxNode, VerseSyntax, VerseView } from '../types';

interface PhrasingRow {
  id: string;
  indent: number;
  relation: string;
  origText: string;
  glossText: string;
  note: string;
}

interface PhrasingStudioProps {
  verseId: number;
  reference: string;
  syntax: VerseSyntax | null;
  parallelVerses: VerseView[];
}

const RELATIONS = [
  'Main',
  'Ground',
  'Purpose',
  'Inference',
  'Contrast',
  'Means',
  'Result',
  'Condition',
  'Series',
  'Explanation',
  'Temporal',
  'Locative',
] as const;

function collectWords(node: SyntaxNode, out: SyntaxNode[]) {
  if (node.node_type === 'w') out.push(node);
  else for (const c of node.children) collectWords(c, out);
}

function seedRowsFromSyntax(syn: VerseSyntax | null, parallel: VerseView[]): PhrasingRow[] {
  const rows: PhrasingRow[] = [];
  if (syn) {
    const walk = (node: SyntaxNode, depth: number) => {
      if (node.node_type === 'cl') {
        const direct: SyntaxNode[] = [];
        const nested: SyntaxNode[] = [];
        for (const c of node.children) {
          if (c.node_type === 'cl') nested.push(c);
          else collectWords(c, direct);
        }
        if (direct.length > 0) {
          rows.push({
            id: `r-${rows.length}-${Date.now()}`,
            indent: Math.min(depth, 5),
            relation: depth === 0 ? 'Main' : node.role === 'adv' ? 'Ground' : 'Explanation',
            origText: direct.map((w) => w.surface).join(' '),
            glossText: direct
              .map((w) => w.gloss)
              .filter(Boolean)
              .join(' '),
            note: '',
          });
        }
        for (const n of nested) walk(n, depth + 1);
      } else {
        const w: SyntaxNode[] = [];
        collectWords(node, w);
        if (w.length > 0) {
          rows.push({
            id: `r-${rows.length}-${Date.now()}`,
            indent: Math.min(depth, 5),
            relation: depth === 0 ? 'Main' : 'Explanation',
            origText: w.map((x) => x.surface).join(' '),
            glossText: w
              .map((x) => x.gloss)
              .filter(Boolean)
              .join(' '),
            note: '',
          });
        }
      }
    };
    walk(syn.root, 0);
  }

  if (rows.length === 0) {
    const eng = parallel.find((v) => v.language === 'eng')?.plain_text ?? '';
    const orig = parallel.find((v) => v.has_morphology)?.plain_text ?? '';
    const parts = (eng || orig).split(/(?<=[,;:.·])\s+/).filter(Boolean);
    parts.forEach((p, idx) => {
      rows.push({
        id: `r-${idx}-${Date.now()}`,
        indent: idx === 0 ? 0 : 1,
        relation: idx === 0 ? 'Main' : 'Explanation',
        origText: idx === 0 ? orig : '',
        glossText: p,
        note: '',
      });
    });
  }
  return rows;
}

export function PhrasingStudio(props: PhrasingStudioProps) {
  const [rows, setRows] = createSignal<PhrasingRow[]>([]);
  const [copied, setCopied] = createSignal(false);

  const storageKey = () => `sw-phrasing-${props.verseId}`;

  createEffect(() => {
    const key = storageKey();
    try {
      const saved = localStorage.getItem(key);
      if (saved) {
        const parsed = JSON.parse(saved) as PhrasingRow[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          setRows(parsed);
          return;
        }
      }
    } catch {}
    setRows(seedRowsFromSyntax(props.syntax, props.parallelVerses));
  });

  function updateRows(next: PhrasingRow[]) {
    setRows(next);
    try {
      localStorage.setItem(storageKey(), JSON.stringify(next));
    } catch {}
  }

  function buildMarkdown(): string {
    const lines = [`# Phrasing & Arcing Diagram — ${props.reference}`, ''];
    for (const r of rows()) {
      const pad = '  '.repeat(r.indent);
      const rel = `[${r.relation}]`;
      lines.push(`${pad}- **${rel}** ${r.origText}${r.glossText ? ` — *${r.glossText}*` : ''}`);
      if (r.note.trim()) lines.push(`${pad}  > ${r.note.trim()}`);
    }
    return lines.join('\n');
  }

  function exportSvg() {
    const list = rows();
    const rowH = 56;
    const h = Math.max(140, list.length * rowH + 64);
    const w = 880;
    const esc = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const itemsSvg = list
      .map((r, i) => {
        const y = 54 + i * rowH;
        const x = 24 + r.indent * 34;
        return `
          <rect x="${x}" y="${y}" width="${w - x - 24}" height="44" rx="6" fill="#ffffff" stroke="#d9dce3"/>
          <text x="${x + 10}" y="${y + 18}" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="#3a639c">${esc(r.relation.toUpperCase())}</text>
          <text x="${x + 96}" y="${y + 18}" font-family="Georgia, serif" font-size="14" fill="#181b20">${esc(r.origText || r.glossText)}</text>
          <text x="${x + 96}" y="${y + 35}" font-family="system-ui, sans-serif" font-size="11" fill="#5e6673">${esc(r.origText ? r.glossText : r.note)}</text>
        `;
      })
      .join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="100%" height="100%" fill="#f9fafc"/>
      <text x="24" y="32" font-family="system-ui, sans-serif" font-size="15" font-weight="600" fill="#181b20">ScriptureWorks Phrasing Diagram — ${esc(props.reference)}</text>
      ${itemsSvg}
    </svg>`;
    const blob = new Blob([svg], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `phrasing-${props.reference.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const isHeb = () => props.syntax?.language === 'heb';

  return (
    <div>
      <div class="gse-toolbar" style={{ 'justify-content': 'space-between' }}>
        <div style={{ display: 'flex', gap: '6px', 'flex-wrap': 'wrap' }}>
          <button
            type="button"
            class="btn"
            onClick={() =>
              updateRows([
                ...rows(),
                {
                  id: `r-${Date.now()}`,
                  indent: 1,
                  relation: 'Explanation',
                  origText: '',
                  glossText: 'New clause…',
                  note: '',
                },
              ])
            }
          >
            <Plus size={13} /> Add Clause
          </button>
          <button
            type="button"
            class="btn"
            onClick={() => updateRows(seedRowsFromSyntax(props.syntax, props.parallelVerses))}
            title="Reset from MACULA syntax tree"
          >
            <RotateCcw size={13} /> Auto-Seed from Syntax
          </button>
        </div>

        <div style={{ display: 'flex', gap: '6px' }}>
          <button
            type="button"
            class="btn"
            onClick={() => {
              void navigator.clipboard.writeText(buildMarkdown());
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }}
          >
            <Copy size={13} /> {copied() ? 'Copied ✓' : 'Copy Markdown'}
          </button>
          <button type="button" class="btn btn-primary" onClick={exportSvg}>
            <Download size={13} /> Export SVG Slide
          </button>
        </div>
      </div>

      <div class="phrasing-list">
        <For each={rows()}>
          {(row, idx) => (
            <div class="phrasing-row" style={{ 'margin-left': `${row.indent * 26}px` }}>
              <div class="phrasing-row-controls">
                <button
                  type="button"
                  class="btn btn-xs btn-ghost"
                  onClick={() =>
                    updateRows(
                      rows().map((r, i) =>
                        i === idx() ? { ...r, indent: Math.max(0, r.indent - 1) } : r
                      )
                    )
                  }
                  title="Outdent clause"
                >
                  <IndentDecrease size={13} />
                </button>
                <button
                  type="button"
                  class="btn btn-xs btn-ghost"
                  onClick={() =>
                    updateRows(
                      rows().map((r, i) =>
                        i === idx() ? { ...r, indent: Math.min(6, r.indent + 1) } : r
                      )
                    )
                  }
                  title="Indent clause"
                >
                  <IndentIncrease size={13} />
                </button>
                <select
                  class="browse-select"
                  style={{ height: '24px', 'font-size': '0.73rem' }}
                  value={row.relation}
                  onChange={(e) => {
                    const val = e.currentTarget.value;
                    updateRows(rows().map((r, i) => (i === idx() ? { ...r, relation: val } : r)));
                  }}
                >
                  <For each={RELATIONS}>{(rel) => <option value={rel}>{rel}</option>}</For>
                </select>
                <Badge variant="outline" mono>L{row.indent + 1}</Badge>
                <button
                  type="button"
                  class="btn btn-xs btn-ghost"
                  style={{ 'margin-left': 'auto' }}
                  onClick={() => updateRows(rows().filter((_, i) => i !== idx()))}
                  title="Remove clause row"
                >
                  <Trash2 size={12} />
                </button>
              </div>

              <div class="phrasing-fields">
                <input
                  class={`mini-input ${isHeb() ? 'text-heb' : 'text-grc'}`}
                  style={{ 'font-size': isHeb() ? '1.15rem' : '0.96rem', direction: isHeb() ? 'rtl' : 'ltr' }}
                  value={row.origText}
                  placeholder="Greek / Hebrew clause text"
                  onInput={(e) => {
                    const val = e.currentTarget.value;
                    updateRows(rows().map((r, i) => (i === idx() ? { ...r, origText: val } : r)));
                  }}
                />
                <input
                  class="mini-input"
                  value={row.glossText}
                  placeholder="English translation / gloss"
                  onInput={(e) => {
                    const val = e.currentTarget.value;
                    updateRows(rows().map((r, i) => (i === idx() ? { ...r, glossText: val } : r)));
                  }}
                />
                <input
                  class="mini-input"
                  style={{ 'font-size': '0.75rem', color: 'var(--muted-foreground)' }}
                  value={row.note}
                  placeholder="Exegetical note (e.g., instrumental participle, main imperative…)"
                  onInput={(e) => {
                    const val = e.currentTarget.value;
                    updateRows(rows().map((r, i) => (i === idx() ? { ...r, note: val } : r)));
                  }}
                />
              </div>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}
