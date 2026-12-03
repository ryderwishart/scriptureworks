import { For, Show } from 'solid-js';
import {
  AlignLeft,
  BookOpen,
  Compass,
  CornerDownLeft,
  Languages,
  Network,
  Sparkles,
} from 'lucide-solid';
import { Badge, Kbd } from './ui';
import type { AutocompleteItem, AutocompleteResponse } from '../types';

interface SmartAutocompleteProps {
  query: string;
  response: AutocompleteResponse | null;
  highlightIdx: number;
  history: string[];
  onHighlight: (idx: number) => void;
  onPickItem: (item: AutocompleteItem) => void;
  onRunPrompt: (cmd: string, explicitVersion?: string) => void;
}

const NL_EXAMPLES = [
  { q: 'present participles of believe in Romans', hint: 'N1904 · .πιστεύω@vpp* · Romans' },
  { q: 'what did Chrysostom say about John 1:1?', hint: 'Jump + Church Fathers' },
  { q: 'find Granville Sharp constructions in Titus', hint: 'GSE Grammatical Query' },
  { q: 'grace within 5 words of faith in Paul', hint: 'Proximity · Pauline Epistles' },
  { q: 'qal verbs of create in Genesis', hint: 'WLC · .ברא@vq* · Genesis' },
];

const BW_SHORTCUTS = ['.agapaw kosmos', '.pisteuw@vpa*', '.*@vqp3ms', "'son of man", 'gen 1:1', 'jn 1:1'];

function categoryIcon(id: string) {
  switch (id) {
    case 'passage':
      return <BookOpen size={12} />;
    case 'wording':
      return <AlignLeft size={12} />;
    case 'lemma':
      return <Languages size={12} />;
    case 'grammar':
      return <Network size={12} />;
    default:
      return <Compass size={12} />;
  }
}

export function SmartAutocomplete(props: SmartAutocompleteProps) {
  const hasTypedQuery = () => {
    const t = props.query.trim();
    return t.replace(/^[./'*]+/, '').length >= 2 || t.includes('@');
  };
  const sections = () => props.response?.sections ?? [];

  // Map (sectionIdx, itemIdx) -> flat index for unified Up/Down keyboard highlighting
  const flatOffsetForSection = (secIdx: number): number => {
    let acc = 0;
    const secs = sections();
    for (let i = 0; i < secIdx; i++) acc += secs[i].items.length;
    return acc;
  };

  return (
    <div class="dropdown-panel smart-dropdown" role="listbox" aria-label="Search suggestions">
      <Show
        when={hasTypedQuery()}
        fallback={
          /* EMPTY-STATE JOYFUL DISCOVERY */
          <div>
            <div class="dropdown-section-label">Ask in Plain English (Instant · Offline)</div>
            <div class="smart-nl-list">
              <For each={NL_EXAMPLES}>
                {(item) => (
                  <button
                    type="button"
                    class="smart-nl-item"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => props.onRunPrompt(item.q)}
                  >
                    <span class="smart-nl-q">{item.q}</span>
                    <span class="smart-nl-hint">{item.hint}</span>
                  </button>
                )}
              </For>
            </div>

            <div class="dropdown-divider" />
            <div class="dropdown-section-label">BibleWorks Syntax Shortcuts</div>
            <div class="smart-chip-row">
              <For each={BW_SHORTCUTS}>
                {(ex) => (
                  <button
                    type="button"
                    class="example-chip"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      let ver: string | undefined;
                      if (ex.includes('vqp3ms')) ver = 'WLC';
                      else if (ex.includes('agapaw') || ex.includes('pisteuw')) ver = 'N1904';
                      else if (ex.includes('son')) ver = 'BSB';
                      props.onRunPrompt(ex, ver);
                    }}
                  >
                    {ex}
                  </button>
                )}
              </For>
            </div>

            <Show when={props.history.length > 0}>
              <div class="dropdown-divider" />
              <div class="dropdown-section-label">Recent</div>
              <div class="smart-chip-row">
                <For each={props.history.slice(0, 6)}>
                  {(h) => (
                    <button
                      type="button"
                      class="example-chip"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => props.onRunPrompt(h)}
                    >
                      {h}
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        }
      >
        {/* LIVE NARROWING CATEGORIZED AUTOCOMPLETE */}
        <div>
          <div class="ac-header">
            <span class="ac-header-title">
              <Sparkles size={11} /> Instant matches for “{props.query.trim()}”
            </span>
            <Show when={props.response?.elapsedMs !== undefined}>
              <span class="pane-meta tabular-nums">{props.response!.elapsedMs!.toFixed(2)} ms</span>
            </Show>
          </div>

          <Show
            when={sections().length > 0}
            fallback={
              <div class="ac-empty">
                Press <Kbd>↵</Kbd> to search or expand “{props.query.trim()}”
              </div>
            }
          >
            <div class="ac-sections scroller">
              <For each={sections()}>
                {(sec, sIdx) => (
                  <div class="ac-section">
                    <div class="ac-section-head">
                      {categoryIcon(sec.id)}
                      <span>{sec.label}</span>
                    </div>
                    <For each={sec.items}>
                      {(item, iIdx) => {
                        const flatIdx = () => flatOffsetForSection(sIdx()) + iIdx();
                        const isHi = () => props.highlightIdx === flatIdx();
                        const titleCls = () =>
                          item.script === 'heb'
                            ? 'ac-item-title text-heb'
                            : item.script === 'grc'
                              ? 'ac-item-title text-grc'
                              : 'ac-item-title';
                        return (
                          <button
                            type="button"
                            role="option"
                            aria-selected={isHi()}
                            class={`ac-item ${isHi() ? 'highlighted' : ''}`}
                            onMouseEnter={() => props.onHighlight(flatIdx())}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => props.onPickItem(item)}
                          >
                            <div class="ac-item-main">
                              <span class={titleCls()}>{item.title}</span>
                              <span class="ac-item-sub">{item.subtitle}</span>
                            </div>
                            <div class="ac-item-right">
                              <Show when={item.badge}>
                                <Badge variant={item.category === 'grammar' ? 'accent' : 'outline'} mono>
                                  {item.badge}
                                </Badge>
                              </Show>
                              <Show when={isHi()}>
                                <CornerDownLeft size={12} class="ac-enter-ico" />
                              </Show>
                            </div>
                          </button>
                        );
                      }}
                    </For>
                  </div>
                )}
              </For>
            </div>
          </Show>

          <div class="ac-footer">
            <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> navigate</span>
            <span><Kbd>Tab</Kbd> autofill · <Kbd>↵</Kbd> run</span>
            <span><Kbd>Esc</Kbd> close</span>
          </div>
        </div>
      </Show>
    </div>
  );
}
