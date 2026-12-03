import { For, Show, type JSX } from 'solid-js';

export function Kbd(props: { children: JSX.Element }) {
  return <kbd class="sw-kbd">{props.children}</kbd>;
}

export function Badge(props: {
  variant?: 'default' | 'soft' | 'outline' | 'accent';
  mono?: boolean;
  title?: string;
  onClick?: () => void;
  children: JSX.Element;
}) {
  const cls = () => `sw-badge sw-badge-${props.variant ?? 'soft'}`;
  const style = () => (props.mono ? { 'font-family': 'var(--font-mono)' } : undefined);
  return (
    <Show
      when={props.onClick}
      fallback={
        <span class={cls()} style={style()} title={props.title}>
          {props.children}
        </span>
      }
    >
      <button type="button" class={cls()} style={style()} title={props.title} onClick={props.onClick}>
        {props.children}
      </button>
    </Show>
  );
}

export function StatTile(props: { label: string; value: JSX.Element; hint?: string }) {
  return (
    <div class="stat-tile">
      <div class="stat-value">{props.value}</div>
      <div class="stat-label">{props.label}</div>
      <Show when={props.hint}>
        <div class="stat-label" style={{ opacity: 0.8 }}>{props.hint}</div>
      </Show>
    </div>
  );
}

export function EmptyState(props: {
  icon?: JSX.Element;
  title: string;
  description: string;
  action?: JSX.Element;
}) {
  return (
    <div class="empty-state">
      <Show when={props.icon}>
        <div style={{ color: 'var(--muted-foreground)' }}>{props.icon}</div>
      </Show>
      <div class="empty-state-title">{props.title}</div>
      <div class="empty-state-desc">{props.description}</div>
      <Show when={props.action}>
        <div style={{ 'margin-top': '4px' }}>{props.action}</div>
      </Show>
    </div>
  );
}

export function SegmentTabs<T extends string>(props: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; title?: string }[];
  ariaLabel: string;
}) {
  return (
    <div class="seg-tabs" role="group" aria-label={props.ariaLabel}>
      <For each={props.options}>
        {(opt) => (
          <button
            type="button"
            class={`seg-tab ${props.value === opt.value ? 'active' : ''}`}
            aria-pressed={props.value === opt.value}
            title={opt.title}
            onClick={() => props.onChange(opt.value)}
          >
            {opt.label}
          </button>
        )}
      </For>
    </div>
  );
}

export function AttentionDot(props: { color: 'amber' | 'emerald'; title?: string }) {
  return <span class={`attention-dot attention-dot-${props.color}`} title={props.title} aria-hidden="true" />;
}
