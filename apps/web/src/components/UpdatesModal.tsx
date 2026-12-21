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
  updateLabel,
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
      title="Versions and updates"
      subtitle={isTauriDesktop()
        ? 'The desktop app is what you installed. Its interface (UI) and study data can update separately, so the version numbers may differ.'
        : 'Reload the web app to apply a new version. No desktop installation is needed.'}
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
                      Update ready · <strong>{s().targetVersion ?? 'New version'}</strong>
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
                        ? isTauriDesktop() ? 'No updates available in the app' : 'Web app is up to date'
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
                    {updateLabel(s())}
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

              <Show when={isTauriDesktop() && s().status === 'ready'}>
                <div class="pane-meta">
                  {s().requiresAppReplacement
                    ? 'Restart to replace the installed desktop app.'
                    : `Restart to apply this update. The desktop app stays at v${s().currentNativeVersion}.`}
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
                      void dismissUpdateBanner(s()).then((next) => {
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
            <Show when={isTauriDesktop()} fallback={
              <StatTile label="Web app" value={`v${s().currentUiVersion}`} />
            }>
              <div class="stat-grid">
                <StatTile label="Desktop app" value={`v${s().currentNativeVersion}`} />
                <StatTile
                  label={s().usingOtaUi ? 'Interface (updated)' : 'Interface (included)'}
                  value={`v${s().currentUiVersion}`}
                />
                <StatTile label="Updated study packs" value={s().otaPackCount} />
              </div>
              <div class="update-trust-row">
                <ShieldCheck size={14} />
                <span>ScriptureWorks verifies signed updates before applying them.</span>
              </div>
            </Show>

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
