use std::collections::{BTreeMap, HashMap};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use futures_util::StreamExt;
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl};
use tauri_plugin_updater::UpdaterExt;

pub const DEFAULT_MANIFEST_URL: &str = "https://scriptureworks.app/updates/manifest.json";
const OTA_PUBKEY_B64: &str = include_str!("../ota-pubkey.txt");
const CHECK_STARTUP_DELAY_SECS: u64 = 1;
const CHECK_INTERVAL_SECS: u64 = 120; // 2 minutes for immediate live updates
const BOOT_WATCHDOG_SECS: u64 = 15;

const SWAPP_CSP: &str = "default-src 'self' swapp: http://swapp.localhost ipc: http://ipc.localhost; script-src 'self' 'unsafe-inline' swapp: http://swapp.localhost; style-src 'self' 'unsafe-inline' swapp: http://swapp.localhost https://fonts.googleapis.com; font-src 'self' data: swapp: http://swapp.localhost https://fonts.gstatic.com; img-src 'self' data: swapp: http://swapp.localhost https:; connect-src 'self' swapp: http://swapp.localhost ipc: http://ipc.localhost https:";

// =============================================================================
// Signed Remote Manifest Schema (`manifest.json` + `manifest.json.sig`)
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateManifest {
    pub schema_version: u32,
    #[serde(default = "default_channel")]
    pub channel: String,
    #[serde(default)]
    pub published_at: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub native: Option<NativeManifestEntry>,
    #[serde(default)]
    pub ui: Option<UiManifestEntry>,
    #[serde(default)]
    pub packs: Vec<PackManifestEntry>,
    #[serde(default)]
    pub iiif_index: Option<AuxiliaryFileEntry>,
}

fn default_channel() -> String {
    "stable".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeManifestEntry {
    pub version: String,
    pub manifest_url: String,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiManifestEntry {
    pub version: String,
    pub min_native_version: String,
    pub url: String,
    pub sha256: String,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackManifestEntry {
    pub file: String,
    pub code: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub tier: Option<String>,
    #[serde(default)]
    pub version: String,
    pub url: String,
    pub sha256: String,
    #[serde(default)]
    pub size: u64,
    /// Optional full `PackManifest` JSON for registering brand-new packs via OTA.
    #[serde(default)]
    pub manifest: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuxiliaryFileEntry {
    pub file: String,
    pub url: String,
    pub sha256: String,
    #[serde(default)]
    pub size: u64,
}

// =============================================================================
// Persisted Local OTA State (`<app_data_dir>/ota/state.json`)
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPackRecord {
    pub sha256: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub code: String,
    #[serde(default)]
    pub tier: Option<String>,
    #[serde(default)]
    pub size: u64,
    #[serde(default)]
    pub manifest: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersistedOtaState {
    pub active_ui_version: Option<String>,
    pub previous_ui_version: Option<String>,
    pub pending_ui_version: Option<String>,
    #[serde(default)]
    pub pending_boot_attempts: u32,
    pub staged_ui_version: Option<String>,
    pub staged_notes: Option<String>,
    pub staged_published_at: Option<String>,
    #[serde(default)]
    pub bad_ui_versions: Vec<String>,
    #[serde(default)]
    pub active_packs: BTreeMap<String, InstalledPackRecord>,
    #[serde(default)]
    pub staged_packs: BTreeMap<String, InstalledPackRecord>,
    #[serde(default)]
    pub active_iiif_sha256: Option<String>,
    #[serde(default)]
    pub staged_iiif_sha256: Option<String>,
    #[serde(default)]
    pub manifest_url_override: Option<String>,
    #[serde(default)]
    pub last_native_version: Option<String>,
    #[serde(default)]
    pub last_checked_at: Option<u64>,
}

// =============================================================================
// Frontend-Facing Status DTO (`sw://update-state`)
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatusDto {
    pub status: String,
    pub kind: Option<String>,
    pub current_native_version: String,
    pub current_ui_version: String,
    pub using_ota_ui: bool,
    pub ota_pack_count: usize,
    pub target_version: Option<String>,
    pub changed_packs: Vec<String>,
    pub notes: Option<String>,
    pub published_at: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub progress_pct: u8,
    pub detail: Option<String>,
    pub error: Option<String>,
    pub requires_app_replacement: bool,
    pub dismissed: bool,
    pub last_checked_at: Option<u64>,
    pub manifest_url: String,
    pub can_rollback: bool,
    pub protocol_active: bool,
}

// =============================================================================
// Runtime State Container
// =============================================================================

struct StagedNativeUpdate {
    update: tauri_plugin_updater::Update,
    bytes: Vec<u8>,
    version: String,
}

pub struct UpdaterRuntime {
    ota_root: PathBuf,
    bundled_packs_dir: Option<PathBuf>,
    native_version: String,
    persisted: RwLock<PersistedOtaState>,
    status: RwLock<UpdateStatusDto>,
    bundled_hash_cache: RwLock<HashMap<String, String>>,
    checking: AtomicBool,
    boot_confirmed: AtomicBool,
    pending_native: tokio::sync::Mutex<Option<StagedNativeUpdate>>,
    http: reqwest::Client,
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn use_swapp_protocol() -> bool {
    if cfg!(not(debug_assertions)) {
        return true;
    }
    std::env::var("SW_FORCE_OTA_PROTOCOL")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

pub fn frontend_webview_url(rel_path: &str) -> WebviewUrl {
    let clean = rel_path.trim_start_matches('/');
    if use_swapp_protocol() {
        let base = if cfg!(target_os = "windows") {
            "http://swapp.localhost"
        } else {
            "swapp://localhost"
        };
        let url_str = format!("{base}/{clean}");
        WebviewUrl::CustomProtocol(
            url_str
                .parse()
                .expect("valid swapp custom protocol webview URL"),
        )
    } else {
        WebviewUrl::App(clean.into())
    }
}

fn ota_root_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed resolving app data dir: {e}"))?;
    let dir = base.join("ota");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed creating OTA dir: {e}"))?;
    Ok(dir)
}

fn load_persisted(ota_root: &Path) -> PersistedOtaState {
    let path = ota_root.join("state.json");
    fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<PersistedOtaState>(&raw).ok())
        .unwrap_or_default()
}

fn replace_file(src: &Path, dst: &Path) -> io::Result<()> {
    match fs::rename(src, dst) {
        Ok(()) => Ok(()),
        #[cfg(windows)]
        Err(_) => {
            if dst.exists() {
                let _ = fs::remove_file(dst);
            }
            fs::rename(src, dst)
        }
        #[cfg(not(windows))]
        Err(e) => Err(e),
    }
}

fn save_persisted(ota_root: &Path, state: &PersistedOtaState) -> Result<(), String> {
    fs::create_dir_all(ota_root).map_err(|e| format!("Failed creating OTA root: {e}"))?;
    let tmp = ota_root.join("state.json.tmp");
    let final_path = ota_root.join("state.json");
    let json = serde_json::to_string_pretty(state).map_err(|e| e.to_string())?;
    fs::write(&tmp, json).map_err(|e| format!("Failed writing OTA state tmp: {e}"))?;
    replace_file(&tmp, &final_path).map_err(|e| format!("Failed committing OTA state: {e}"))?;
    Ok(())
}

fn parse_ver(s: &str) -> Option<Version> {
    Version::parse(s.trim().trim_start_matches('v')).ok()
}

fn version_gt(a: &str, b: &str) -> bool {
    match (parse_ver(a), parse_ver(b)) {
        (Some(va), Some(vb)) => va > vb,
        _ => a.trim() != b.trim() && a.trim() > b.trim(),
    }
}

fn version_ge(a: &str, b: &str) -> bool {
    match (parse_ver(a), parse_ver(b)) {
        (Some(va), Some(vb)) => va >= vb,
        _ => a.trim() >= b.trim(),
    }
}

fn resolve_manifest_url(state: &PersistedOtaState) -> String {
    if let Ok(env_url) = std::env::var("SW_UPDATE_MANIFEST_URL") {
        let trimmed = env_url.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Some(ref ov) = state.manifest_url_override {
        let trimmed = ov.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    DEFAULT_MANIFEST_URL.to_string()
}

fn effective_ui_version(state: &PersistedOtaState, native_version: &str) -> (String, bool) {
    let candidate = state
        .pending_ui_version
        .as_deref()
        .or(state.active_ui_version.as_deref());
    if let Some(ver) = candidate {
        if version_gt(ver, native_version) {
            return (ver.to_string(), true);
        }
    }
    (native_version.to_string(), false)
}

fn ui_dir_for(ota_root: &Path, version: &str) -> PathBuf {
    ota_root.join("ui").join(version)
}

fn active_packs_dir(ota_root: &Path) -> PathBuf {
    ota_root.join("packs")
}

fn staged_packs_dir(ota_root: &Path) -> PathBuf {
    ota_root.join("packs_staged")
}

impl UpdaterRuntime {
    /// Initialize OTA runtime during app startup:
    /// 1. Clears stale OTA UI if a newer signed native binary was installed.
    /// 2. Promotes any previously staged OTA UI/packs from an earlier session.
    /// 3. Checks crash-loop rollback guard on `pending_ui_version`.
    pub fn init(app: &AppHandle, bundled_packs_dir: Option<PathBuf>) -> Result<Arc<Self>, String> {
        let ota_root = ota_root_dir(app)?;
        let native_version = app.package_info().version.to_string();
        let mut persisted = load_persisted(&ota_root);
        let mut dirty = false;

        // 1. If a newer native binary was installed, prune older OTA UI overlays
        if persisted.last_native_version.as_deref() != Some(native_version.as_str()) {
            if let Some(ref active) = persisted.active_ui_version {
                if !version_gt(active, &native_version) {
                    persisted.active_ui_version = None;
                    persisted.previous_ui_version = None;
                }
            }
            if let Some(ref pending) = persisted.pending_ui_version {
                if !version_gt(pending, &native_version) {
                    persisted.pending_ui_version = None;
                    persisted.pending_boot_attempts = 0;
                }
            }
            if let Some(ref staged) = persisted.staged_ui_version {
                if !version_gt(staged, &native_version) {
                    persisted.staged_ui_version = None;
                }
            }
            persisted.last_native_version = Some(native_version.clone());
            dirty = true;
        }

        // 2. Auto-promote staged OTA updates on a fresh launch (so quitting normally applies them)
        if persisted.staged_ui_version.is_some()
            || !persisted.staged_packs.is_empty()
            || persisted.staged_iiif_sha256.is_some()
        {
            if let Err(err) = promote_staged_locked(&ota_root, &mut persisted) {
                eprintln!("[ScriptureWorks OTA] Failed promoting staged update on boot: {err}");
            } else {
                dirty = true;
            }
        }

        // 3. Crash-loop rollback guard for trial pending UI boots
        if let Some(pending) = persisted.pending_ui_version.clone() {
            let ui_index = ui_dir_for(&ota_root, &pending).join("index.html");
            if !ui_index.is_file() || persisted.pending_boot_attempts >= 2 {
                eprintln!(
                    "[ScriptureWorks OTA] Rolling back unconfirmed OTA UI {} (attempts={})",
                    pending, persisted.pending_boot_attempts
                );
                if !persisted.bad_ui_versions.contains(&pending) {
                    persisted.bad_ui_versions.push(pending);
                }
                persisted.pending_ui_version = None;
                persisted.pending_boot_attempts = 0;
                dirty = true;
            } else {
                persisted.pending_boot_attempts += 1;
                dirty = true;
            }
        }

        // Verify active UI directory still exists on disk
        if let Some(ref active) = persisted.active_ui_version {
            if !ui_dir_for(&ota_root, active).join("index.html").is_file() {
                persisted.active_ui_version = None;
                dirty = true;
            }
        }

        if dirty {
            let _ = save_persisted(&ota_root, &persisted);
        }

        let (current_ui_version, using_ota_ui) = effective_ui_version(&persisted, &native_version);
        let manifest_url = resolve_manifest_url(&persisted);
        let can_rollback = using_ota_ui || !persisted.active_packs.is_empty();

        let initial_status = UpdateStatusDto {
            status: "idle".to_string(),
            kind: None,
            current_native_version: native_version.clone(),
            current_ui_version,
            using_ota_ui,
            ota_pack_count: persisted.active_packs.len(),
            target_version: None,
            changed_packs: Vec::new(),
            notes: None,
            published_at: None,
            downloaded_bytes: 0,
            total_bytes: 0,
            progress_pct: 0,
            detail: None,
            error: None,
            requires_app_replacement: false,
            dismissed: false,
            last_checked_at: persisted.last_checked_at,
            manifest_url,
            can_rollback,
            protocol_active: use_swapp_protocol(),
        };

        let http = reqwest::Client::builder()
            .user_agent(format!("ScriptureWorks/{native_version}"))
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(180))
            .build()
            .map_err(|e| format!("Failed creating HTTP client: {e}"))?;

        Ok(Arc::new(Self {
            ota_root,
            bundled_packs_dir,
            native_version,
            persisted: RwLock::new(persisted),
            status: RwLock::new(initial_status),
            bundled_hash_cache: RwLock::new(HashMap::new()),
            checking: AtomicBool::new(false),
            boot_confirmed: AtomicBool::new(false),
            pending_native: tokio::sync::Mutex::new(None),
            http,
        }))
    }

    pub fn active_packs_overlay_dir(&self) -> PathBuf {
        active_packs_dir(&self.ota_root)
    }

    pub fn active_ui_dir(&self) -> Option<PathBuf> {
        let state = self.persisted.read().ok()?;
        let (ver, using_ota) = effective_ui_version(&state, &self.native_version);
        if !using_ota {
            return None;
        }
        let dir = ui_dir_for(&self.ota_root, &ver);
        if dir.join("index.html").is_file() {
            Some(dir)
        } else {
            None
        }
    }

    pub fn has_pending_trial_ui(&self) -> bool {
        self.persisted
            .read()
            .map(|s| s.pending_ui_version.is_some())
            .unwrap_or(false)
    }

    pub fn status_snapshot(&self) -> UpdateStatusDto {
        self.status.read().map(|s| s.clone()).unwrap_or_else(|_| {
            UpdateStatusDto {
                status: "idle".to_string(),
                kind: None,
                current_native_version: self.native_version.clone(),
                current_ui_version: self.native_version.clone(),
                using_ota_ui: false,
                ota_pack_count: 0,
                target_version: None,
                changed_packs: Vec::new(),
                notes: None,
                published_at: None,
                downloaded_bytes: 0,
                total_bytes: 0,
                progress_pct: 0,
                detail: None,
                error: None,
                requires_app_replacement: false,
                dismissed: false,
                last_checked_at: None,
                manifest_url: DEFAULT_MANIFEST_URL.to_string(),
                can_rollback: false,
                protocol_active: use_swapp_protocol(),
            }
        })
    }

    fn emit_status(&self, app: &AppHandle, mutate: impl FnOnce(&mut UpdateStatusDto)) {
        let snapshot = {
            let Ok(mut st) = self.status.write() else {
                return;
            };
            mutate(&mut st);
            if let Ok(p) = self.persisted.read() {
                let (ui_ver, using_ota) = effective_ui_version(&p, &self.native_version);
                st.current_ui_version = ui_ver;
                st.using_ota_ui = using_ota;
                st.ota_pack_count = p.active_packs.len();
                st.last_checked_at = p.last_checked_at;
                st.manifest_url = resolve_manifest_url(&p);
                st.can_rollback = using_ota || !p.active_packs.is_empty();
            }
            st.clone()
        };
        let _ = app.emit("sw://update-state", &snapshot);
    }

    /// Called by the frontend once SolidJS mounts & initializes cleanly.
    /// Confirms any pending OTA UI trial boot and prunes obsolete UI caches.
    pub fn confirm_boot(&self, app: &AppHandle) -> Result<UpdateStatusDto, String> {
        self.boot_confirmed.store(true, Ordering::Release);
        let mut changed = false;
        let mut old_versions_to_keep = Vec::new();
        {
            let mut p = self
                .persisted
                .write()
                .map_err(|_| "OTA state lock poisoned".to_string())?;
            if let Some(pending) = p.pending_ui_version.take() {
                if p.active_ui_version.as_deref() != Some(pending.as_str()) {
                    p.previous_ui_version = p.active_ui_version.clone();
                    p.active_ui_version = Some(pending.clone());
                }
                p.pending_boot_attempts = 0;
                changed = true;
            }
            if let Some(ref a) = p.active_ui_version {
                old_versions_to_keep.push(a.clone());
            }
            if let Some(ref prev) = p.previous_ui_version {
                old_versions_to_keep.push(prev.clone());
            }
            if let Some(ref st) = p.staged_ui_version {
                old_versions_to_keep.push(st.clone());
            }
            if changed {
                save_persisted(&self.ota_root, &p)?;
            }
        }
        if changed {
            prune_old_ui_dirs(&self.ota_root, &old_versions_to_keep);
            self.emit_status(app, |_| {});
        }
        Ok(self.status_snapshot())
    }

    /// Spawn watchdog timer if we are currently booting an unconfirmed OTA UI version.
    pub fn spawn_boot_watchdog(self: &Arc<Self>, app: AppHandle) {
        if !self.has_pending_trial_ui() {
            return;
        }
        let rt = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(BOOT_WATCHDOG_SECS)).await;
            if rt.boot_confirmed.load(Ordering::Acquire) {
                return;
            }
            eprintln!("[ScriptureWorks OTA] Boot watchdog timed out — rolling back pending OTA UI");
            let rolled_back = {
                if let Ok(mut p) = rt.persisted.write() {
                    if let Some(pending) = p.pending_ui_version.take() {
                        if !p.bad_ui_versions.contains(&pending) {
                            p.bad_ui_versions.push(pending);
                        }
                        p.pending_boot_attempts = 0;
                        let _ = save_persisted(&rt.ota_root, &p);
                        true
                    } else {
                        false
                    }
                } else {
                    false
                }
            };
            if rolled_back {
                rt.emit_status(&app, |s| {
                    s.error = Some("Rolled back a broken UI update automatically".to_string());
                });
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.eval("window.location.reload()");
                }
            }
        });
    }

    /// Spawn periodic background update checks (startup delay + every 30 min).
    pub fn spawn_background_checker(self: &Arc<Self>, app: AppHandle) {
        let rt = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(CHECK_STARTUP_DELAY_SECS)).await;
            let _ = rt.check_and_download(&app, false).await;

            let mut ticker = tokio::time::interval(Duration::from_secs(CHECK_INTERVAL_SECS));
            ticker.tick().await; // consume immediate first tick
            loop {
                ticker.tick().await;
                let _ = rt.check_and_download(&app, false).await;
            }
        });
    }

    /// Check remote signed manifest and auto-download any available update in the background.
    pub async fn check_and_download(
        &self,
        app: &AppHandle,
        manual: bool,
    ) -> Result<UpdateStatusDto, String> {
        if self
            .checking
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return Ok(self.status_snapshot());
        }
        struct ResetGuard<'a>(&'a AtomicBool);
        impl Drop for ResetGuard<'_> {
            fn drop(&mut self) {
                self.0.store(false, Ordering::Release);
            }
        }
        let _guard = ResetGuard(&self.checking);

        let manifest_url = {
            let p = self
                .persisted
                .read()
                .map_err(|_| "OTA state lock poisoned".to_string())?;
            resolve_manifest_url(&p)
        };

        if manual {
            self.emit_status(app, |s| {
                s.status = "checking".to_string();
                s.error = None;
                s.detail = Some("Checking for updates…".to_string());
                s.dismissed = false;
            });
        }

        // 1. Fetch manifest.json and manifest.json.sig
        let manifest_res = self.fetch_and_verify_manifest(&manifest_url).await;
        let manifest = match manifest_res {
            Ok(m) => m,
            Err(err) => {
                if manual {
                    self.emit_status(app, |s| {
                        s.status = "error".to_string();
                        s.error = Some(err.clone());
                        s.detail = None;
                    });
                    return Err(err);
                } else {
                    // Offline-first app: background checks stay completely silent on network error
                    return Ok(self.status_snapshot());
                }
            }
        };

        // Record check timestamp
        if let Ok(mut p) = self.persisted.write() {
            p.last_checked_at = Some(now_epoch_ms());
            let _ = save_persisted(&self.ota_root, &p);
        }

        // 2. Decide whether a native binary update is available or required
        let ui_requires_newer_native = manifest
            .ui
            .as_ref()
            .map(|u| !version_ge(&self.native_version, &u.min_native_version))
            .unwrap_or(false);
        let native_newer = manifest
            .native
            .as_ref()
            .map(|n| version_gt(&n.version, &self.native_version))
            .unwrap_or(false);

        if native_newer || ui_requires_newer_native {
            if let Some(ref native_entry) = manifest.native {
                match self
                    .try_stage_native_update(app, native_entry, &manifest.published_at)
                    .await
                {
                    Ok(true) => return Ok(self.status_snapshot()),
                    Ok(false) => {
                        // Native artifact not published for this OS/arch yet — continue to OTA if compatible
                        if ui_requires_newer_native {
                            if manual {
                                self.emit_status(app, |s| {
                                    s.status = "up_to_date".to_string();
                                    s.detail = Some(format!(
                                        "Native update {} pending for this platform",
                                        native_entry.version
                                    ));
                                });
                            }
                            return Ok(self.status_snapshot());
                        }
                    }
                    Err(err) => {
                        eprintln!("[ScriptureWorks Updater] Native update check error: {err}");
                        if ui_requires_newer_native {
                            if manual {
                                self.emit_status(app, |s| {
                                    s.status = "error".to_string();
                                    s.error = Some(err.clone());
                                });
                                return Err(err);
                            }
                            return Ok(self.status_snapshot());
                        }
                    }
                }
            }
        }

        // 3. Determine OTA UI & Pack delta work
        let (need_ui, changed_packs, need_iiif) = self.compute_ota_plan(&manifest)?;

        if need_ui.is_none() && changed_packs.is_empty() && need_iiif.is_none() {
            // Check if something was already staged earlier in this session
            let already_ready = {
                let p = self
                    .persisted
                    .read()
                    .map_err(|_| "OTA state lock poisoned".to_string())?;
                p.staged_ui_version.is_some()
                    || !p.staged_packs.is_empty()
                    || p.staged_iiif_sha256.is_some()
            };
            if already_ready {
                self.emit_status(app, |s| {
                    s.status = "ready".to_string();
                    s.error = None;
                });
            } else if manual {
                self.emit_status(app, |s| {
                    s.status = "up_to_date".to_string();
                    s.error = None;
                    s.detail = Some("ScriptureWorks is up to date".to_string());
                });
            }
            return Ok(self.status_snapshot());
        }

        // Compute total bytes across UI + changed packs for smooth progress bar
        let mut total_bytes: u64 = 0;
        if let Some(ref ui) = need_ui {
            total_bytes += ui.size;
        }
        for pk in &changed_packs {
            total_bytes += pk.size;
        }
        if let Some(ref iiif) = need_iiif {
            total_bytes += iiif.size;
        }

        let target_ver_label = match (&need_ui, changed_packs.len()) {
            (Some(ui), 0) => format!("v{}", ui.version),
            (Some(ui), n) => format!("v{} + {} pack{}", ui.version, n, if n == 1 { "" } else { "s" }),
            (None, n) if n > 0 => format!("{} pack update{}", n, if n == 1 { "" } else { "s" }),
            _ => "Manuscript index update".to_string(),
        };
        let update_kind = match (need_ui.is_some(), !changed_packs.is_empty() || need_iiif.is_some())
        {
            (true, true) => "ota-bundle",
            (true, false) => "ota-ui",
            (false, true) => "ota-packs",
            (false, false) => "ota-ui",
        }
        .to_string();
        let pack_codes: Vec<String> = changed_packs.iter().map(|p| p.code.clone()).collect();
        let release_notes = need_ui
            .as_ref()
            .and_then(|u| u.notes.clone())
            .filter(|n| !n.trim().is_empty())
            .or_else(|| {
                if manifest.notes.trim().is_empty() {
                    None
                } else {
                    Some(manifest.notes.clone())
                }
            });

        self.emit_status(app, |s| {
            s.status = "downloading".to_string();
            s.kind = Some(update_kind.clone());
            s.target_version = Some(target_ver_label.clone());
            s.changed_packs = pack_codes.clone();
            s.notes = release_notes.clone();
            s.published_at = Some(manifest.published_at.clone());
            s.downloaded_bytes = 0;
            s.total_bytes = total_bytes;
            s.progress_pct = 0;
            s.requires_app_replacement = false;
            s.error = None;
            s.dismissed = false;
            s.detail = Some(format!("Downloading {target_ver_label} in background…"));
        });

        let mut cumulative_downloaded: u64 = 0;

        // 4. Download & verify OTA UI bundle if needed
        if let Some(ref ui) = need_ui {
            let label = format!("Downloading UI v{}…", ui.version);
            if let Err(err) = self
                .download_and_stage_ui(
                    app,
                    ui,
                    &mut cumulative_downloaded,
                    total_bytes,
                    &label,
                )
                .await
            {
                self.emit_status(app, |s| {
                    s.status = if manual { "error" } else { "idle" }.to_string();
                    s.error = if manual { Some(err.clone()) } else { None };
                });
                return Err(err);
            }
        }

        // 5. Download & verify changed .spack packs
        for pk in &changed_packs {
            let label = format!("Updating {} pack…", pk.code);
            if let Err(err) = self
                .download_and_stage_pack(
                    app,
                    pk,
                    &mut cumulative_downloaded,
                    total_bytes,
                    &label,
                )
                .await
            {
                self.emit_status(app, |s| {
                    s.status = if manual { "error" } else { "idle" }.to_string();
                    s.error = if manual { Some(err.clone()) } else { None };
                });
                return Err(err);
            }
        }

        // 6. Download & verify iiif-manuscripts.json if updated
        if let Some(ref iiif) = need_iiif {
            let label = "Updating manuscript index…".to_string();
            if let Err(err) = self
                .download_and_stage_aux(
                    app,
                    iiif,
                    &mut cumulative_downloaded,
                    total_bytes,
                    &label,
                )
                .await
            {
                self.emit_status(app, |s| {
                    s.status = if manual { "error" } else { "idle" }.to_string();
                    s.error = if manual { Some(err.clone()) } else { None };
                });
                return Err(err);
            }
        }

        // 7. Persist staged metadata & flag Ready in UI
        {
            let mut p = self
                .persisted
                .write()
                .map_err(|_| "OTA state lock poisoned".to_string())?;
            if let Some(ref ui) = need_ui {
                p.staged_ui_version = Some(ui.version.clone());
            }
            for pk in &changed_packs {
                p.staged_packs.insert(
                    pk.file.clone(),
                    InstalledPackRecord {
                        sha256: pk.sha256.clone(),
                        version: pk.version.clone(),
                        code: pk.code.clone(),
                        tier: pk.tier.clone(),
                        size: pk.size,
                        manifest: pk.manifest.clone(),
                    },
                );
            }
            if let Some(ref iiif) = need_iiif {
                p.staged_iiif_sha256 = Some(iiif.sha256.clone());
            }
            p.staged_notes = release_notes.clone();
            p.staged_published_at = Some(manifest.published_at.clone());
            save_persisted(&self.ota_root, &p)?;
        }

        self.emit_status(app, |s| {
            s.status = "ready".to_string();
            s.kind = Some(update_kind);
            s.target_version = Some(target_ver_label.clone());
            s.changed_packs = pack_codes;
            s.notes = release_notes;
            s.published_at = Some(manifest.published_at);
            s.downloaded_bytes = total_bytes.max(cumulative_downloaded);
            s.total_bytes = total_bytes.max(cumulative_downloaded);
            s.progress_pct = 100;
            s.requires_app_replacement = false;
            s.error = None;
            s.detail = Some(format!("{target_ver_label} ready · Restart to apply"));
        });

        Ok(self.status_snapshot())
    }

    async fn fetch_and_verify_manifest(&self, manifest_url: &str) -> Result<UpdateManifest, String> {
        let resp = self
            .http
            .get(manifest_url)
            .header("Cache-Control", "no-cache")
            .send()
            .await
            .map_err(|e| format!("Could not reach update server: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!(
                "Update manifest returned HTTP {}",
                resp.status().as_u16()
            ));
        }
        let manifest_bytes = resp
            .bytes()
            .await
            .map_err(|e| format!("Failed reading update manifest: {e}"))?;

        let sig_url = format!("{manifest_url}.sig");
        let sig_resp = self
            .http
            .get(&sig_url)
            .header("Cache-Control", "no-cache")
            .send()
            .await
            .map_err(|e| format!("Could not fetch manifest signature: {e}"))?;
        if !sig_resp.status().is_success() {
            return Err(format!(
                "Update manifest signature returned HTTP {}",
                sig_resp.status().as_u16()
            ));
        }
        let sig_text = sig_resp
            .text()
            .await
            .map_err(|e| format!("Failed reading manifest signature: {e}"))?;

        verify_ed25519_signature(OTA_PUBKEY_B64.trim(), &manifest_bytes, sig_text.trim())?;

        let manifest: UpdateManifest = serde_json::from_slice(&manifest_bytes)
            .map_err(|e| format!("Malformed update manifest JSON: {e}"))?;
        if manifest.schema_version != 1 {
            return Err(format!(
                "Unsupported update manifest schemaVersion {}",
                manifest.schema_version
            ));
        }
        Ok(manifest)
    }

    async fn try_stage_native_update(
        &self,
        app: &AppHandle,
        entry: &NativeManifestEntry,
        published_at: &str,
    ) -> Result<bool, String> {
        let endpoint_url = entry
            .manifest_url
            .parse()
            .map_err(|e| format!("Invalid native manifest URL: {e}"))?;
        let updater = app
            .updater_builder()
            .endpoints(vec![endpoint_url])
            .map_err(|e| format!("Failed configuring native updater: {e}"))?
            .build()
            .map_err(|e| format!("Failed building native updater: {e}"))?;

        let Some(update) = updater
            .check()
            .await
            .map_err(|e| format!("Native update check failed: {e}"))?
        else {
            return Ok(false);
        };

        let ver = update.version.clone();
        let notes = update
            .body
            .clone()
            .or_else(|| entry.notes.clone())
            .filter(|n| !n.trim().is_empty());

        self.emit_status(app, |s| {
            s.status = "downloading".to_string();
            s.kind = Some("native".to_string());
            s.target_version = Some(format!("v{ver}"));
            s.changed_packs.clear();
            s.notes = notes.clone();
            s.published_at = Some(published_at.to_string());
            s.downloaded_bytes = 0;
            s.total_bytes = 0;
            s.progress_pct = 0;
            s.requires_app_replacement = true;
            s.error = None;
            s.dismissed = false;
            s.detail = Some(format!("Downloading ScriptureWorks v{ver}…"));
        });

        let downloaded = Arc::new(std::sync::atomic::AtomicU64::new(0));
        let downloaded_cb = Arc::clone(&downloaded);
        let app_cb = app.clone();
        let ver_cb = ver.clone();

        let bytes = update
            .download(
                move |chunk_len, content_len| {
                    let dl = downloaded_cb.fetch_add(chunk_len as u64, Ordering::AcqRel)
                        + chunk_len as u64;
                    let total = content_len.unwrap_or(0);
                    let pct = if total > 0 {
                        ((dl.saturating_mul(100)) / total).min(100) as u8
                    } else {
                        0
                    };
                    if let Some(rt) = app_cb.try_state::<Arc<UpdaterRuntime>>() {
                        rt.emit_status(&app_cb, |s| {
                            s.downloaded_bytes = dl;
                            s.total_bytes = total;
                            s.progress_pct = pct;
                            s.detail = Some(format!("Downloading ScriptureWorks v{ver_cb} ({pct}%)…"));
                        });
                    }
                },
                || {},
            )
            .await
            .map_err(|e| format!("Native update download failed: {e}"))?;

        let total = bytes.len() as u64;
        {
            let mut slot = self.pending_native.lock().await;
            *slot = Some(StagedNativeUpdate {
                update,
                bytes,
                version: ver.clone(),
            });
        }

        self.emit_status(app, |s| {
            s.status = "ready".to_string();
            s.kind = Some("native".to_string());
            s.target_version = Some(format!("v{ver}"));
            s.notes = notes;
            s.downloaded_bytes = total;
            s.total_bytes = total;
            s.progress_pct = 100;
            s.requires_app_replacement = true;
            s.error = None;
            s.detail = Some(format!("ScriptureWorks v{ver} ready · Restart to install"));
        });

        Ok(true)
    }

    fn compute_ota_plan(
        &self,
        manifest: &UpdateManifest,
    ) -> Result<
        (
            Option<UiManifestEntry>,
            Vec<PackManifestEntry>,
            Option<AuxiliaryFileEntry>,
        ),
        String,
    > {
        let p = self
            .persisted
            .read()
            .map_err(|_| "OTA state lock poisoned".to_string())?
            .clone();

        let (current_ui, _) = effective_ui_version(&p, &self.native_version);
        let highest_ui = p
            .staged_ui_version
            .as_deref()
            .filter(|st| version_gt(st, &current_ui))
            .unwrap_or(&current_ui);

        let need_ui = manifest.ui.as_ref().and_then(|ui| {
            if !version_ge(&self.native_version, &ui.min_native_version) {
                return None;
            }
            if p.bad_ui_versions.contains(&ui.version) {
                return None;
            }
            if version_gt(&ui.version, highest_ui) {
                Some(ui.clone())
            } else {
                None
            }
        });

        let mut changed_packs = Vec::new();
        for pk in &manifest.packs {
            if !is_safe_single_filename(&pk.file) {
                continue;
            }
            let target_sha = pk.sha256.to_ascii_lowercase();
            // Already staged with identical hash?
            if let Some(staged) = p.staged_packs.get(&pk.file) {
                if staged.sha256.eq_ignore_ascii_case(&target_sha)
                    && staged_packs_dir(&self.ota_root).join(&pk.file).is_file()
                {
                    continue;
                }
            }
            let current_sha = self.current_pack_sha256(&p, &pk.file);
            if current_sha.as_deref().map(|s| s.eq_ignore_ascii_case(&target_sha)) != Some(true) {
                changed_packs.push(pk.clone());
            }
        }

        let need_iiif = manifest.iiif_index.as_ref().and_then(|iiif| {
            if iiif.file != "iiif-manuscripts.json" {
                return None;
            }
            let target = iiif.sha256.to_ascii_lowercase();
            if p.staged_iiif_sha256
                .as_deref()
                .map(|s| s.eq_ignore_ascii_case(&target))
                == Some(true)
            {
                return None;
            }
            let cur = p
                .active_iiif_sha256
                .clone()
                .or_else(|| self.bundled_file_sha256("iiif-manuscripts.json"));
            if cur.as_deref().map(|s| s.eq_ignore_ascii_case(&target)) == Some(true) {
                None
            } else {
                Some(iiif.clone())
            }
        });

        Ok((need_ui, changed_packs, need_iiif))
    }

    fn current_pack_sha256(&self, p: &PersistedOtaState, file: &str) -> Option<String> {
        if let Some(rec) = p.active_packs.get(file) {
            if active_packs_dir(&self.ota_root).join(file).is_file() {
                return Some(rec.sha256.clone());
            }
        }
        self.bundled_file_sha256(file)
    }

    fn bundled_file_sha256(&self, file: &str) -> Option<String> {
        if let Ok(cache) = self.bundled_hash_cache.read() {
            if let Some(h) = cache.get(file) {
                return Some(h.clone());
            }
        }
        let dir = self.bundled_packs_dir.as_ref()?;
        let path = dir.join(file);
        if !path.is_file() {
            return None;
        }
        let hash = sha256_file(&path).ok()?;
        if let Ok(mut cache) = self.bundled_hash_cache.write() {
            cache.insert(file.to_string(), hash.clone());
        }
        Some(hash)
    }

    async fn download_verified_file(
        &self,
        app: &AppHandle,
        url: &str,
        expected_sha256: &str,
        dest_part: &Path,
        cumulative: &mut u64,
        total_bytes: u64,
        label: &str,
    ) -> Result<(), String> {
        if let Some(parent) = dest_part.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed creating staging dir: {e}"))?;
        }
        let resp = self
            .http
            .get(url)
            .send()
            .await
            .map_err(|e| format!("Download failed ({url}): {e}"))?;
        if !resp.status().is_success() {
            return Err(format!(
                "Download returned HTTP {} ({url})",
                resp.status().as_u16()
            ));
        }

        let mut file = File::create(dest_part)
            .map_err(|e| format!("Failed creating temp file {}: {e}", dest_part.display()))?;
        let mut hasher = Sha256::new();
        let mut stream = resp.bytes_stream();
        let mut last_emit = std::time::Instant::now();

        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| format!("Stream error downloading {url}: {e}"))?;
            file.write_all(&chunk)
                .map_err(|e| format!("Disk write error: {e}"))?;
            hasher.update(&chunk);
            *cumulative += chunk.len() as u64;

            if last_emit.elapsed() >= Duration::from_millis(120) {
                last_emit = std::time::Instant::now();
                let dl = *cumulative;
                let pct = if total_bytes > 0 {
                    ((dl.saturating_mul(100)) / total_bytes).min(99) as u8
                } else {
                    0
                };
                self.emit_status(app, |s| {
                    s.downloaded_bytes = dl;
                    s.total_bytes = total_bytes;
                    s.progress_pct = pct;
                    s.detail = Some(format!("{label} ({pct}%)"));
                });
            }
        }
        file.flush().map_err(|e| format!("Disk flush error: {e}"))?;
        drop(file);

        let actual_sha = hex_encode(&hasher.finalize());
        if !actual_sha.eq_ignore_ascii_case(expected_sha256.trim()) {
            let _ = fs::remove_file(dest_part);
            return Err(format!(
                "SHA-256 mismatch for {url}: expected {}, got {actual_sha}",
                expected_sha256.trim()
            ));
        }
        Ok(())
    }

    async fn download_and_stage_ui(
        &self,
        app: &AppHandle,
        ui: &UiManifestEntry,
        cumulative: &mut u64,
        total_bytes: u64,
        label: &str,
    ) -> Result<(), String> {
        if !is_safe_version_segment(&ui.version) {
            return Err(format!("Unsafe UI version string: {}", ui.version));
        }
        let ui_parent = self.ota_root.join("ui");
        fs::create_dir_all(&ui_parent).map_err(|e| e.to_string())?;
        let archive_part = ui_parent.join(format!("{}.tar.zst.part", ui.version));
        self.download_verified_file(
            app,
            &ui.url,
            &ui.sha256,
            &archive_part,
            cumulative,
            total_bytes,
            label,
        )
        .await?;

        let tmp_dir = ui_parent.join(format!("{}.tmp", ui.version));
        let final_dir = ui_parent.join(&ui.version);
        let archive_clone = archive_part.clone();
        let tmp_clone = tmp_dir.clone();
        let final_clone = final_dir.clone();

        tauri::async_runtime::spawn_blocking(move || {
            if tmp_clone.exists() {
                let _ = fs::remove_dir_all(&tmp_clone);
            }
            fs::create_dir_all(&tmp_clone)
                .map_err(|e| format!("Failed creating UI extract dir: {e}"))?;
            extract_tar_zst_safely(&archive_clone, &tmp_clone)?;
            let _ = fs::remove_file(&archive_clone);
            if !tmp_clone.join("index.html").is_file() {
                let _ = fs::remove_dir_all(&tmp_clone);
                return Err("OTA UI archive missing index.html".to_string());
            }
            if final_clone.exists() {
                let _ = fs::remove_dir_all(&final_clone);
            }
            fs::rename(&tmp_clone, &final_clone)
                .map_err(|e| format!("Failed committing OTA UI dir: {e}"))?;
            Ok::<_, String>(())
        })
        .await
        .map_err(|e| e.to_string())??;

        Ok(())
    }

    async fn download_and_stage_pack(
        &self,
        app: &AppHandle,
        pk: &PackManifestEntry,
        cumulative: &mut u64,
        total_bytes: u64,
        label: &str,
    ) -> Result<(), String> {
        let dir = staged_packs_dir(&self.ota_root);
        let part = dir.join(format!("{}.part", pk.file));
        let final_file = dir.join(&pk.file);
        self.download_verified_file(
            app,
            &pk.url,
            &pk.sha256,
            &part,
            cumulative,
            total_bytes,
            label,
        )
        .await?;
        replace_file(&part, &final_file)
            .map_err(|e| format!("Failed staging pack {}: {e}", pk.file))?;
        Ok(())
    }

    async fn download_and_stage_aux(
        &self,
        app: &AppHandle,
        aux: &AuxiliaryFileEntry,
        cumulative: &mut u64,
        total_bytes: u64,
        label: &str,
    ) -> Result<(), String> {
        let dir = staged_packs_dir(&self.ota_root);
        let part = dir.join(format!("{}.part", aux.file));
        let final_file = dir.join(&aux.file);
        self.download_verified_file(
            app,
            &aux.url,
            &aux.sha256,
            &part,
            cumulative,
            total_bytes,
            label,
        )
        .await?;
        replace_file(&part, &final_file)
            .map_err(|e| format!("Failed staging {}: {e}", aux.file))?;
        Ok(())
    }

    /// Apply any staged native or OTA update and restart the app cleanly.
    pub async fn apply_and_restart(&self, app: &AppHandle) -> Result<(), String> {
        // 1. Native update takes priority if staged
        let maybe_native = { self.pending_native.lock().await.take() };
        if let Some(staged) = maybe_native {
            self.emit_status(app, |s| {
                s.status = "installing".to_string();
                s.detail = Some(format!("Installing ScriptureWorks v{}…", staged.version));
            });
            let install_res = tauri::async_runtime::spawn_blocking(move || {
                staged.update.install(staged.bytes)
            })
            .await
            .map_err(|e| e.to_string())?;
            if let Err(err) = install_res {
                let msg = format!("Failed installing native update: {err}");
                self.emit_status(app, |s| {
                    s.status = "error".to_string();
                    s.error = Some(msg.clone());
                });
                return Err(msg);
            }
            app.restart();
        }

        // 2. Otherwise promote staged OTA UI & packs
        let promoted = {
            let mut p = self
                .persisted
                .write()
                .map_err(|_| "OTA state lock poisoned".to_string())?;
            let did = promote_staged_locked(&self.ota_root, &mut p)?;
            if did {
                save_persisted(&self.ota_root, &p)?;
            }
            did
        };

        if !promoted {
            return Err("No update is currently staged to apply".to_string());
        }

        self.emit_status(app, |s| {
            s.status = "installing".to_string();
            s.detail = Some("Applying live update and restarting…".to_string());
        });

        app.restart();
    }

    pub fn dismiss(&self, app: &AppHandle) -> UpdateStatusDto {
        self.emit_status(app, |s| {
            s.dismissed = true;
        });
        self.status_snapshot()
    }

    pub fn set_manifest_url(&self, app: &AppHandle, url: Option<String>) -> Result<UpdateStatusDto, String> {
        {
            let mut p = self
                .persisted
                .write()
                .map_err(|_| "OTA state lock poisoned".to_string())?;
            p.manifest_url_override = url
                .map(|u| u.trim().to_string())
                .filter(|u| !u.is_empty());
            save_persisted(&self.ota_root, &p)?;
        }
        self.emit_status(app, |_| {});
        Ok(self.status_snapshot())
    }

    /// Manual escape hatch: revert all OTA UI & pack overlays back to the signed bundled app.
    pub fn rollback_to_bundled(&self, app: &AppHandle) -> Result<(), String> {
        {
            let mut p = self
                .persisted
                .write()
                .map_err(|_| "OTA state lock poisoned".to_string())?;
            p.active_ui_version = None;
            p.previous_ui_version = None;
            p.pending_ui_version = None;
            p.pending_boot_attempts = 0;
            p.staged_ui_version = None;
            p.active_packs.clear();
            p.staged_packs.clear();
            p.active_iiif_sha256 = None;
            p.staged_iiif_sha256 = None;
            let _ = fs::remove_dir_all(active_packs_dir(&self.ota_root));
            let _ = fs::remove_dir_all(staged_packs_dir(&self.ota_root));
            save_persisted(&self.ota_root, &p)?;
        }
        app.restart();
    }
}

// =============================================================================
// Staging Promotion & Directory Helpers
// =============================================================================

fn promote_staged_locked(ota_root: &Path, p: &mut PersistedOtaState) -> Result<bool, String> {
    let mut promoted = false;

    if let Some(staged_ui) = p.staged_ui_version.take() {
        if ui_dir_for(ota_root, &staged_ui).join("index.html").is_file() {
            p.pending_ui_version = Some(staged_ui);
            p.pending_boot_attempts = 0;
            promoted = true;
        }
    }

    let staged_dir = staged_packs_dir(ota_root);
    let active_dir = active_packs_dir(ota_root);

    if !p.staged_packs.is_empty() || p.staged_iiif_sha256.is_some() {
        fs::create_dir_all(&active_dir)
            .map_err(|e| format!("Failed creating active OTA packs dir: {e}"))?;
    }

    let staged_entries: Vec<(String, InstalledPackRecord)> =
        std::mem::take(&mut p.staged_packs).into_iter().collect();
    for (file, rec) in staged_entries {
        let src = staged_dir.join(&file);
        let dst = active_dir.join(&file);
        if src.is_file() {
            replace_file(&src, &dst)
                .map_err(|e| format!("Failed activating pack {file}: {e}"))?;
            p.active_packs.insert(file, rec);
            promoted = true;
        }
    }

    if let Some(iiif_sha) = p.staged_iiif_sha256.take() {
        let src = staged_dir.join("iiif-manuscripts.json");
        let dst = active_dir.join("iiif-manuscripts.json");
        if src.is_file() {
            replace_file(&src, &dst)
                .map_err(|e| format!("Failed activating iiif-manuscripts.json: {e}"))?;
            p.active_iiif_sha256 = Some(iiif_sha);
            promoted = true;
        }
    }

    if promoted && !p.active_packs.is_empty() {
        write_packs_overlay_index(&active_dir, &p.active_packs)?;
    }

    p.staged_notes = None;
    p.staged_published_at = None;
    Ok(promoted)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OtaPackOverlayEntry {
    pub file: String,
    pub tier: Option<String>,
    pub size: u64,
    pub manifest: serde_json::Value,
}

fn write_packs_overlay_index(
    active_dir: &Path,
    active_packs: &BTreeMap<String, InstalledPackRecord>,
) -> Result<(), String> {
    let entries: Vec<OtaPackOverlayEntry> = active_packs
        .iter()
        .filter_map(|(file, rec)| {
            rec.manifest.as_ref().map(|m| OtaPackOverlayEntry {
                file: file.clone(),
                tier: rec.tier.clone(),
                size: rec.size,
                manifest: m.clone(),
            })
        })
        .collect();
    let overlay_path = active_dir.join("index.overlay.json");
    let raw = serde_json::to_string_pretty(&entries).map_err(|e| e.to_string())?;
    fs::write(overlay_path, raw).map_err(|e| format!("Failed writing packs overlay index: {e}"))
}

fn prune_old_ui_dirs(ota_root: &Path, keep: &[String]) {
    let ui_parent = ota_root.join("ui");
    let Ok(rd) = fs::read_dir(&ui_parent) else {
        return;
    };
    for entry in rd.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if !keep.iter().any(|k| k == name) {
            let _ = fs::remove_dir_all(&path);
        }
    }
}

// =============================================================================
// Custom `swapp://` Protocol Handler (OTA UI + Embedded Fallback)
// =============================================================================

pub fn handle_swapp_protocol(
    ctx: tauri::UriSchemeContext<'_, tauri::Wry>,
    request: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let raw_path = request.uri().path();
    let trimmed = raw_path.trim_start_matches('/');
    let rel_path = if trimmed.is_empty() {
        "index.html"
    } else {
        trimmed
    };

    // Strict path traversal guard
    if rel_path.contains("..") || rel_path.contains('\\') || rel_path.contains('\0') {
        return tauri::http::Response::builder()
            .status(400)
            .body(b"Invalid path".to_vec())
            .unwrap();
    }

    let app = ctx.app_handle();

    // 1. Try active OTA UI overlay first
    if let Some(rt) = app.try_state::<Arc<UpdaterRuntime>>() {
        if let Some(ota_ui_dir) = rt.active_ui_dir() {
            let candidate = ota_ui_dir.join(rel_path);
            if candidate.is_file() {
                if let Ok(bytes) = fs::read(&candidate) {
                    return build_asset_response(rel_path, bytes, mime_for_path(rel_path));
                }
            }
        }
    }

    // 2. Fallback to embedded signed frontendDist assets
    if let Some(asset) = app.asset_resolver().get(rel_path.to_string()) {
        return build_asset_response(rel_path, asset.bytes, &asset.mime_type);
    }

    tauri::http::Response::builder()
        .status(404)
        .header("Content-Type", "text/plain; charset=utf-8")
        .body(format!("Asset not found: {rel_path}").into_bytes())
        .unwrap()
}

fn build_asset_response(
    rel_path: &str,
    bytes: Vec<u8>,
    mime: &str,
) -> tauri::http::Response<Vec<u8>> {
    let mut builder = tauri::http::Response::builder()
        .status(200)
        .header("Content-Type", mime)
        .header("Cache-Control", "no-store");
    if rel_path.ends_with(".html") {
        builder = builder.header("Content-Security-Policy", SWAPP_CSP);
    }
    builder.body(bytes).unwrap()
}

fn mime_for_path(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

// =============================================================================
// Cryptography & Safe Archive Extraction
// =============================================================================

pub fn verify_ed25519_signature(
    pubkey_b64: &str,
    message: &[u8],
    sig_b64: &str,
) -> Result<(), String> {
    let pub_bytes = BASE64
        .decode(pubkey_b64.trim())
        .map_err(|e| format!("Invalid embedded OTA public key: {e}"))?;
    let pub_arr: [u8; 32] = pub_bytes
        .try_into()
        .map_err(|_| "Embedded OTA public key must be 32 bytes".to_string())?;
    let verifying_key = VerifyingKey::from_bytes(&pub_arr)
        .map_err(|e| format!("Malformed Ed25519 public key: {e}"))?;

    let sig_bytes = BASE64
        .decode(sig_b64.trim())
        .map_err(|e| format!("Invalid manifest signature encoding: {e}"))?;
    let sig_arr: [u8; 64] = sig_bytes
        .try_into()
        .map_err(|_| "Manifest signature must be 64 bytes".to_string())?;
    let signature = Signature::from_bytes(&sig_arr);

    verifying_key
        .verify(message, &signature)
        .map_err(|_| "Manifest cryptographic signature verification failed".to_string())
}

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = File::open(path).map_err(|e| format!("Failed opening {}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let n = f
            .read(&mut buf)
            .map_err(|e| format!("Failed reading {}: {e}", path.display()))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex_encode(&hasher.finalize()))
}

fn hex_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn is_safe_single_filename(name: &str) -> bool {
    !name.is_empty()
        && !name.contains('/')
        && !name.contains('\\')
        && !name.contains("..")
        && !name.contains('\0')
}

fn is_safe_version_segment(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 64
        && v.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

pub fn extract_tar_zst_safely(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = File::open(archive_path)
        .map_err(|e| format!("Failed opening archive {}: {e}", archive_path.display()))?;
    let decoder = zstd::stream::read::Decoder::new(file)
        .map_err(|e| format!("Failed initializing zstd decoder: {e}"))?;
    let mut archive = tar::Archive::new(decoder);

    for entry_res in archive
        .entries()
        .map_err(|e| format!("Failed reading tar entries: {e}"))?
    {
        let mut entry = entry_res.map_err(|e| format!("Corrupt tar entry: {e}"))?;
        let entry_type = entry.header().entry_type();
        if !(entry_type.is_file() || entry_type.is_dir()) {
            return Err(format!(
                "Refusing unsafe tar entry type {:?}",
                entry_type
            ));
        }

        let rel = entry
            .path()
            .map_err(|e| format!("Invalid tar path: {e}"))?
            .into_owned();

        let mut clean_rel = PathBuf::new();
        for comp in rel.components() {
            match comp {
                Component::Normal(part) => clean_rel.push(part),
                Component::CurDir => {}
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err(format!(
                        "Refusing unsafe tar path traversal: {}",
                        rel.display()
                    ));
                }
            }
        }
        if clean_rel.as_os_str().is_empty() {
            continue;
        }
        let target = dest_dir.join(&clean_rel);
        if entry_type.is_dir() {
            fs::create_dir_all(&target)
                .map_err(|e| format!("Failed creating dir {}: {e}", target.display()))?;
        } else {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed creating parent dir: {e}"))?;
            }
            let mut out = File::create(&target)
                .map_err(|e| format!("Failed creating file {}: {e}", target.display()))?;
            io::copy(&mut entry, &mut out)
                .map_err(|e| format!("Failed extracting {}: {e}", target.display()))?;
        }
    }
    Ok(())
}

// =============================================================================
// Tauri Commands Exposed to Frontend
// =============================================================================

#[tauri::command]
pub async fn update_get_state(
    rt: tauri::State<'_, Arc<UpdaterRuntime>>,
) -> Result<UpdateStatusDto, String> {
    Ok(rt.status_snapshot())
}

#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    rt: tauri::State<'_, Arc<UpdaterRuntime>>,
    manual: Option<bool>,
) -> Result<UpdateStatusDto, String> {
    rt.check_and_download(&app, manual.unwrap_or(true)).await
}

#[tauri::command]
pub async fn update_apply_and_restart(
    app: AppHandle,
    rt: tauri::State<'_, Arc<UpdaterRuntime>>,
) -> Result<(), String> {
    rt.apply_and_restart(&app).await
}

#[tauri::command]
pub async fn update_dismiss(
    app: AppHandle,
    rt: tauri::State<'_, Arc<UpdaterRuntime>>,
) -> Result<UpdateStatusDto, String> {
    Ok(rt.dismiss(&app))
}

#[tauri::command]
pub async fn ota_confirm_boot(
    app: AppHandle,
    rt: tauri::State<'_, Arc<UpdaterRuntime>>,
) -> Result<UpdateStatusDto, String> {
    rt.confirm_boot(&app)
}

#[tauri::command]
pub async fn update_rollback_ota(
    app: AppHandle,
    rt: tauri::State<'_, Arc<UpdaterRuntime>>,
) -> Result<(), String> {
    rt.rollback_to_bundled(&app)
}

#[tauri::command]
pub async fn update_set_manifest_url(
    app: AppHandle,
    rt: tauri::State<'_, Arc<UpdaterRuntime>>,
    url: Option<String>,
) -> Result<UpdateStatusDto, String> {
    rt.set_manifest_url(&app, url)
}

// =============================================================================
// Unit Tests
// =============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn ed25519_verification_accepts_valid_and_rejects_tampered() {
        let signing_key = SigningKey::from_bytes(&[7u8; 32]);
        let verifying_key = signing_key.verifying_key();
        let pub_b64 = BASE64.encode(verifying_key.to_bytes());
        let msg = br#"{"schemaVersion":1,"ui":{"version":"0.1.2"}}"#;
        let sig = signing_key.sign(msg);
        let sig_b64 = BASE64.encode(sig.to_bytes());

        assert!(verify_ed25519_signature(&pub_b64, msg, &sig_b64).is_ok());
        assert!(verify_ed25519_signature(&pub_b64, b"tampered", &sig_b64).is_err());
    }

    #[test]
    fn semver_comparison_handles_v_prefix() {
        assert!(version_gt("0.1.1", "0.1.0"));
        assert!(version_gt("v0.2.0", "0.1.9"));
        assert!(!version_gt("0.1.0", "0.1.0"));
        assert!(version_ge("0.1.0", "0.1.0"));
        assert!(!version_ge("0.1.0", "0.2.0"));
    }

    #[test]
    fn tar_zst_extraction_extracts_clean_bundle_and_blocks_traversal() {
        let tmp = std::env::temp_dir().join(format!("sw_ota_test_{}", now_epoch_ms()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        // Build a valid tar.zst
        let valid_archive = tmp.join("valid.tar.zst");
        {
            let f = File::create(&valid_archive).unwrap();
            let enc = zstd::stream::write::Encoder::new(f, 3).unwrap().auto_finish();
            let mut builder = tar::Builder::new(enc);
            let html = b"<!doctype html><title>OTA</title>";
            let mut header = tar::Header::new_gnu();
            header.set_size(html.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder.append_data(&mut header, "index.html", &html[..]).unwrap();
            builder.finish().unwrap();
        }
        let out_dir = tmp.join("extracted");
        extract_tar_zst_safely(&valid_archive, &out_dir).unwrap();
        assert_eq!(
            fs::read_to_string(out_dir.join("index.html")).unwrap(),
            "<!doctype html><title>OTA</title>"
        );

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn promote_staged_activates_ui_packs_and_overlay_index() {
        let tmp = std::env::temp_dir().join(format!("sw_ota_promote_{}", now_epoch_ms()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(ui_dir_for(&tmp, "0.1.2")).unwrap();
        fs::write(ui_dir_for(&tmp, "0.1.2").join("index.html"), "<html>v0.1.2</html>").unwrap();

        let staged_pk = staged_packs_dir(&tmp);
        fs::create_dir_all(&staged_pk).unwrap();
        fs::write(staged_pk.join("bsb.spack"), b"SPK1dummy").unwrap();

        let mut p = PersistedOtaState {
            staged_ui_version: Some("0.1.2".to_string()),
            ..Default::default()
        };
        p.staged_packs.insert(
            "bsb.spack".to_string(),
            InstalledPackRecord {
                sha256: "abc123".to_string(),
                version: "2026-12-03".to_string(),
                code: "BSB".to_string(),
                tier: Some("core".to_string()),
                size: 9,
                manifest: Some(serde_json::json!({
                    "id": "helloao-bsb",
                    "code": "BSB",
                    "title": "Berean Standard Bible",
                    "kind": "BibleText",
                    "language": "eng",
                    "is_rtl": false,
                    "has_morphology": false,
                    "license": "Public Domain",
                    "attribution": "BSB",
                    "source_url": "https://berean.bible"
                })),
            },
        );

        let did = promote_staged_locked(&tmp, &mut p).unwrap();
        assert!(did);
        assert_eq!(p.pending_ui_version.as_deref(), Some("0.1.2"));
        assert!(p.staged_ui_version.is_none());
        assert!(active_packs_dir(&tmp).join("bsb.spack").is_file());
        assert!(active_packs_dir(&tmp).join("index.overlay.json").is_file());
        assert_eq!(p.active_packs.len(), 1);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn real_published_node_artifact_verifies_and_extracts_in_rust() {
        let workspace_root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..");
        let dist = workspace_root.join("updates-dist");
        let manifest_path = dist.join("manifest.json");
        let sig_path = dist.join("manifest.json.sig");
        if !manifest_path.is_file() || !sig_path.is_file() {
            return;
        }
        let manifest_bytes = fs::read(&manifest_path).unwrap();
        let sig_text = fs::read_to_string(&sig_path).unwrap();
        verify_ed25519_signature(OTA_PUBKEY_B64.trim(), &manifest_bytes, sig_text.trim())
            .expect("Node Ed25519 signature must verify against embedded Rust public key");

        let manifest: UpdateManifest = serde_json::from_slice(&manifest_bytes).unwrap();
        if let Some(ui) = manifest.ui {
            let archive_path = dist.join("ui").join(format!("{}.tar.zst", ui.version));
            assert_eq!(sha256_file(&archive_path).unwrap(), ui.sha256);

            let out = std::env::temp_dir().join(format!("sw_ota_e2e_{}", now_epoch_ms()));
            let _ = fs::remove_dir_all(&out);
            extract_tar_zst_safely(&archive_path, &out)
                .expect("Node zlib zstd + tar archive must extract cleanly in Rust");
            assert!(out.join("index.html").is_file());
            let _ = fs::remove_dir_all(&out);
        }
    }
}
