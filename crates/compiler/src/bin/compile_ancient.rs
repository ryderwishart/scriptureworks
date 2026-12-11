use std::fs;
use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::time::Instant;

use scriptureworks_core::normalize::normalize_for_search;
use scriptureworks_core::pack::{
    CorpusPack, CorpusPackData, CorpusPassageSpan, PackKind, PackManifest, StringInterner,
};
use scriptureworks_core::Engine;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct AncientMeta {
    file: String,
    epoch: String,
    #[serde(default)]
    fallback_url: String,
    manifest: AncientManifestMeta,
}

#[derive(Debug, Deserialize)]
struct AncientManifestMeta {
    id: String,
    code: String,
    title: String,
    language: String,
    is_rtl: bool,
    has_morphology: bool,
    license: String,
    attribution: String,
    source_url: String,
}

#[derive(Debug, Deserialize)]
struct RawPassage {
    #[serde(rename = "ref")]
    reference: String,
    work: String,
    stratum: String,
    stratum_order: u8,
    date_min: i16,
    date_max: i16,
    genre: String,
    tokens: Vec<(String, String, String, String, i16, String)>,
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    let in_dir = PathBuf::from(args.get(1).map(|s| s.as_str()).unwrap_or("data-raw/ancient"));
    let out_dir = PathBuf::from(
        args.get(2)
            .map(|s| s.as_str())
            .unwrap_or("apps/web/public/packs"),
    );
    fs::create_dir_all(&out_dir)?;

    if !in_dir.is_dir() {
        return Err(format!("Missing input directory: {}", in_dir.display()).into());
    }

    let mut meta_files: Vec<PathBuf> = fs::read_dir(&in_dir)?
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|s| s.ends_with(".meta.json"))
                .unwrap_or(false)
        })
        .collect();
    meta_files.sort();

    if meta_files.is_empty() {
        return Err(format!("No *.meta.json files found in {}", in_dir.display()).into());
    }

    let index_path = out_dir.join("index.json");
    let mut index_entries: Vec<serde_json::Value> = if index_path.is_file() {
        let raw = fs::read_to_string(&index_path)?;
        serde_json::from_str(&raw)?
    } else {
        Vec::new()
    };

    // Preserve all non-optional (core / background) entries; replace/upsert optional ones cleanly
    index_entries.retain(|v| v.get("tier").and_then(|t| t.as_str()) != Some("optional"));

    let mut engine = Engine::new();

    for meta_path in meta_files {
        let t0 = Instant::now();
        let meta: AncientMeta = serde_json::from_str(&fs::read_to_string(&meta_path)?)?;
        let stem = meta_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap()
            .trim_end_matches(".meta.json");
        let jsonl_path = in_dir.join(format!("{stem}.jsonl"));
        if !jsonl_path.is_file() {
            eprintln!("[skip] Missing {}", jsonl_path.display());
            continue;
        }

        let lang = meta.manifest.language.clone();
        let mut intern = StringInterner::default();
        let mut passages: Vec<CorpusPassageSpan> = Vec::new();
        let mut surface_ids: Vec<u32> = Vec::new();
        let mut lemma_ids: Vec<u32> = Vec::new();
        let mut norm_lemma_ids: Vec<u32> = Vec::new();
        let mut gloss_ids: Vec<u32> = Vec::new();
        let mut morph_code_ids: Vec<u32> = Vec::new();
        let mut head_deltas: Vec<i16> = Vec::new();
        let mut deprel_ids: Vec<u32> = Vec::new();
        let mut token_passage_idx: Vec<u32> = Vec::new();

        let file = fs::File::open(&jsonl_path)?;
        let reader = BufReader::new(file);

        for line_res in reader.lines() {
            let line = line_res?;
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let p: RawPassage = serde_json::from_str(trimmed)?;
            if p.tokens.is_empty() {
                continue;
            }
            let pidx = passages.len() as u32;
            let token_start = surface_ids.len() as u32;
            let max_tok = p.tokens.len().min(u16::MAX as usize);

            for (surf, lem, gloss, morph, hd, deprel) in p.tokens.into_iter().take(max_tok) {
                let norm = if lem.is_empty() {
                    normalize_for_search(&lang, &surf)
                } else {
                    normalize_for_search(&lang, &lem)
                };
                surface_ids.push(intern.intern(&surf));
                lemma_ids.push(intern.intern(if lem.is_empty() { &surf } else { &lem }));
                norm_lemma_ids.push(intern.intern(&norm));
                gloss_ids.push(intern.intern(&gloss));
                morph_code_ids.push(intern.intern(&morph));
                head_deltas.push(hd);
                deprel_ids.push(intern.intern(&deprel));
                token_passage_idx.push(pidx);
            }

            let token_len = (surface_ids.len() as u32 - token_start) as u16;
            passages.push(CorpusPassageSpan {
                passage_id: pidx,
                ref_id: intern.intern(&p.reference),
                work_id: intern.intern(&p.work),
                stratum_id: intern.intern(&p.stratum),
                stratum_order: p.stratum_order,
                date_min: p.date_min,
                date_max: p.date_max,
                genre_id: intern.intern(&p.genre),
                token_start,
                token_len,
            });
        }

        let manifest = PackManifest {
            id: meta.manifest.id.clone(),
            code: meta.manifest.code.clone(),
            title: meta.manifest.title.clone(),
            kind: PackKind::AncientCorpus,
            language: meta.manifest.language.clone(),
            is_rtl: meta.manifest.is_rtl,
            has_morphology: meta.manifest.has_morphology,
            license: meta.manifest.license.clone(),
            attribution: meta.manifest.attribution.clone(),
            source_url: meta.manifest.source_url.clone(),
        };

        let data = CorpusPackData {
            manifest: manifest.clone(),
            epoch: meta.epoch.clone(),
            strings: intern.strings,
            passages,
            surface_ids,
            lemma_ids,
            norm_lemma_ids,
            gloss_ids,
            morph_code_ids,
            head_deltas,
            deprel_ids,
            token_passage_idx,
        };

        let raw_bytes = CorpusPack::to_bytes(&data)?;
        let zst_bytes = zstd::encode_all(raw_bytes.as_slice(), 9)?;
        let out_path = out_dir.join(&meta.file);
        fs::write(&out_path, &zst_bytes)?;

        // Verify roundtrip decompression & Engine load
        let decoded = zstd::stream::decode_all(zst_bytes.as_slice())?;
        engine.load_pack_bytes(&decoded)?;

        let zst_mb = zst_bytes.len() as f64 / 1_048_576.0;
        let raw_mb = raw_bytes.len() as f64 / 1_048_576.0;
        println!(
            "[{:<14}] {:6} passages, {:7} tokens -> {:5.2} MB raw / {:5.2} MB zst ({:.0} ms)",
            manifest.code,
            data.passages.len(),
            data.surface_ids.len(),
            raw_mb,
            zst_mb,
            t0.elapsed().as_millis()
        );

        if zst_bytes.len() > 24 * 1024 * 1024 {
            return Err(format!(
                "Pack {} exceeds Cloudflare Workers 25 MiB per-asset limit ({:.2} MB)",
                meta.file, zst_mb
            )
            .into());
        }

        let fallback_url = if meta.fallback_url.is_empty() {
            format!(
                "https://github.com/ryderwishart/scriptureworks/releases/download/ancient-packs-v1/{}",
                meta.file
            )
        } else {
            meta.fallback_url.clone()
        };

        index_entries.push(serde_json::json!({
            "file": meta.file,
            "tier": "optional",
            "size": zst_bytes.len(),
            "epoch": meta.epoch,
            "fallback_url": fallback_url,
            "manifest": manifest,
        }));
    }

    fs::write(&index_path, serde_json::to_string_pretty(&index_entries)?)?;
    println!(
        "Updated {} ({} total packs, {} ancient optional packs)",
        index_path.display(),
        index_entries.len(),
        engine.list_ancient_packs().len()
    );
    Ok(())
}
