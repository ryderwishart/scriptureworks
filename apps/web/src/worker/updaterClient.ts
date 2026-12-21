import type { UpdateStatus } from '../types';
import { isTauriDesktop } from './client';

declare const __SW_APP_VERSION__: string | undefined;

const WEB_APP_VERSION =
  typeof __SW_APP_VERSION__ !== 'undefined' && __SW_APP_VERSION__ ? __SW_APP_VERSION__ : '0.1.0';
const DEFAULT_MANIFEST_URL = 'https://scriptureworks.app/updates/manifest.json';
const IGNORED_VER_KEY = 'sw-ignored-update-version-v1';
const LIVE_POLL_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes
const FOCUS_THROTTLE_MS = 45 * 1000; // 45 seconds

let webState: UpdateStatus = {
  status: 'idle',
  kind: null,
  currentNativeVersion: WEB_APP_VERSION,
  currentUiVersion: WEB_APP_VERSION,
  usingOtaUi: false,
  otaPackCount: 0,
  targetVersion: null,
  changedPacks: [],
  notes: null,
  publishedAt: null,
  downloadedBytes: 0,
  totalBytes: 0,
  progressPct: 0,
  detail: null,
  error: null,
  requiresAppReplacement: false,
  dismissed: false,
  lastCheckedAt: null,
  manifestUrl: DEFAULT_MANIFEST_URL,
  canRollback: false,
  protocolActive: false,
};

const webListeners = new Set<(s: UpdateStatus) => void>();

export function getIgnoredUpdateVersion(): string | null {
  try {
    return localStorage.getItem(IGNORED_VER_KEY) || null;
  } catch {
    return null;
  }
}

export function setIgnoredUpdateVersion(version: string | null): void {
  try {
    if (version) localStorage.setItem(IGNORED_VER_KEY, version.trim());
    else localStorage.removeItem(IGNORED_VER_KEY);
  } catch {}
}

export function updateLabel(state: UpdateStatus): string {
  switch (state.kind) {
    case 'native': return 'Desktop app';
    case 'ota-ui': return 'Interface';
    case 'ota-packs': return 'Study data';
    case 'ota-bundle': return 'Interface and study data';
    case 'web': return 'Web app';
    default: return 'Software';
  }
}

// A desktop installer and an interface update can share a version number.
function ignoreKey(state: UpdateStatus): string | null {
  const version = state.targetVersion?.trim();
  if (!version) return null;
  return state.kind === 'native' ? `desktop:${version}` : version;
}

export function isUpdateIgnored(st: UpdateStatus | null): boolean {
  if (!st || st.status !== 'ready') return false;
  if (st.dismissed) return true;
  const target = ignoreKey(st);
  const ignored = getIgnoredUpdateVersion();
  return Boolean(target && ignored && target === ignored);
}

function applyIgnoreMask(st: UpdateStatus): UpdateStatus {
  if (st.status === 'ready' && !st.dismissed && isUpdateIgnored(st)) {
    return { ...st, dismissed: true };
  }
  return st;
}

function emitWebState(patch: Partial<UpdateStatus>): UpdateStatus {
  webState = { ...webState, ...patch };
  for (const fn of webListeners) {
    fn(webState);
  }
  return webState;
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export async function getUpdateState(): Promise<UpdateStatus> {
  if (isTauriDesktop()) {
    const st = await tauriInvoke<UpdateStatus>('update_get_state');
    return applyIgnoreMask(st);
  }
  return applyIgnoreMask(webState);
}

export async function subscribeUpdateState(
  handler: (state: UpdateStatus) => void
): Promise<() => void> {
  if (isTauriDesktop()) {
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<UpdateStatus>('sw://update-state', (ev) => {
      handler(applyIgnoreMask(ev.payload));
    });
    return unlisten;
  }
  webListeners.add(handler);
  return () => {
    webListeners.delete(handler);
  };
}

function compareSemverGt(a: string, b: string): boolean {
  const pa = a.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const av = pa[i] ?? 0;
    const bv = pb[i] ?? 0;
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return false;
}

export async function checkForUpdates(manual = true): Promise<UpdateStatus> {
  if (manual) {
    setIgnoredUpdateVersion(null);
  }
  if (isTauriDesktop()) {
    const st = await tauriInvoke<UpdateStatus>('update_check', { manual });
    return manual ? st : applyIgnoreMask(st);
  }
  // Web PWA immediate version check against same-origin /updates/manifest.json
  if (manual) {
    emitWebState({ status: 'checking', error: null, detail: 'Checking for updates…', dismissed: false });
  }
  try {
    const res = await fetch(`/updates/manifest.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const manifest = (await res.json()) as {
      ui?: { version?: string; notes?: string };
      notes?: string;
      publishedAt?: string;
    };
    const remoteVer = manifest.ui?.version?.trim();
    const now = Date.now();
    if (remoteVer && compareSemverGt(remoteVer, WEB_APP_VERSION)) {
      const targetTag = `v${remoteVer.replace(/^v/, '')}`;
      const ignored = !manual && getIgnoredUpdateVersion() === targetTag;
      return emitWebState({
        status: 'ready',
        kind: 'web',
        targetVersion: targetTag,
        notes: manifest.ui?.notes || manifest.notes || null,
        publishedAt: manifest.publishedAt || null,
        progressPct: 100,
        lastCheckedAt: now,
        detail: `${targetTag} available · Reload to update`,
        error: null,
        dismissed: ignored,
      });
    }
    return emitWebState({
      status: manual ? 'up_to_date' : 'idle',
      lastCheckedAt: now,
      detail: manual ? 'ScriptureWorks Web is up to date' : null,
      error: null,
    });
  } catch (err) {
    if (!manual) return webState;
    const msg = err instanceof Error ? err.message : String(err);
    return emitWebState({
      status: 'error',
      error: `Could not check web updates (${msg})`,
      detail: null,
    });
  }
}

export function startLiveUpdateMonitor(onState: (st: UpdateStatus) => void): () => void {
  let lastTriggerAt = 0;

  const trigger = (force = false) => {
    const now = Date.now();
    if (!force && now - lastTriggerAt < FOCUS_THROTTLE_MS) return;
    lastTriggerAt = now;
    void checkForUpdates(false)
      .then((st) => onState(applyIgnoreMask(st)))
      .catch(() => {});
  };

  // Immediate check shortly after boot so live updates arrive right away
  const bootTimer = window.setTimeout(() => trigger(true), 1200);
  const pollTimer = window.setInterval(() => trigger(true), LIVE_POLL_INTERVAL_MS);

  const onFocus = () => trigger(false);
  const onVisible = () => {
    if (document.visibilityState === 'visible') trigger(false);
  };
  const onOnline = () => trigger(true);

  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);

  return () => {
    window.clearTimeout(bootTimer);
    window.clearInterval(pollTimer);
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onOnline);
  };
}

export async function applyUpdateAndRestart(): Promise<void> {
  setIgnoredUpdateVersion(null);
  if (isTauriDesktop()) {
    await tauriInvoke<void>('update_apply_and_restart');
    return;
  }
  // Clear cached HTML shell & ping Service Worker so reload picks up the latest build immediately
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith('scriptureworks-shell-')).map((k) => caches.delete(k))
      );
    }
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      await reg?.update();
    }
  } catch {}
  window.location.reload();
}

export async function dismissUpdateBanner(state: UpdateStatus): Promise<UpdateStatus> {
  setIgnoredUpdateVersion(ignoreKey(state));
  if (isTauriDesktop()) {
    const st = await tauriInvoke<UpdateStatus>('update_dismiss');
    return { ...st, dismissed: true };
  }
  return emitWebState({ dismissed: true });
}

export async function confirmOtaBoot(): Promise<UpdateStatus | null> {
  if (!isTauriDesktop()) return null;
  try {
    return await tauriInvoke<UpdateStatus>('ota_confirm_boot');
  } catch {
    return null;
  }
}

export async function rollbackOtaToBundled(): Promise<void> {
  if (!isTauriDesktop()) return;
  await tauriInvoke<void>('update_rollback_ota');
}

export async function setManifestUrlOverride(url: string | null): Promise<UpdateStatus> {
  if (isTauriDesktop()) {
    return tauriInvoke<UpdateStatus>('update_set_manifest_url', { url });
  }
  return emitWebState({ manifestUrl: url || DEFAULT_MANIFEST_URL });
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
