mod updater;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Instant;

use scriptureworks_core::analysis::{CorpusLexicalProfile, TokenAnalysis};
use scriptureworks_core::thematic::{
    AncientPassageView, DistributionalNeighbors, ItfAnalysis, ItfQuery, LemmaMetaInfo,
    SemanticNeighborhoodGraph, SubgraphQuery, SubgraphSearchResult, ThematicFormationGraph,
};
use scriptureworks_core::autocomplete::AutocompleteResponse;
use scriptureworks_core::canon::VerseId;
use scriptureworks_core::gse::{GsePreset, GseQuery};
use scriptureworks_core::nl::NlPlan;
use scriptureworks_core::pack::{EntityEntry, PackKind, PackManifest, VerseSyntax};
use scriptureworks_core::query::{CommandAction, SearchResult};
use scriptureworks_core::tools::{
    RelatedVerse, SetOp, SynopsisPericope, VariantReport, WordListFilter, WordListItem,
};
use scriptureworks_core::{
    ChapterView, CollationWitnessView, CommentaryView, CrossRefView, DisplayOptions, Engine,
    LexiconSearchHit, SynopsisColumnView, VerseView,
};
use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindowBuilder};
#[cfg(target_os = "macos")]
use tauri::TitleBarStyle;
use updater::UpdaterRuntime;

struct AppState {
    engine: Arc<RwLock<Engine>>,
    initialized: Arc<AtomicBool>,
    bg_loading: Arc<AtomicBool>,
    latest_hover_gen: Arc<AtomicU64>,
}

impl AppState {
    fn new() -> Self {
        Self {
            engine: Arc::new(RwLock::new(Engine::new())),
            initialized: Arc::new(AtomicBool::new(false)),
            bg_loading: Arc::new(AtomicBool::new(false)),
            latest_hover_gen: Arc::new(AtomicU64::new(0)),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PackIndexEntry {
    file: String,
    #[serde(default)]
    tier: Option<String>,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    epoch: Option<String>,
    #[serde(default)]
    fallback_url: Option<String>,
    manifest: PackManifest,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BookMetaDto {
    id: u8,
    usfm: String,
    name: String,
    is_nt: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LoadProgressPayload {
    tier: String,
    loaded: usize,
    total: usize,
    code: String,
    title: String,
    ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PackReadyPayload {
    code: String,
    kind: PackKind,
    title: String,
    ms: f64,
    text_packs: Vec<PackManifest>,
    lexicon_packs: Vec<PackManifest>,
    all_manifests: Vec<PackManifest>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InitPayload {
    text_packs: Vec<PackManifest>,
    lexicon_packs: Vec<PackManifest>,
    all_manifests: Vec<PackManifest>,
    books: Vec<BookMetaDto>,
    gse_presets: Vec<GsePreset>,
    synopsis_catalog: Vec<SynopsisPericope>,
    boot_ms: f64,
    bg_total: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TimedResult<T> {
    data: T,
    ms: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InspectPayload {
    data: Option<TokenAnalysis>,
    ms: f64,
    stale: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VerseHubPayload {
    cross_refs: Vec<CrossRefView>,
    commentaries: Vec<CommentaryView>,
    entities: Vec<EntityEntry>,
    related: Vec<RelatedVerse>,
    variants: VariantReport,
    elapsed_ms: f64,
}

fn round_ms(elapsed_secs_f64: f64) -> f64 {
    (elapsed_secs_f64 * 1000.0 * 100.0).round() / 100.0
}

fn decode_spack_file(path: &Path) -> Result<Vec<u8>, String> {
    let raw = fs::read(path).map_err(|e| format!("Failed reading {}: {e}", path.display()))?;
    if raw.len() >= 4 && &raw[0..4] == b"SPK1" {
        Ok(raw)
    } else {
        zstd::stream::decode_all(raw.as_slice())
            .map_err(|e| format!("zstd decode error for {}: {e}", path.display()))
    }
}

fn resolve_packs_dir(app: &AppHandle) -> Result<PathBuf, String> {
    // 1. Production bundled resources (<App>.app/Contents/Resources/packs)
    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("packs");
        if bundled.join("index.json").is_file() {
            return Ok(bundled);
        }
    }

    // 2. Development workspace fallback (apps/web/public/packs)
    let dev_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../web/public/packs");
    if dev_dir.join("index.json").is_file() {
        return Ok(dev_dir);
    }

    // 3. Relative CWD fallback
    let cwd_dir = PathBuf::from("apps/web/public/packs");
    if cwd_dir.join("index.json").is_file() {
        return Ok(cwd_dir);
    }

    Err("Could not locate packs/index.json in app resources or workspace".to_string())
}

fn resolve_pack_file(bundled_dir: &Path, ota_dir: Option<&Path>, file: &str) -> PathBuf {
    if let Some(ota) = ota_dir {
        let candidate = ota.join(file);
        if candidate.is_file() {
            return candidate;
        }
    }
    bundled_dir.join(file)
}

fn load_merged_pack_index(
    bundled_dir: &Path,
    ota_dir: Option<&Path>,
) -> Result<Vec<PackIndexEntry>, String> {
    let idx_raw = fs::read_to_string(bundled_dir.join("index.json"))
        .map_err(|e| format!("Failed reading index.json: {e}"))?;
    let mut index: Vec<PackIndexEntry> =
        serde_json::from_str(&idx_raw).map_err(|e| format!("Invalid index.json: {e}"))?;

    if let Some(ota) = ota_dir {
        let overlay_path = ota.join("index.overlay.json");
        if overlay_path.is_file() {
            if let Ok(raw) = fs::read_to_string(&overlay_path) {
                if let Ok(overlay_entries) = serde_json::from_str::<Vec<PackIndexEntry>>(&raw) {
                    for entry in overlay_entries {
                        if !ota.join(&entry.file).is_file() {
                            continue;
                        }
                        if let Some(existing) = index.iter_mut().find(|e| e.file == entry.file) {
                            *existing = entry;
                        } else {
                            index.push(entry);
                        }
                    }
                }
            }
        }
    }

    Ok(index)
}

fn list_books_dto() -> Vec<BookMetaDto> {
    Engine::list_books()
        .into_iter()
        .map(|(id, usfm, name, is_nt)| BookMetaDto {
            id,
            usfm: usfm.to_string(),
            name: name.to_string(),
            is_nt,
        })
        .collect()
}

fn parse_set_op(op: &str) -> SetOp {
    match op.to_ascii_lowercase().as_str() {
        "intersection" | "and" => SetOp::Intersection,
        "difference" | "subtract" | "diff" => SetOp::Difference,
        _ => SetOp::Union,
    }
}

#[tauri::command]
async fn engine_init(app: AppHandle, state: State<'_, AppState>) -> Result<InitPayload, String> {
    let engine_arc = Arc::clone(&state.engine);
    let initialized = Arc::clone(&state.initialized);
    let bg_loading = Arc::clone(&state.bg_loading);

    // Instant re-hydration on Cmd+R window reload if already initialized
    if initialized.load(Ordering::Acquire) {
        let eng = engine_arc
            .read()
            .map_err(|_| "Engine lock poisoned".to_string())?;
        return Ok(InitPayload {
            text_packs: eng.list_text_packs(),
            lexicon_packs: eng.list_lexicon_packs(),
            all_manifests: eng.list_all_manifests(),
            books: list_books_dto(),
            gse_presets: Engine::gse_presets(),
            synopsis_catalog: Engine::synopsis_catalog(),
            boot_ms: 0.0,
            bg_total: if bg_loading.load(Ordering::Acquire) { 1 } else { 0 },
        });
    }

    let packs_dir = resolve_packs_dir(&app)?;
    let ota_packs_dir = app
        .try_state::<Arc<UpdaterRuntime>>()
        .map(|rt| rt.active_packs_overlay_dir());
    let app_clone = app.clone();

    tauri::async_runtime::spawn_blocking(move || {
        let boot_start = Instant::now();
        let index = load_merged_pack_index(&packs_dir, ota_packs_dir.as_deref())?;

        let core_packs: Vec<PackIndexEntry> = index
            .iter()
            .filter(|e| e.tier.as_deref().unwrap_or("core") == "core")
            .cloned()
            .collect();
        let bg_packs: Vec<PackIndexEntry> = index
            .iter()
            .filter(|e| e.tier.as_deref() == Some("background"))
            .cloned()
            .collect();

        // Decompress Tier 1 (core) packs in parallel on OS threads
        let decoded_core: Result<Vec<(PackIndexEntry, Vec<u8>, f64)>, String> =
            std::thread::scope(|s| {
                let handles: Vec<_> = core_packs
                    .iter()
                    .map(|entry| {
                        let path = resolve_pack_file(&packs_dir, ota_packs_dir.as_deref(), &entry.file);
                        let entry = entry.clone();
                        s.spawn(move || {
                            let t0 = Instant::now();
                            let bytes = decode_spack_file(&path)?;
                            Ok::<_, String>((entry, bytes, round_ms(t0.elapsed().as_secs_f64())))
                        })
                    })
                    .collect();

                let mut out = Vec::with_capacity(handles.len());
                for h in handles {
                    out.push(h.join().map_err(|_| "Core pack thread panicked".to_string())??);
                }
                Ok(out)
            });

        let core_total = core_packs.len();
        {
            let mut eng = engine_arc
                .write()
                .map_err(|_| "Engine write lock poisoned".to_string())?;
            for (idx_i, (entry, bytes, decode_ms)) in decoded_core?.into_iter().enumerate() {
                let t0 = Instant::now();
                eng.load_pack_bytes(&bytes)
                    .map_err(|e| format!("Failed loading {}: {e}", entry.file))?;
                let total_ms = round_ms(t0.elapsed().as_secs_f64()) + decode_ms;
                let _ = app_clone.emit(
                    "sw://progress",
                    LoadProgressPayload {
                        tier: "core".to_string(),
                        loaded: idx_i + 1,
                        total: core_total,
                        code: entry.manifest.code,
                        title: entry.manifest.title,
                        ms: (total_ms * 100.0).round() / 100.0,
                    },
                );
            }
        }

        initialized.store(true, Ordering::Release);

        let payload = {
            let eng = engine_arc
                .read()
                .map_err(|_| "Engine read lock poisoned".to_string())?;
            InitPayload {
                text_packs: eng.list_text_packs(),
                lexicon_packs: eng.list_lexicon_packs(),
                all_manifests: eng.list_all_manifests(),
                books: list_books_dto(),
                gse_presets: Engine::gse_presets(),
                synopsis_catalog: Engine::synopsis_catalog(),
                boot_ms: round_ms(boot_start.elapsed().as_secs_f64()),
                bg_total: bg_packs.len(),
            }
        };

        // Stream Tier 2 (LXX, SRGNT, ASV, YLT, Abbott-Smith, X-Refs, Church Fathers, TIPNR) off the main thread
        if !bg_packs.is_empty() {
            bg_loading.store(true, Ordering::Release);
            let eng_bg = Arc::clone(&engine_arc);
            let bg_flag = Arc::clone(&bg_loading);
            let packs_dir_bg = packs_dir.clone();
            let ota_dir_bg = ota_packs_dir.clone();
            let app_bg = app_clone.clone();

            std::thread::spawn(move || {
                for entry in bg_packs {
                    let t0 = Instant::now();
                    let path = resolve_pack_file(&packs_dir_bg, ota_dir_bg.as_deref(), &entry.file);
                    match decode_spack_file(&path) {
                        Ok(bytes) => {
                            let res = eng_bg
                                .write()
                                .map_err(|_| "Engine lock poisoned".to_string())
                                .and_then(|mut eng| {
                                    eng.load_pack_bytes(&bytes).map_err(|e| e.to_string())?;
                                    Ok((
                                        eng.list_text_packs(),
                                        eng.list_lexicon_packs(),
                                        eng.list_all_manifests(),
                                    ))
                                });
                            if let Ok((text_packs, lexicon_packs, all_manifests)) = res {
                                let _ = app_bg.emit(
                                    "sw://pack_ready",
                                    PackReadyPayload {
                                        code: entry.manifest.code,
                                        kind: entry.manifest.kind,
                                        title: entry.manifest.title,
                                        ms: round_ms(t0.elapsed().as_secs_f64()),
                                        text_packs,
                                        lexicon_packs,
                                        all_manifests,
                                    },
                                );
                            }
                        }
                        Err(err) => {
                            eprintln!("[ScriptureWorks] Background pack error ({}): {err}", entry.file);
                        }
                    }
                }
                bg_flag.store(false, Ordering::Release);
                let _ = app_bg.emit("sw://all_packs_ready", ());
            });
        }

        Ok(payload)
    })
    .await
    .map_err(|e| format!("Init task join error: {e}"))?
}

#[tauri::command]
async fn engine_parse_command(
    state: State<'_, AppState>,
    input: String,
) -> Result<CommandAction, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        eng.parse_command(&input)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_expand_nl(
    state: State<'_, AppState>,
    input: String,
    active_version: String,
) -> Result<Option<NlPlan>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.expand_natural_language(&input, &active_version))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_autocomplete(
    state: State<'_, AppState>,
    query: String,
    active_version: String,
) -> Result<TimedResult<AutocompleteResponse>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.autocomplete(&query, &active_version);
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_search(
    state: State<'_, AppState>,
    version_code: String,
    query: String,
    limit_books: Option<Vec<u8>>,
    max_results: usize,
) -> Result<TimedResult<SearchResult>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.search(&version_code, &query, limit_books.as_deref(), max_results)?;
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_run_gse(
    state: State<'_, AppState>,
    query: GseQuery,
    max_results: usize,
) -> Result<TimedResult<SearchResult>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.run_gse(&query, max_results)?;
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_extract_word_list(
    state: State<'_, AppState>,
    version_code: String,
    filter: WordListFilter,
) -> Result<TimedResult<Vec<WordListItem>>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.extract_word_list(&version_code, &filter)?;
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_combine_word_lists(
    a: Vec<WordListItem>,
    b: Vec<WordListItem>,
    op: String,
) -> Result<Vec<WordListItem>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok(Engine::combine_word_lists(&a, &b, parse_set_op(&op)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_combine_verse_lists(
    a: Vec<u32>,
    b: Vec<u32>,
    op: String,
) -> Result<Vec<u32>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok(Engine::combine_verse_lists(&a, &b, parse_set_op(&op)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_get_chapter(
    state: State<'_, AppState>,
    version_code: String,
    book_id: u8,
    chapter: u16,
    opts: DisplayOptions,
) -> Result<Option<ChapterView>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.get_chapter(&version_code, book_id, chapter, &opts))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_get_parallel_verse(
    state: State<'_, AppState>,
    version_codes: Vec<String>,
    verse_id: u32,
    opts: DisplayOptions,
) -> Result<Vec<VerseView>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.get_parallel_verse(&version_codes, VerseId(verse_id), &opts))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_get_verse_hub(
    state: State<'_, AppState>,
    version_code: String,
    verse_id: u32,
    preview_version: String,
    author_filter: Option<String>,
) -> Result<VerseHubPayload, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let vid = VerseId(verse_id);
        let cross_refs = eng.get_cross_refs(vid, &preview_version, 25);
        let commentaries = eng.get_commentaries(vid, author_filter.as_deref());
        let entities = eng.get_entities_for_verse(vid);
        let related = eng.get_related_verses(&version_code, vid, 20);
        let variants = eng.get_variants(vid);
        Ok(VerseHubPayload {
            cross_refs,
            commentaries,
            entities,
            related,
            variants,
            elapsed_ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_get_syntax(
    state: State<'_, AppState>,
    verse_id: u32,
) -> Result<Option<VerseSyntax>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.get_syntax(VerseId(verse_id)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_get_collation(
    state: State<'_, AppState>,
    verse_id: u32,
) -> Result<Vec<CollationWitnessView>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.get_collation(VerseId(verse_id)))
    })
    .await
    .map_err(|e| e.to_string())?
}

// =============================================================================
// Local Markdown Notes Vault (Obsidian / iCloud compatible `.md` files)
// =============================================================================
#[derive(Debug, Clone, Serialize, Deserialize)]
struct VaultConfig {
    dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultNoteSummary {
    file_name: String,
    verse_id: u32,
    reference: String,
    preview: String,
}

fn vault_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed resolving app data dir: {e}"))?;
    let _ = fs::create_dir_all(&base);
    Ok(base.join("vault.json"))
}

fn resolve_vault_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(cfg_path) = vault_config_path(app) {
        if let Ok(raw) = fs::read_to_string(&cfg_path) {
            if let Ok(cfg) = serde_json::from_str::<VaultConfig>(&raw) {
                let p = PathBuf::from(cfg.dir.trim());
                if !cfg.dir.trim().is_empty() {
                    let _ = fs::create_dir_all(&p);
                    return Ok(p);
                }
            }
        }
    }
    let docs = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| format!("Failed resolving Documents directory: {e}"))?;
    let default_dir = docs.join("ScriptureWorks Notes");
    let _ = fs::create_dir_all(&default_dir);
    Ok(default_dir)
}

fn verse_note_filename(verse_id: u32) -> String {
    let vid = VerseId(verse_id);
    let usfm = scriptureworks_core::canon::book_usfm(vid.book()).unwrap_or("UNK");
    format!("{}-{:02}-{:02}.md", usfm, vid.chapter(), vid.verse())
}

fn strip_frontmatter(raw: &str) -> (Option<u32>, Option<String>, String) {
    let normalized = raw.replace("\r\n", "\n");
    let trimmed = normalized.trim_start_matches('\u{feff}');
    if let Some(rest) = trimmed.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---\n") {
            let fm = &rest[..end];
            let body = rest[end + 5..].trim_start_matches('\n').to_string();
            let mut vid = None;
            let mut reference = None;
            for line in fm.lines() {
                if let Some(v) = line.strip_prefix("verse_id:") {
                    vid = v.trim().parse::<u32>().ok();
                } else if let Some(r) = line.strip_prefix("reference:") {
                    reference = Some(r.trim().trim_matches('"').to_string());
                }
            }
            return (vid, reference, body);
        }
    }
    (None, None, normalized)
}

#[tauri::command]
async fn vault_get_dir(app: AppHandle) -> Result<String, String> {
    let dir = resolve_vault_dir(&app)?;
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
async fn vault_set_dir(app: AppHandle, dir: String) -> Result<String, String> {
    let expanded = if let Some(rest) = dir
        .trim()
        .strip_prefix("~/")
        .or_else(|| dir.trim().strip_prefix("~\\"))
    {
        let home = app
            .path()
            .home_dir()
            .map_err(|e| format!("Failed resolving home dir: {e}"))?;
        home.join(rest)
    } else {
        PathBuf::from(dir.trim())
    };
    fs::create_dir_all(&expanded).map_err(|e| format!("Cannot create folder: {e}"))?;
    let cfg_path = vault_config_path(&app)?;
    let cfg = VaultConfig {
        dir: expanded.to_string_lossy().into_owned(),
    };
    fs::write(
        &cfg_path,
        serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?,
    )
    .map_err(|e| format!("Failed saving vault config: {e}"))?;
    Ok(cfg.dir)
}

#[tauri::command]
async fn vault_read_note(app: AppHandle, verse_id: u32) -> Result<String, String> {
    let dir = resolve_vault_dir(&app)?;
    let path = dir.join(verse_note_filename(verse_id));
    if !path.is_file() {
        return Ok(String::new());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed reading note: {e}"))?;
    let (_, _, body) = strip_frontmatter(&raw);
    Ok(body)
}

#[tauri::command]
async fn vault_write_note(
    app: AppHandle,
    verse_id: u32,
    reference: String,
    content: String,
    highlight: Option<String>,
) -> Result<String, String> {
    let dir = resolve_vault_dir(&app)?;
    let fname = verse_note_filename(verse_id);
    let path = dir.join(&fname);
    if content.trim().is_empty() {
        if path.is_file() {
            let _ = fs::remove_file(&path);
        }
        return Ok(String::new());
    }
    let hl_line = highlight
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(|h| format!("highlight: {h}\n"))
        .unwrap_or_default();
    let doc = format!(
        "---\nverse_id: {verse_id}\nreference: \"{reference}\"\n{hl_line}---\n\n{content}\n"
    );
    fs::write(&path, doc).map_err(|e| format!("Failed writing note: {e}"))?;
    Ok(fname)
}

#[tauri::command]
async fn vault_list_notes(app: AppHandle) -> Result<Vec<VaultNoteSummary>, String> {
    let dir = resolve_vault_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut items = Vec::new();
        let Ok(rd) = fs::read_dir(&dir) else {
            return Ok(items);
        };
        for entry in rd.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("md") {
                continue;
            }
            let Ok(raw) = fs::read_to_string(&path) else {
                continue;
            };
            let (vid_opt, ref_opt, body) = strip_frontmatter(&raw);
            let Some(verse_id) = vid_opt else {
                continue;
            };
            let file_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or_default()
                .to_string();
            let reference = ref_opt.unwrap_or_else(|| VerseId(verse_id).format_short());
            let preview: String = body
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(90)
                .collect();
            items.push(VaultNoteSummary {
                file_name,
                verse_id,
                reference,
                preview,
            });
        }
        items.sort_by_key(|x| x.verse_id);
        Ok(items)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn vault_read_translation(app: AppHandle) -> Result<String, String> {
    let dir = resolve_vault_dir(&app)?;
    let path = dir.join("my-translation.json");
    if !path.is_file() {
        return Ok(String::new());
    }
    fs::read_to_string(&path).map_err(|e| format!("Failed reading my-translation.json: {e}"))
}

#[tauri::command]
async fn vault_write_translation(
    app: AppHandle,
    json: String,
    markdown: String,
) -> Result<String, String> {
    let dir = resolve_vault_dir(&app)?;
    let json_path = dir.join("my-translation.json");
    let md_path = dir.join("My Translation.md");
    fs::write(&json_path, json).map_err(|e| format!("Failed writing my-translation.json: {e}"))?;
    fs::write(&md_path, markdown).map_err(|e| format!("Failed writing My Translation.md: {e}"))?;
    Ok(md_path.to_string_lossy().into_owned())
}

// =============================================================================
// Multi-Window Tear-Off Panes (Synced via `sw://sync-verse`)
// =============================================================================
#[tauri::command]
async fn open_detached_window(
    app: AppHandle,
    kind: String,
    verse_id: u32,
) -> Result<(), String> {
    let (clean_kind, title, w, h) = match kind.as_str() {
        "manuscripts" => ("manuscripts", "ScriptureWorks — Manuscript Folio Explorer", 1180.0, 820.0),
        "syntax" => ("syntax", "ScriptureWorks — Syntax & Discourse", 960.0, 760.0),
        "atlas" => ("atlas", "ScriptureWorks — Biblical Atlas", 1040.0, 740.0),
        _ => ("manuscripts", "ScriptureWorks — Studio Window", 1080.0, 780.0),
    };
    let label = format!("popout-{clean_kind}");
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.set_focus();
        let _ = app.emit("sw://sync-verse", verse_id);
        return Ok(());
    }
    let url = updater::frontend_webview_url(&format!("index.html?popout={clean_kind}&verse={verse_id}"));
    WebviewWindowBuilder::new(&app, &label, url)
        .title(title)
        .inner_size(w, h)
        .min_inner_size(640.0, 480.0)
        .build()
        .map_err(|e| format!("Failed opening detached window: {e}"))?;
    Ok(())
}

#[tauri::command]
async fn broadcast_active_verse(app: AppHandle, verse_id: u32) -> Result<(), String> {
    let _ = app.emit("sw://sync-verse", verse_id);
    Ok(())
}

#[tauri::command]
async fn engine_get_iiif_index(app: AppHandle) -> Result<serde_json::Value, String> {
    let packs_dir = resolve_packs_dir(&app)?;
    let ota_dir = app
        .try_state::<Arc<UpdaterRuntime>>()
        .map(|rt| rt.active_packs_overlay_dir());
    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve_pack_file(&packs_dir, ota_dir.as_deref(), "iiif-manuscripts.json");
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Failed reading iiif-manuscripts.json: {e}"))?;
        serde_json::from_str(&raw).map_err(|e| format!("Invalid iiif-manuscripts.json: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_get_glaux_dist(app: AppHandle) -> Result<serde_json::Value, String> {
    let packs_dir = resolve_packs_dir(&app)?;
    let ota_dir = app
        .try_state::<Arc<UpdaterRuntime>>()
        .map(|rt| rt.active_packs_overlay_dir());
    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve_pack_file(&packs_dir, ota_dir.as_deref(), "glaux-dist.json");
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Failed reading glaux-dist.json: {e}"))?;
        serde_json::from_str(&raw).map_err(|e| format!("Invalid glaux-dist.json: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_get_history_globe_data(app: AppHandle) -> Result<serde_json::Value, String> {
    let packs_dir = resolve_packs_dir(&app)?;
    let ota_dir = app
        .try_state::<Arc<UpdaterRuntime>>()
        .map(|rt| rt.active_packs_overlay_dir());
    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve_pack_file(&packs_dir, ota_dir.as_deref(), "history-globe-data.json");
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Failed reading history-globe-data.json: {e}"))?;
        serde_json::from_str(&raw).map_err(|e| format!("Invalid history-globe-data.json: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_get_history_globe_articles(app: AppHandle) -> Result<serde_json::Value, String> {
    let packs_dir = resolve_packs_dir(&app)?;
    let ota_dir = app
        .try_state::<Arc<UpdaterRuntime>>()
        .map(|rt| rt.active_packs_overlay_dir());
    tauri::async_runtime::spawn_blocking(move || {
        let path = resolve_pack_file(&packs_dir, ota_dir.as_deref(), "history-globe-articles.json");
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Failed reading history-globe-articles.json: {e}"))?;
        serde_json::from_str(&raw).map_err(|e| format!("Invalid history-globe-articles.json: {e}"))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_search_lexicons(
    state: State<'_, AppState>,
    query: String,
    limit: usize,
) -> Result<Vec<LexiconSearchHit>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.search_lexicons(&query, limit))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_lookup_semantic_domain(
    state: State<'_, AppState>,
    domain: String,
    limit: usize,
) -> Result<Vec<LexiconSearchHit>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.lookup_semantic_domain(&domain, limit))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_search_entities(
    state: State<'_, AppState>,
    query: String,
    limit: usize,
) -> Result<Vec<EntityEntry>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.search_entities(&query, limit))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_get_synopsis(
    state: State<'_, AppState>,
    pericope_id: String,
    english_version: String,
    opts: DisplayOptions,
) -> Result<Vec<SynopsisColumnView>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.get_synopsis_pericope(&pericope_id, &english_version, &opts))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_generate_report(
    state: State<'_, AppState>,
    verse_id: u32,
    opts: DisplayOptions,
) -> Result<TimedResult<String>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.generate_verse_report(VerseId(verse_id), &opts);
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_inspect(
    state: State<'_, AppState>,
    version_code: String,
    token_id: u32,
    max_occurrences: usize,
    gen: u64,
) -> Result<InspectPayload, String> {
    // Atomic monotonic check so rapid mouse sweeps skip stale work immediately
    let prev = state.latest_hover_gen.fetch_max(gen, Ordering::AcqRel);
    if gen < prev {
        return Ok(InspectPayload {
            data: None,
            ms: 0.0,
            stale: true,
        });
    }

    let eng_arc = Arc::clone(&state.engine);
    let hover_gen_arc = Arc::clone(&state.latest_hover_gen);
    tauri::async_runtime::spawn_blocking(move || {
        if gen < hover_gen_arc.load(Ordering::Acquire) {
            return Ok(InspectPayload {
                data: None,
                ms: 0.0,
                stale: true,
            });
        }
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.inspect(&version_code, token_id, max_occurrences);
        Ok(InspectPayload {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
            stale: false,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_lexical_profile(
    state: State<'_, AppState>,
    version_code: String,
    token_id: u32,
) -> Result<TimedResult<Option<CorpusLexicalProfile>>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.lexical_profile(&version_code, token_id);
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_distributional_neighbors(
    state: State<'_, AppState>,
    version_code: String,
    token_id: u32,
    limit: usize,
) -> Result<TimedResult<Option<DistributionalNeighbors>>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.distributional_neighbors(&version_code, token_id, limit);
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_thematic_graph(
    state: State<'_, AppState>,
    version_code: String,
    scope: String,
    anchor_verse_id: u32,
    explicit_verse_ids: Option<Vec<u32>>,
    max_nodes: usize,
    include_function_words: Option<bool>,
) -> Result<TimedResult<Option<ThematicFormationGraph>>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.thematic_graph(
            &version_code,
            &scope,
            VerseId(anchor_verse_id),
            explicit_verse_ids.as_deref(),
            max_nodes,
            include_function_words.unwrap_or(false),
        );
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_search_thematic_subgraph(
    state: State<'_, AppState>,
    query: SubgraphQuery,
) -> Result<TimedResult<Option<SubgraphSearchResult>>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.search_thematic_subgraph(&query);
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_analyze_itf(
    state: State<'_, AppState>,
    query: ItfQuery,
) -> Result<TimedResult<Option<ItfAnalysis>>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.analyze_itf(&query);
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_list_optional_packs(app: AppHandle) -> Result<Vec<PackIndexEntry>, String> {
    let packs_dir = resolve_packs_dir(&app)?;
    let ota_packs_dir = app
        .try_state::<Arc<UpdaterRuntime>>()
        .map(|rt| rt.active_packs_overlay_dir());
    let index = load_merged_pack_index(&packs_dir, ota_packs_dir.as_deref())?;
    Ok(index
        .into_iter()
        .filter(|e| e.tier.as_deref() == Some("optional"))
        .collect())
}

#[tauri::command]
async fn engine_list_ancient_packs(state: State<'_, AppState>) -> Result<Vec<PackManifest>, String> {
    let eng = state.engine.read().map_err(|_| "Engine lock poisoned".to_string())?;
    Ok(eng.list_ancient_packs())
}

#[tauri::command]
async fn engine_load_optional_pack(
    app: AppHandle,
    state: State<'_, AppState>,
    code_or_file: String,
) -> Result<Vec<PackManifest>, String> {
    let packs_dir = resolve_packs_dir(&app)?;
    let ota_packs_dir = app
        .try_state::<Arc<UpdaterRuntime>>()
        .map(|rt| rt.active_packs_overlay_dir());
    let index = load_merged_pack_index(&packs_dir, ota_packs_dir.as_deref())?;
    let entry = index
        .into_iter()
        .find(|e| {
            e.file.eq_ignore_ascii_case(&code_or_file)
                || e.manifest.code.eq_ignore_ascii_case(&code_or_file)
        })
        .ok_or_else(|| format!("Optional pack not found in index: {code_or_file}"))?;

    let local_path = resolve_pack_file(&packs_dir, ota_packs_dir.as_deref(), &entry.file);
    let raw_bytes = if local_path.is_file() {
        decode_spack_file(&local_path)?
    } else {
        let client = reqwest::Client::builder()
            .user_agent("ScriptureWorks-Desktop/1.0")
            .build()
            .map_err(|e| format!("HTTP client error: {e}"))?;
        let primary_url = format!("https://scriptureworks.app/packs/{}", entry.file);
        let mut resp = client.get(&primary_url).send().await;
        let ok_primary = resp.as_ref().map(|r| r.status().is_success()).unwrap_or(false);
        if !ok_primary {
            if let Some(ref fb) = entry.fallback_url {
                resp = client.get(fb).send().await;
            }
        }
        let res = resp.map_err(|e| format!("Failed downloading {}: {e}", entry.file))?;
        if !res.status().is_success() {
            return Err(format!("HTTP {} downloading {}", res.status(), entry.file));
        }
        let downloaded = res
            .bytes()
            .await
            .map_err(|e| format!("Failed reading download body: {e}"))?;

        let cache_dir = ota_packs_dir.unwrap_or_else(|| {
            app.path()
                .app_data_dir()
                .unwrap_or_else(|_| packs_dir.clone())
                .join("ota")
                .join("packs")
        });
        let _ = fs::create_dir_all(&cache_dir);
        let cache_path = cache_dir.join(&entry.file);
        let _ = fs::write(&cache_path, &downloaded);

        if downloaded.len() >= 4 && &downloaded[0..4] == b"SPK1" {
            downloaded.to_vec()
        } else {
            zstd::stream::decode_all(downloaded.as_ref())
                .map_err(|e| format!("zstd decode error for {}: {e}", entry.file))?
        }
    };

    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let mut eng = eng_arc.write().map_err(|_| "Engine write lock poisoned".to_string())?;
        eng.load_pack_bytes(&raw_bytes)
            .map_err(|e| format!("Failed loading {}: {e}", entry.file))?;
        Ok(eng.list_ancient_packs())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_get_ancient_passage(
    state: State<'_, AppState>,
    corpus_code: String,
    passage_id: u32,
) -> Result<Option<AncientPassageView>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.get_ancient_passage(&corpus_code, passage_id))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_semantic_neighborhood(
    state: State<'_, AppState>,
    version_code: String,
    norm_lemma: String,
    limit: usize,
) -> Result<TimedResult<Option<SemanticNeighborhoodGraph>>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let t0 = Instant::now();
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        let data = eng.semantic_neighborhood(&version_code, &norm_lemma, limit);
        Ok(TimedResult {
            data,
            ms: round_ms(t0.elapsed().as_secs_f64()),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn engine_lemma_gloss_batch(
    state: State<'_, AppState>,
    version_code: String,
    norm_lemmas: Vec<String>,
) -> Result<std::collections::HashMap<String, LemmaMetaInfo>, String> {
    let eng_arc = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        let eng = eng_arc.read().map_err(|_| "Engine lock poisoned".to_string())?;
        Ok(eng.lemma_gloss_batch(&version_code, &norm_lemmas))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://")
        || trimmed.starts_with("http://")
        || trimmed.starts_with("mailto:"))
    {
        return Err("Only http(s) and mailto URLs are permitted".to_string());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
        return Ok(());
    }
}

fn build_app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let quick_finder = MenuItem::with_id(app, "menu:palette", "Quick Finder…", true, Some("CmdOrCtrl+K"))?;
    let focus_cmd = MenuItem::with_id(app, "menu:focus-cmd", "Focus Command Line", true, Some("CmdOrCtrl+L"))?;
    let gse_item = MenuItem::with_id(app, "menu:gse", "Graphical Search Engine (GSE)…", true, Some("CmdOrCtrl+Shift+G"))?;
    let wlm_item = MenuItem::with_id(app, "menu:wlm", "Word List Manager…", true, None::<&str>)?;
    let vlm_item = MenuItem::with_id(app, "menu:vlm", "Verse List Manager…", true, None::<&str>)?;
    let syn_item = MenuItem::with_id(app, "menu:synopsis", "Gospel & OT-in-NT Synopsis…", true, None::<&str>)?;
    let cards_item = MenuItem::with_id(app, "menu:flashcards", "Vocabulary Flashcards…", true, None::<&str>)?;
    let report_item = MenuItem::with_id(app, "menu:report", "Exegetical Dossier…", true, Some("CmdOrCtrl+Shift+E"))?;
    let perf_item = MenuItem::with_id(app, "menu:perf", "Performance & Packs…", true, None::<&str>)?;
    let share_item = MenuItem::with_id(app, "menu:share", "Share & Review ScriptureWorks…", true, None::<&str>)?;

    let edit_submenu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;

    let toggle_theme = MenuItem::with_id(app, "menu:theme", "Toggle Light / Dark Mode", true, Some("CmdOrCtrl+Shift+T"))?;
    let cycle_font = MenuItem::with_id(app, "menu:font-scale", "Cycle Text Size", true, None::<&str>)?;

    let popout_mss = MenuItem::with_id(app, "menu:popout-manuscripts", "Pop Out Manuscript Explorer…", true, None::<&str>)?;
    let popout_syn = MenuItem::with_id(app, "menu:popout-syntax", "Pop Out Syntax & Discourse…", true, None::<&str>)?;
    let popout_atlas = MenuItem::with_id(app, "menu:popout-atlas", "Pop Out Biblical Atlas…", true, None::<&str>)?;
    let window_submenu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &popout_mss,
            &popout_syn,
            &popout_atlas,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;

    #[cfg(target_os = "macos")]
    {
        let check_updates = MenuItem::with_id(app, "menu:updates", "Check for Updates…", true, None::<&str>)?;
        let app_submenu = Submenu::with_items(
            app,
            "ScriptureWorks",
            true,
            &[
                &PredefinedMenuItem::about(app, Some("About ScriptureWorks"), None)?,
                &check_updates,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::services(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::hide(app, None)?,
                &PredefinedMenuItem::hide_others(app, None)?,
                &PredefinedMenuItem::show_all(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::quit(app, Some("Quit ScriptureWorks"))?,
            ],
        )?;

        let tools_submenu = Submenu::with_items(
            app,
            "Study",
            true,
            &[
                &quick_finder,
                &focus_cmd,
                &PredefinedMenuItem::separator(app)?,
                &gse_item,
                &wlm_item,
                &vlm_item,
                &syn_item,
                &cards_item,
                &PredefinedMenuItem::separator(app)?,
                &report_item,
                &perf_item,
                &PredefinedMenuItem::separator(app)?,
                &share_item,
            ],
        )?;

        let view_submenu = Submenu::with_items(
            app,
            "View",
            true,
            &[
                &toggle_theme,
                &cycle_font,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::fullscreen(app, None)?,
            ],
        )?;

        return Menu::with_items(
            app,
            &[
                &app_submenu,
                &edit_submenu,
                &tools_submenu,
                &view_submenu,
                &window_submenu,
            ],
        );
    }

    #[cfg(not(target_os = "macos"))]
    {
        let check_updates = MenuItem::with_id(app, "menu:updates", "Check for Updates…", true, None::<&str>)?;
        let file_submenu = Submenu::with_items(
            app,
            "File",
            true,
            &[
                &check_updates,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::quit(app, Some("Exit ScriptureWorks"))?,
            ],
        )?;

        let tools_submenu = Submenu::with_items(
            app,
            "Study",
            true,
            &[
                &quick_finder,
                &focus_cmd,
                &PredefinedMenuItem::separator(app)?,
                &gse_item,
                &wlm_item,
                &vlm_item,
                &syn_item,
                &cards_item,
                &PredefinedMenuItem::separator(app)?,
                &report_item,
                &perf_item,
            ],
        )?;

        let view_submenu = Submenu::with_items(
            app,
            "View",
            true,
            &[&toggle_theme, &cycle_font],
        )?;

        let help_submenu = Submenu::with_items(
            app,
            "Help",
            true,
            &[
                &share_item,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::about(app, Some("About ScriptureWorks"), None)?,
            ],
        )?;

        Menu::with_items(
            app,
            &[
                &file_submenu,
                &edit_submenu,
                &tools_submenu,
                &view_submenu,
                &window_submenu,
                &help_submenu,
            ],
        )
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::new())
        .register_uri_scheme_protocol("swapp", updater::handle_swapp_protocol)
        .setup(|app| {
            #[cfg(desktop)]
            app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;

            let bundled_packs = resolve_packs_dir(app.handle()).ok();
            let updater_rt = UpdaterRuntime::init(app.handle(), bundled_packs)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
            app.manage(Arc::clone(&updater_rt));

            // Create main workbench window using swapp:// (OTA + embedded fallback) in release,
            // or Vite devUrl during `tauri dev` for instant HMR.
            let main_url = updater::frontend_webview_url("index.html");
            let builder = WebviewWindowBuilder::new(app, "main", main_url)
                .title("ScriptureWorks")
                .inner_size(1440.0, 920.0)
                .min_inner_size(1024.0, 680.0)
                .center()
                .resizable(true);
            #[cfg(target_os = "macos")]
            let builder = builder
                .title_bar_style(TitleBarStyle::Overlay)
                .hidden_title(true);
            builder.build()?;

            let menu = build_app_menu(app.handle())?;
            app.set_menu(menu)?;

            updater_rt.spawn_boot_watchdog(app.handle().clone());
            updater_rt.spawn_background_checker(app.handle().clone());
            Ok(())
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref();
            if let Some(action) = id.strip_prefix("menu:") {
                let _ = app.emit("sw://menu", action);
            }
        })
        .invoke_handler(tauri::generate_handler![
            engine_init,
            engine_parse_command,
            engine_expand_nl,
            engine_autocomplete,
            engine_search,
            engine_run_gse,
            engine_extract_word_list,
            engine_combine_word_lists,
            engine_combine_verse_lists,
            engine_get_chapter,
            engine_get_parallel_verse,
            engine_get_verse_hub,
            engine_get_syntax,
            engine_get_collation,
            engine_get_iiif_index,
            engine_get_glaux_dist,
            engine_get_history_globe_data,
            engine_get_history_globe_articles,
            engine_search_lexicons,
            engine_lookup_semantic_domain,
            engine_search_entities,
            engine_get_synopsis,
            engine_generate_report,
            engine_inspect,
            engine_lexical_profile,
            engine_distributional_neighbors,
            engine_thematic_graph,
            engine_search_thematic_subgraph,
            engine_analyze_itf,
            engine_list_optional_packs,
            engine_list_ancient_packs,
            engine_load_optional_pack,
            engine_get_ancient_passage,
            engine_semantic_neighborhood,
            engine_lemma_gloss_batch,
            vault_get_dir,
            vault_set_dir,
            vault_read_note,
            vault_write_note,
            vault_list_notes,
            vault_read_translation,
            vault_write_translation,
            open_detached_window,
            broadcast_active_verse,
            open_external_url,
            updater::update_get_state,
            updater::update_check,
            updater::update_apply_and_restart,
            updater::update_dismiss,
            updater::ota_confirm_boot,
            updater::update_rollback_ota,
            updater::update_set_manifest_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running ScriptureWorks desktop");
}

#[cfg(test)]
mod tests {
    use super::strip_frontmatter;

    #[test]
    fn strip_frontmatter_handles_lf_and_crlf() {
        let lf = "---\nverse_id: 43003016\nreference: \"John 3:16\"\n---\n\nGod so loved.\n";
        let (vid_lf, ref_lf, body_lf) = strip_frontmatter(lf);
        assert_eq!(vid_lf, Some(43003016));
        assert_eq!(ref_lf.as_deref(), Some("John 3:16"));
        assert_eq!(body_lf, "God so loved.\n");

        let crlf = "\u{feff}---\r\nverse_id: 43003016\r\nreference: \"John 3:16\"\r\n---\r\n\r\nGod so loved.\r\n";
        let (vid_crlf, ref_crlf, body_crlf) = strip_frontmatter(crlf);
        assert_eq!(vid_crlf, Some(43003016));
        assert_eq!(ref_crlf.as_deref(), Some("John 3:16"));
        assert_eq!(body_crlf, "God so loved.\n");
    }

    #[test]
    fn strip_frontmatter_leaves_plain_notes_untouched() {
        let plain = "Just a plain verse note.\r\nSecond line.";
        let (vid, ref_opt, body) = strip_frontmatter(plain);
        assert_eq!(vid, None);
        assert_eq!(ref_opt, None);
        assert_eq!(body, "Just a plain verse note.\nSecond line.");
    }
}
