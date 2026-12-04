import { For, Show, createEffect, createSignal } from 'solid-js';
import {
  CheckCircle2,
  CloudDownload,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  AlertTriangle,
} from 'lucide-solid';
import { ModalDialog } from './ModalDialog';
import { Badge, StatTile } from './ui';
import { isTauriDesktop } from '../worker/client';
import {
  applyUpdateAndRestart,
  checkForUpdates,
  dismissUpdateBanner,
  formatBytes,
  rollbackOtaToBundled,
  setManifestUrlOverride,
} from '../worker/updaterClient';
import type { UpdateStatus } from '../types';

interface UpdatesModalProps {
  open: boolean;
  state: UpdateStatus | null;
  onStateChange: (s: UpdateStatus) => void;
  onClose: () => void;
}

export function UpdatesModal(props: UpdatesModalProps) {
  const [busy, setBusy] = createSignal(false);
  const [showAdvanced, setShowAdvanced] = createSignal(false);
  const [urlDraft, setUrlDraft] = createSignal('');
  const [localMsg, setLocalMsg] = createSignal<string | null>(null);

  createEffect(() => {
    if (props.open && props.state) {
      setUrlDraft(props.state.manifestUrl);
      setLocalMsg(null);
    }
  });

  const st = () => props.state;

  const kindLabel = () => {
    const k = st()?.kind;
    if (k === 'native') return 'Signed Native App Update';
    if (k === 'ota-ui') return 'Over-the-Air UI Update';
    if (k === 'ota-packs') return 'Over-the-Air Pack Update';
    if (k === 'ota-bundle') return 'Over-the-Air UI + Pack Update';
    if (k === 'web') return 'Web App Update';
    return 'Live Update';
  };

  const lastCheckedDisplay = () => {
    const ts = st()?.lastCheckedAt;
    if (!ts) return 'Not checked yet';
    try {
      return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return 'Recently';
    }
  };

  async function handleCheckNow() {
    setBusy(true);
    setLocalMsg(null);
    try {
      const next = await checkForUpdates(true);
      props.onStateChange(next);
    } catch (err) {
      setLocalMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyRestart() {
    setBusy(true);
    setLocalMsg(null);
    try {
      await applyUpdateAndRestart();
    } catch (err) {
      setLocalMsg(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  async function handleSaveEndpoint() {
    setBusy(true);
    setLocalMsg(null);
    try {
      const trimmed = urlDraft().trim();
      const next = await setManifestUrlOverride(trimmed || null);
      props.onStateChange(next);
      setLocalMsg('Update endpoint saved.');
    } catch (err) {
      setLocalMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRollback() {
    setBusy(true);
    setLocalMsg(null);
    try {
      await rollbackOtaToBundled();
    } catch (err) {
      setLocalMsg(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <ModalDialog
      open={props.open}
      title="Live Updates &amp; Over-the-Air Engine"
      subtitle="UI and scholarly .spack updates download silently in the background with Ed25519 signature verification — no app re-signing required."
      onClose={props.onClose}
    >
      <Show when={st()}>
        {(s) => (
          <div class="updates-modal-stack">
            {/* STATUS BANNER CARD */}
            <div
              class={`update-hero-card ${
                s().status === 'ready'
                  ? 'is-ready'
                  : s().status === 'downloading'
                  ? 'is-downloading'
                  : s().status === 'error'
                  ? 'is-error'
                  : ''
              }`}
            >
              <div class="update-hero-head">
                <div class="update-hero-title">
                  <Show when={s().status === 'ready'}>
                    <Sparkles size={16} class="update-ic-ready" />
                    <span>
                      Update ready: <strong>{s().targetVersion ?? 'New version'}</strong>
                    </span>
                  </Show>
                  <Show when={s().status === 'downloading'}>
                    <CloudDownload size={16} class="update-ic-dl" />
                    <span>{s().detail || 'Downloading update in background…'}</span>
                  </Show>
                  <Show when={s().status === 'installing'}>
                    <RefreshCw size={16} class="spin" />
                    <span>{s().detail || 'Applying update and restarting…'}</span>
                  </Show>
                  <Show when={s().status === 'checking'}>
                    <RefreshCw size={16} class="spin" />
                    <span>Checking scriptureworks.app for updates…</span>
                  </Show>
                  <Show when={s().status === 'up_to_date' || s().status === 'idle'}>
                    <CheckCircle2 size={16} class="update-ic-ok" />
                    <span>
                      {s().status === 'up_to_date'
                        ? 'ScriptureWorks is up to date'
                        : 'Automatic live updates active'}
                    </span>
                  </Show>
                  <Show when={s().status === 'error'}>
                    <AlertTriangle size={16} class="update-ic-err" />
                    <span>Update check could not complete</span>
                  </Show>
                </div>
                <Show when={s().kind}>
                  <Badge variant={s().requiresAppReplacement ? 'outline' : 'accent'}>
                    {kindLabel()}
                  </Badge>
                </Show>
              </div>

              <Show when={s().status === 'downloading'}>
                <div class="update-progress-wrap">
                  <div class="progress-bar" style={{ margin: '6px 0' }}>
                    <div class="progress-fill" style={{ width: `${Math.max(4, s().progressPct)}%` }} />
                  </div>
                  <div class="pane-meta tabular-nums">
                    {s().totalBytes > 0
                      ? `${formatBytes(s().downloadedBytes)} / ${formatBytes(s().totalBytes)} (${s().progressPct}%)`
                      : `${formatBytes(s().downloadedBytes)} downloaded…`}
                  </div>
                </div>
              </Show>

              <Show when={s().notes}>
                <div class="update-notes">{s().notes}</div>
              </Show>

              <Show when={s().changedPacks.length > 0}>
                <div class="update-packs-row">
                  <span class="pane-meta">Updated packs:</span>
                  <For each={s().changedPacks}>
                    {(code) => (
                      <Badge variant="outline" mono>
                        {code}
                      </Badge>
                    )}
                  </For>
                </div>
              </Show>

              <Show when={s().error || localMsg()}>
                <div class="update-err-msg">{s().error || localMsg()}</div>
              </Show>

              <div class="update-hero-actions">
                <Show
                  when={s().status === 'ready'}
                  fallback={
                    <button
                      type="button"
                      class="btn btn-sm btn-primary"
                      disabled={busy() || s().status === 'checking' || s().status === 'downloading'}
                      onClick={() => void handleCheckNow()}
                    >
                      <RefreshCw size={13} class={busy() || s().status === 'checking' ? 'spin' : ''} />
                      Check for Updates
                    </button>
                  }
                >
                  <button
                    type="button"
                    class="btn btn-sm btn-primary"
                    disabled={busy()}
                    onClick={() => void handleApplyRestart()}
                  >
                    <RefreshCw size={13} />
                    {isTauriDesktop() ? 'Restart to Update' : 'Reload to Update'}
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm"
                    disabled={busy()}
                    onClick={() => {
                      void dismissUpdateBanner(s().targetVersion).then((next) => {
                        props.onStateChange(next);
                        props.onClose();
                      });
                    }}
                  >
                    Ignore
                  </button>
                  <button type="button" class="btn btn-sm btn-ghost" onClick={props.onClose}>
                    Later
                  </button>
                </Show>
                <span class="pane-meta" style={{ 'margin-left': 'auto' }}>
                  Last checked: {lastCheckedDisplay()}
                </span>
              </div>
            </div>

            {/* VERSION & LAYER OVERVIEW */}
            <div class="stat-grid">
              <StatTile
                label="Native Engine"
                value={`v${s().currentNativeVersion}`}
              />
              <StatTile
                label={s().usingOtaUi ? 'UI Bundle (OTA)' : 'UI Bundle (Bundled)'}
                value={`v${s().currentUiVersion}`}
              />
              <StatTile
                label="OTA Pack Overlays"
                value={s().otaPackCount}
              />
            </div>

            <div class="update-trust-row">
              <ShieldCheck size={14} />
              <span>
                Every over-the-air manifest is cryptographically verified with Ed25519 + per-file SHA-256 hashes,
                with automatic crash-safe rollback to the signed bundle.
              </span>
            </div>

            {/* ADVANCED CHANNEL / ROLLBACK CONTROLS */}
            <Show when={isTauriDesktop()}>
              <div class="update-adv-box">
                <button
                  type="button"
                  class="btn btn-xs btn-ghost"
                  onClick={() => setShowAdvanced((v) => !v)}
                >
                  {showAdvanced() ? 'Hide Advanced Settings' : 'Advanced Update Settings & Rollback'}
                </button>
                <Show when={showAdvanced()}>
                  <div class="update-adv-body">
                    <label class="field-label" for="sw-manifest-url">
                      Signed Manifest Endpoint
                    </label>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <input
                        id="sw-manifest-url"
                        type="text"
                        class="text-input"
                        style={{ flex: 1, 'font-family': 'var(--font-mono)', 'font-size': '0.74rem' }}
                        value={urlDraft()}
                        onInput={(e) => setUrlDraft(e.currentTarget.value)}
                        placeholder="https://scriptureworks.app/updates/manifest.json"
                      />
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={busy()}
                        onClick={() => void handleSaveEndpoint()}
                      >
                        Save
                      </button>
                    </div>
                    <div class="pane-meta">
                      Runtime protocol: <code>{s().protocolActive ? 'swapp:// (OTA-enabled)' : 'dev server'}</code>
                    </div>
                    <Show when={s().canRollback}>
                      <div style={{ display: 'flex', 'justify-content': 'space-between', 'align-items': 'center', 'margin-top': '6px' }}>
                        <span class="pane-meta">Revert all OTA UI and pack overlays to the signed app bundle.</span>
                        <button
                          type="button"
                          class="btn btn-xs"
                          disabled={busy()}
                          onClick={() => void handleRollback()}
                        >
                          <RotateCcw size={12} /> Revert to Bundled
                        </button>
                      </div>
                    </Show>
                  </div>
                </Show>
              </div>
            </Show>
          </div>
        )}
      </Show>
    </ModalDialog>
  );
}
