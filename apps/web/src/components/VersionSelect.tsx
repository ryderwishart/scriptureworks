import { For, Show } from 'solid-js';
import { Check, ChevronDown } from 'lucide-solid';
import type { PackManifest } from '../types';

interface VersionSelectProps {
  packs: PackManifest[];
  value: string;
  open: boolean;
  onToggle: () => void;
  onSelect: (code: string) => void;
}

export function VersionSelect(props: VersionSelectProps) {
  const originalPacks = () => props.packs.filter((p) => p.has_morphology);
  const englishPacks = () => props.packs.filter((p) => !p.has_morphology);

  return (
    <div class="popover-anchor">
      <button
        type="button"
        class={`ver-select-trigger ${props.open ? 'active' : ''}`}
        aria-expanded={props.open}
        aria-label="Active Search Version"
        onClick={props.onToggle}
      >
        <span>{props.value}</span>
        <ChevronDown size={11} />
      </button>

      <Show when={props.open}>
        <div class="dropdown-panel" style={{ width: '268px' }}>
          <div class="dropdown-section-label">Original Languages (Morph Tagged)</div>
          <For each={originalPacks()}>
            {(p) => (
              <button
                type="button"
                class={`dropdown-item dropdown-item-row ${props.value === p.code ? 'active' : ''}`}
                onClick={() => props.onSelect(p.code)}
              >
                <div class="dropdown-item-col">
                  <span class="dropdown-item-label">
                    <span class="mono-code">{p.code}</span>
                    <span>{p.title}</span>
                  </span>
                </div>
                <Show when={props.value === p.code}>
                  <Check size={13} class="dropdown-check" />
                </Show>
              </button>
            )}
          </For>

          <div class="dropdown-divider" />
          <div class="dropdown-section-label">English Translations</div>
          <For each={englishPacks()}>
            {(p) => (
              <button
                type="button"
                class={`dropdown-item dropdown-item-row ${props.value === p.code ? 'active' : ''}`}
                onClick={() => props.onSelect(p.code)}
              >
                <div class="dropdown-item-col">
                  <span class="dropdown-item-label">
                    <span class="mono-code">{p.code}</span>
                    <span>{p.title}</span>
                  </span>
                </div>
                <Show when={props.value === p.code}>
                  <Check size={13} class="dropdown-check" />
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
