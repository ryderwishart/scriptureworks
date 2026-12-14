use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use quick_xml::events::Event;
use quick_xml::Reader;
use rusqlite::Connection;
use scriptureworks_core::canon::{parse_book, VerseId};
use scriptureworks_core::morph::MorphBits;
use scriptureworks_core::normalize::{normalize_for_search, normalize_greek, normalize_hebrew};
use scriptureworks_core::pack::{
    CommentaryAuthor, CommentaryItem, CommentaryPack, CommentaryPackData, CrossRefEdge,
    CrossRefPack, CrossRefPackData, EntityEntry, EntityPack, EntityPackData, LexiconEntry,
    LexiconPack, LexiconPackData, LexiconSense, PackKind, PackManifest, StringInterner, TextPack,
    TextPackData, VerseSpan,
};
use scriptureworks_core::Engine;
use serde::Deserialize;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    let raw_dir = PathBuf::from(args.get(1).map(|s| s.as_str()).unwrap_or("data-raw"));
    let out_dir = PathBuf::from(args.get(2).map(|s| s.as_str()).unwrap_or("apps/web/public/packs"));
    fs::create_dir_all(&out_dir)?;

    let mut manifest_index: Vec<serde_json::Value> = Vec::new();
    let mut engine = Engine::new();

    // Helper to save a zstd pack and register it in index.json
    let mut save_pack = |filename: &str,
                         tier: &str,
                         raw_bytes: &[u8],
                         manifest: &PackManifest,
                         engine: &mut Engine|
     -> Result<usize, Box<dyn std::error::Error>> {
        let zst_bytes = zstd::encode_all(raw_bytes, 9)?;
        fs::write(out_dir.join(filename), &zst_bytes)?;
        manifest_index.push(serde_json::json!({
            "file": filename,
            "tier": tier,
            "size": zst_bytes.len(),
            "manifest": manifest,
        }));
        engine.load_pack_bytes(raw_bytes)?;
        Ok(zst_bytes.len())
    };

    // 1. MACULA Greek (Nestle 1904) — CORE
    let greek_path = raw_dir.join("macula-greek-Nestle1904.tsv");
    if greek_path.exists() {
        let t0 = Instant::now();
        let pack = compile_macula_greek(&greek_path)?;
        let raw_bytes = TextPack::to_bytes(&pack)?;
        let zlen = save_pack("n1904.spack", "core", &raw_bytes, &pack.manifest, &mut engine)?;
        println!(
            "[N1904]   {:6} verses, {:7} tokens -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
            pack.verses.len(),
            pack.surface_ids.len(),
            raw_bytes.len() as f64 / 1_048_576.0,
            zlen as f64 / 1_048_576.0,
            t0.elapsed().as_millis()
        );
    }

    // 2. MACULA Hebrew (WLC) — CORE
    let heb_path = raw_dir.join("macula-hebrew.tsv");
    if heb_path.exists() {
        let t0 = Instant::now();
        let pack = compile_macula_hebrew(&heb_path)?;
        let raw_bytes = TextPack::to_bytes(&pack)?;
        let zlen = save_pack("wlc.spack", "core", &raw_bytes, &pack.manifest, &mut engine)?;
        println!(
            "[WLC]     {:6} verses, {:7} tokens -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
            pack.verses.len(),
            pack.surface_ids.len(),
            raw_bytes.len() as f64 / 1_048_576.0,
            zlen as f64 / 1_048_576.0,
            t0.elapsed().as_millis()
        );
    }

    // 3. Rahlfs 1935 Septuagint (LXX) — BACKGROUND
    if raw_dir.join("lxx-text.csv").exists() {
        let t0 = Instant::now();
        let pack = compile_lxx(&raw_dir)?;
        let raw_bytes = TextPack::to_bytes(&pack)?;
        let zlen = save_pack("lxx.spack", "background", &raw_bytes, &pack.manifest, &mut engine)?;
        println!(
            "[LXX]     {:6} verses, {:7} tokens -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
            pack.verses.len(),
            pack.surface_ids.len(),
            raw_bytes.len() as f64 / 1_048_576.0,
            zlen as f64 / 1_048_576.0,
            t0.elapsed().as_millis()
        );
    }

    // 4. CNTR Statistical Restoration Greek NT (SRGNT) — BACKGROUND
    let sr_path = raw_dir.join("cntr-SR.tsv");
    if sr_path.exists() {
        let t0 = Instant::now();
        let pack = compile_cntr_sr(&sr_path)?;
        let raw_bytes = TextPack::to_bytes(&pack)?;
        let zlen = save_pack("srgnt.spack", "background", &raw_bytes, &pack.manifest, &mut engine)?;
        println!(
            "[SRGNT]   {:6} verses, {:7} tokens -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
            pack.verses.len(),
            pack.surface_ids.len(),
            raw_bytes.len() as f64 / 1_048_576.0,
            zlen as f64 / 1_048_576.0,
            t0.elapsed().as_millis()
        );
    }

    // 5. Open English Translations (BSB/WEB/KJV core; ASV/YLT background)
    let eng_specs = [
        ("bsb.simple.json", "bsb.spack", "core", "BSB", "Berean Standard Bible", "Public Domain (CC0)", "Berean Standard Bible (berean.bible)", "https://bible.helloao.org/api/BSB/complete.simple.json"),
        ("web.simple.json", "web.spack", "core", "WEB", "World English Bible", "Public Domain", "World English Bible via eBible.org / HelloAO", "https://bible.helloao.org/api/ENGWEBP/complete.simple.json"),
        ("kjv.simple.json", "kjv.spack", "core", "KJV", "King James Version", "Public Domain", "King James Version via eBible.org / HelloAO", "https://bible.helloao.org/api/eng_kjv/complete.simple.json"),
        ("asv.simple.json", "asv.spack", "background", "ASV", "American Standard Version (1901)", "Public Domain", "American Standard Version (1901) via eBible.org / HelloAO", "https://bible.helloao.org/api/eng_asv/complete.simple.json"),
        ("ylt.simple.json", "ylt.spack", "background", "YLT", "Young's Literal Translation", "Public Domain", "Young's Literal Translation via eBible.org / HelloAO", "https://bible.helloao.org/api/eng_ylt/complete.simple.json"),
    ];
    for (in_name, out_name, tier, code, title, license, attr, url) in eng_specs {
        let path = raw_dir.join(in_name);
        if path.exists() {
            let t0 = Instant::now();
            let pack = compile_helloao_simple(&path, code, title, license, attr, url)?;
            let raw_bytes = TextPack::to_bytes(&pack)?;
            let zlen = save_pack(out_name, tier, &raw_bytes, &pack.manifest, &mut engine)?;
            println!(
                "[{code:7}] {:6} verses, {:7} tokens -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
                pack.verses.len(),
                pack.surface_ids.len(),
                raw_bytes.len() as f64 / 1_048_576.0,
                zlen as f64 / 1_048_576.0,
                t0.elapsed().as_millis()
            );
        }
    }

    // 6. UBS Greek & Hebrew Semantic Dictionaries — CORE
    let ubs_grc = raw_dir.join("UBSGreekNTDic-v1.0-en.JSON");
    if ubs_grc.exists() {
        let t0 = Instant::now();
        let pack = compile_ubs_dictionary(&ubs_grc, "UBS-GRC", "UBS Semantic Dictionary of the Greek NT", "grc", "G")?;
        let raw_bytes = LexiconPack::to_bytes(&pack)?;
        let zlen = save_pack("ubs_grc.spack", "core", &raw_bytes, &pack.manifest, &mut engine)?;
        println!(
            "[UBS-GRC] {:6} entries -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
            pack.entries.len(),
            raw_bytes.len() as f64 / 1_048_576.0,
            zlen as f64 / 1_048_576.0,
            t0.elapsed().as_millis()
        );
    }

    let ubs_heb = raw_dir.join("UBSHebrewDic-v0.9.4-en.JSON");
    if ubs_heb.exists() {
        let t0 = Instant::now();
        let pack = compile_ubs_dictionary(&ubs_heb, "UBS-HEB", "UBS Semantic Dictionary of Biblical Hebrew", "heb", "H")?;
        let raw_bytes = LexiconPack::to_bytes(&pack)?;
        let zlen = save_pack("ubs_heb.spack", "core", &raw_bytes, &pack.manifest, &mut engine)?;
        println!(
            "[UBS-HEB] {:6} entries -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
            pack.entries.len(),
            raw_bytes.len() as f64 / 1_048_576.0,
            zlen as f64 / 1_048_576.0,
            t0.elapsed().as_millis()
        );
    }

    // 7. Abbott-Smith Manual Greek Lexicon (1922) — BACKGROUND
    let abbott_path = raw_dir.join("abbott-smith.tei_lemma.xml");
    if abbott_path.exists() {
        let t0 = Instant::now();
        let pack = compile_abbott_smith(&abbott_path)?;
        let raw_bytes = LexiconPack::to_bytes(&pack)?;
        let zlen = save_pack("abbott.spack", "background", &raw_bytes, &pack.manifest, &mut engine)?;
        println!(
            "[ABBOTT]  {:6} entries -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
            pack.entries.len(),
            raw_bytes.len() as f64 / 1_048_576.0,
            zlen as f64 / 1_048_576.0,
            t0.elapsed().as_millis()
        );
    }

    // 8. OpenBible / Treasury of Scripture Knowledge Cross-References — BACKGROUND
    let xref_path = raw_dir.join("cross_references.txt");
    if xref_path.exists() {
        let t0 = Instant::now();
        let pack = compile_cross_refs(&xref_path)?;
        let total_edges: usize = pack.entries.iter().map(|(_, v)| v.len()).sum();
        let raw_bytes = CrossRefPack::to_bytes(&pack)?;
        let zlen = save_pack("xrefs.spack", "background", &raw_bytes, &pack.manifest, &mut engine)?;
        println!(
            "[XREFS]   {:6} verses, {:7} links -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
            pack.entries.len(),
            total_edges,
            raw_bytes.len() as f64 / 1_048_576.0,
            zlen as f64 / 1_048_576.0,
            t0.elapsed().as_millis()
        );
    }

    // 9. Ancient Commentators / Church Fathers — BACKGROUND
    let fathers_path = raw_dir.join("commentaries.sqlite");
    if fathers_path.exists() {
        let t0 = Instant::now();
        let pack = compile_fathers(&fathers_path)?;
        let total_items: usize = pack.entries.iter().map(|(_, v)| v.len()).sum();
        let raw_bytes = CommentaryPack::to_bytes(&pack)?;
        let zlen = save_pack("fathers.spack", "background", &raw_bytes, &pack.manifest, &mut engine)?;
        println!(
            "[FATHERS] {:6} verses, {:6} excerpts, {} authors -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
            pack.entries.len(),
            total_items,
            pack.authors.len(),
            raw_bytes.len() as f64 / 1_048_576.0,
            zlen as f64 / 1_048_576.0,
            t0.elapsed().as_millis()
        );
    }

    // 10. STEPBible TIPNR People & Places — BACKGROUND
    let tipnr_path = raw_dir.join("tipnr.txt");
    if tipnr_path.exists() {
        let t0 = Instant::now();
        let pack = compile_tipnr(&tipnr_path)?;
        let raw_bytes = EntityPack::to_bytes(&pack)?;
        let zlen = save_pack("entities.spack", "background", &raw_bytes, &pack.manifest, &mut engine)?;
        println!(
            "[TIPNR]   {:6} entities -> {:5.2} MB raw / {:4.2} MB zst ({:.0} ms)",
            pack.entities.len(),
            raw_bytes.len() as f64 / 1_048_576.0,
            zlen as f64 / 1_048_576.0,
            t0.elapsed().as_millis()
        );
    }

    fs::write(
        out_dir.join("index.json"),
        serde_json::to_string_pretty(&manifest_index)?,
    )?;

    let total_zst: usize = manifest_index
        .iter()
        .filter_map(|v| v.get("size").and_then(|s| s.as_u64()))
        .sum::<u64>() as usize;
    println!(
        "\nCompiled {} packs cleanly -> {:.2} MB total zstd in {}",
        manifest_index.len(),
        total_zst as f64 / 1_048_576.0,
        out_dir.display()
    );

    Ok(())
}

struct TsvRow<'a, 'b> {
    cols: &'b HashMap<&'a str, usize>,
    fields: Vec<&'a str>,
}

impl<'a, 'b> TsvRow<'a, 'b> {
    fn get(&self, name: &str) -> &'a str {
        self.cols
            .get(name)
            .and_then(|&i| self.fields.get(i))
            .copied()
            .unwrap_or("")
            .trim()
    }

    fn get_raw(&self, name: &str, default: &'a str) -> &'a str {
        self.cols
            .get(name)
            .and_then(|&i| self.fields.get(i))
            .copied()
            .unwrap_or(default)
    }
}

fn parse_macula_ref(ref_str: &str) -> Option<VerseId> {
    let base = ref_str.split('!').next()?;
    let (book_s, cv) = base.split_once(' ')?;
    let book = parse_book(book_s)?;
    let (c_s, v_s) = cv.split_once(':')?;
    let c: u16 = c_s.parse().ok()?;
    let v: u16 = v_s.parse().ok()?;
    Some(VerseId::new(book, c, v))
}

fn parse_dotted_ref(s: &str) -> Option<VerseId> {
    let mut parts = s.trim().split('.');
    let b = parse_book(parts.next()?)?;
    let c: u16 = parts.next()?.parse().ok()?;
    let v_raw = parts.next()?;
    let v_digits: String = v_raw.chars().take_while(|ch| ch.is_ascii_digit()).collect();
    let v: u16 = v_digits.parse().ok()?;
    Some(VerseId::new(b, c, v))
}

fn compile_macula_greek(path: &Path) -> Result<TextPackData, Box<dyn std::error::Error>> {
    let content = fs::read_to_string(path)?;
    let mut lines = content.lines();
    let header_line = lines.next().ok_or("Empty TSV")?;
    let cols: HashMap<&str, usize> = header_line
        .split('\t')
        .enumerate()
        .map(|(i, name)| (name.trim(), i))
        .collect();

    let mut interner = StringInterner::default();
    let mut verses: Vec<VerseSpan> = Vec::with_capacity(8000);
    let mut surface_ids = Vec::with_capacity(140_000);
    let mut norm_ids = Vec::with_capacity(140_000);
    let mut lemma_ids = Vec::with_capacity(140_000);
    let mut norm_lemma_ids = Vec::with_capacity(140_000);
    let mut after_ids = Vec::with_capacity(140_000);
    let mut gloss_ids = Vec::with_capacity(140_000);
    let mut morph_code_ids = Vec::with_capacity(140_000);
    let mut morph_bits = Vec::with_capacity(140_000);
    let mut strong_ids = Vec::with_capacity(140_000);
    let mut domain_ids = Vec::with_capacity(140_000);
    let mut syntax_role_ids = Vec::with_capacity(140_000);
    let mut token_verse_idx = Vec::with_capacity(140_000);

    let mut cur_vid: Option<VerseId> = None;
    let mut cur_start: u32 = 0;

    for line in lines {
        if line.is_empty() { continue; }
        let row = TsvRow { cols: &cols, fields: line.split('\t').collect() };
        let Some(vid) = parse_macula_ref(row.get("ref")) else { continue; };

        if cur_vid != Some(vid) {
            if let Some(prev) = cur_vid {
                let len = (surface_ids.len() as u32 - cur_start) as u16;
                verses.push(VerseSpan { verse_id: prev, token_start: cur_start, token_len: len });
            }
            cur_vid = Some(vid);
            cur_start = surface_ids.len() as u32;
        }
        let vidx = verses.len() as u32;

        let text = row.get("text");
        let after_raw = row.get_raw("after", " ");
        let after = if after_raw.is_empty() { " " } else { after_raw };
        let norm_after = scriptureworks_core::pack::normalize_token_after("grc", after);
        let lemma = row.get("lemma");
        let gloss = {
            let g = row.get("gloss");
            if g.is_empty() { row.get("english") } else { g }
        };
        let strong_raw = row.get("strong");
        let strong = if !strong_raw.is_empty() && strong_raw.chars().all(|c| c.is_ascii_digit()) {
            format!("G{}", strong_raw.parse::<u32>().unwrap_or(0))
        } else {
            strong_raw.to_string()
        };
        let morph = row.get("morph");
        let domain = row.get("ln");
        let role = row.get("role");

        let mb = MorphBits::from_macula_greek(
            row.get("class"),
            row.get("person"),
            row.get("number"),
            row.get("gender"),
            row.get("case"),
            row.get("tense"),
            row.get("voice"),
            row.get("mood"),
            row.get("degree"),
        );

        let norm_s = normalize_greek(text);
        let norm_l = normalize_greek(lemma);

        surface_ids.push(interner.intern(text));
        norm_ids.push(interner.intern(&norm_s));
        lemma_ids.push(interner.intern(lemma));
        norm_lemma_ids.push(interner.intern(&norm_l));
        after_ids.push(interner.intern(norm_after.as_ref()));
        gloss_ids.push(interner.intern(gloss));
        morph_code_ids.push(interner.intern(morph));
        morph_bits.push(mb.0);
        strong_ids.push(interner.intern(&strong));
        domain_ids.push(interner.intern(domain));
        syntax_role_ids.push(interner.intern(role));
        token_verse_idx.push(vidx);
    }

    if let Some(prev) = cur_vid {
        let len = (surface_ids.len() as u32 - cur_start) as u16;
        verses.push(VerseSpan { verse_id: prev, token_start: cur_start, token_len: len });
    }

    Ok(TextPackData {
        manifest: PackManifest {
            id: "macula-greek-n1904".into(),
            code: "N1904".into(),
            title: "Nestle 1904 Greek NT (MACULA)".into(),
            kind: PackKind::BibleText,
            language: "grc".into(),
            is_rtl: false,
            has_morphology: true,
            license: "CC BY 4.0".into(),
            attribution: "Clear Bible MACULA Greek (Nestle 1904 + BSB Glosses + UBS MARBLE Domains)".into(),
            source_url: "https://github.com/Clear-Bible/macula-greek".into(),
        },
        strings: interner.strings,
        verses,
        surface_ids,
        norm_ids,
        lemma_ids,
        norm_lemma_ids,
        after_ids,
        gloss_ids,
        morph_code_ids,
        morph_bits,
        strong_ids,
        domain_ids,
        syntax_role_ids,
        token_verse_idx,
    })
}

fn compile_macula_hebrew(path: &Path) -> Result<TextPackData, Box<dyn std::error::Error>> {
    let content = fs::read_to_string(path)?;
    let mut lines = content.lines();
    let header_line = lines.next().ok_or("Empty TSV")?;
    let cols: HashMap<&str, usize> = header_line
        .split('\t')
        .enumerate()
        .map(|(i, name)| (name.trim(), i))
        .collect();

    let mut interner = StringInterner::default();
    let mut verses: Vec<VerseSpan> = Vec::with_capacity(24_000);
    let mut surface_ids = Vec::with_capacity(480_000);
    let mut norm_ids = Vec::with_capacity(480_000);
    let mut lemma_ids = Vec::with_capacity(480_000);
    let mut norm_lemma_ids = Vec::with_capacity(480_000);
    let mut after_ids = Vec::with_capacity(480_000);
    let mut gloss_ids = Vec::with_capacity(480_000);
    let mut morph_code_ids = Vec::with_capacity(480_000);
    let mut morph_bits = Vec::with_capacity(480_000);
    let mut strong_ids = Vec::with_capacity(480_000);
    let mut domain_ids = Vec::with_capacity(480_000);
    let mut syntax_role_ids = Vec::with_capacity(480_000);
    let mut token_verse_idx = Vec::with_capacity(480_000);

    let mut cur_vid: Option<VerseId> = None;
    let mut cur_start: u32 = 0;

    for line in lines {
        if line.is_empty() { continue; }
        let row = TsvRow { cols: &cols, fields: line.split('\t').collect() };
        let Some(vid) = parse_macula_ref(row.get("ref")) else { continue; };

        if cur_vid != Some(vid) {
            if let Some(prev) = cur_vid {
                let len = (surface_ids.len() as u32 - cur_start) as u16;
                verses.push(VerseSpan { verse_id: prev, token_start: cur_start, token_len: len });
            }
            cur_vid = Some(vid);
            cur_start = surface_ids.len() as u32;
        }
        let vidx = verses.len() as u32;

        let text = row.get("text");
        let after_raw = row.get_raw("after", "");
        let lemma = {
            let l = row.get("lemma");
            if l.is_empty() { row.get("stronglemma") } else { l }
        };
        let gloss = {
            let g = row.get("gloss");
            if g.is_empty() { row.get("english") } else { g }
        };
        let strong_raw = row.get("strongnumberx");
        let digits: String = strong_raw.chars().take_while(|c| c.is_ascii_digit()).collect();
        let strong = if !digits.is_empty() {
            format!("H{}", digits.parse::<u32>().unwrap_or(0))
        } else {
            String::new()
        };
        let morph = row.get("morph");
        // Store aligned LXX Greek equivalent directly in `domain` field for Hebrew->LXX bridging!
        let lxx_grk = row.get("greek");
        let lxx_str = row.get("greekstrong");
        let domain = if !lxx_grk.is_empty() {
            if !lxx_str.is_empty() {
                format!("LXX:{lxx_grk}|G{lxx_str}")
            } else {
                format!("LXX:{lxx_grk}")
            }
        } else {
            row.get("lexdomain").to_string()
        };
        let role = row.get("transliteration");

        let mb = MorphBits::from_macula_hebrew(
            row.get("lang"),
            row.get("pos"),
            row.get("class"),
            row.get("stem"),
            row.get("type"),
            row.get("person"),
            row.get("gender"),
            row.get("number"),
            row.get("state"),
        );

        let norm_s = normalize_hebrew(text);
        let norm_l = normalize_hebrew(lemma);

        surface_ids.push(interner.intern(text));
        norm_ids.push(interner.intern(&norm_s));
        lemma_ids.push(interner.intern(lemma));
        norm_lemma_ids.push(interner.intern(&norm_l));
        let norm_after = scriptureworks_core::pack::normalize_token_after("heb", after_raw);
        after_ids.push(interner.intern(norm_after.as_ref()));
        gloss_ids.push(interner.intern(gloss));
        morph_code_ids.push(interner.intern(morph));
        morph_bits.push(mb.0);
        strong_ids.push(interner.intern(&strong));
        domain_ids.push(interner.intern(&domain));
        syntax_role_ids.push(interner.intern(role));
        token_verse_idx.push(vidx);
    }

    if let Some(prev) = cur_vid {
        let len = (surface_ids.len() as u32 - cur_start) as u16;
        verses.push(VerseSpan { verse_id: prev, token_start: cur_start, token_len: len });
    }

    Ok(TextPackData {
        manifest: PackManifest {
            id: "macula-hebrew-wlc".into(),
            code: "WLC".into(),
            title: "Westminster Leningrad Codex (MACULA Hebrew OT)".into(),
            kind: PackKind::BibleText,
            language: "heb".into(),
            is_rtl: true,
            has_morphology: true,
            license: "CC BY 4.0".into(),
            attribution: "Clear Bible MACULA Hebrew (WLC + OSHB Morphology + Groves Syntax + UBS SDBH)".into(),
            source_url: "https://github.com/Clear-Bible/macula-hebrew".into(),
        },
        strings: interner.strings,
        verses,
        surface_ids,
        norm_ids,
        lemma_ids,
        norm_lemma_ids,
        after_ids,
        gloss_ids,
        morph_code_ids,
        morph_bits,
        strong_ids,
        domain_ids,
        syntax_role_ids,
        token_verse_idx,
    })
}

/// Compiles Rahlfs 1935 Septuagint (canonical 39 OT books) from eliranwong/LXX-Rahlfs-1935 parallel CSVs.
fn compile_lxx(raw_dir: &Path) -> Result<TextPackData, Box<dyn std::error::Error>> {
    // Load token_id -> VerseId boundary markers from lxx-versification.csv
    let vers_raw = fs::read_to_string(raw_dir.join("lxx-versification.csv"))?;
    let mut boundaries: HashMap<u32, Option<VerseId>> = HashMap::new();
    for line in vers_raw.lines() {
        let mut p = line.split('\t');
        let Some(id_s) = p.next() else { continue; };
        let Some(ref_s) = p.next() else { continue; };
        let Ok(tid) = id_s.trim().parse::<u32>() else { continue; };
        let cleaned = ref_s.trim().trim_start_matches('†');
        let mut nums = cleaned.split('.');
        let b = nums.next().and_then(|x| x.parse::<u8>().ok()).unwrap_or(0);
        let c = nums.next().and_then(|x| x.parse::<u16>().ok()).unwrap_or(0);
        let v = nums.next().and_then(|x| x.parse::<u16>().ok()).unwrap_or(0);
        if (1..=39).contains(&b) && c > 0 && v > 0 {
            boundaries.insert(tid, Some(VerseId::new(b, c, v)));
        } else {
            // Non-canonical / deuterocanonical or alternate recension: pause emission
            boundaries.insert(tid, None);
        }
    }

    let text_raw = fs::read_to_string(raw_dir.join("lxx-text.csv"))?;
    let lex_raw = fs::read_to_string(raw_dir.join("lxx-lexemes.csv"))?;
    let morph_raw = fs::read_to_string(raw_dir.join("lxx-morph.csv"))?;
    let gloss_raw = fs::read_to_string(raw_dir.join("lxx-gloss.csv"))?;

    let mut lex_lines = lex_raw.lines();
    let mut morph_lines = morph_raw.lines();
    let mut gloss_lines = gloss_raw.lines();

    let mut interner = StringInterner::default();
    let space_id = interner.intern(" ");
    let mut verses: Vec<VerseSpan> = Vec::with_capacity(24_000);
    let mut seen_verses: HashMap<VerseId, bool> = HashMap::with_capacity(24_000);

    let mut surface_ids = Vec::with_capacity(480_000);
    let mut norm_ids = Vec::with_capacity(480_000);
    let mut lemma_ids = Vec::with_capacity(480_000);
    let mut norm_lemma_ids = Vec::with_capacity(480_000);
    let mut after_ids = Vec::with_capacity(480_000);
    let mut gloss_ids = Vec::with_capacity(480_000);
    let mut morph_code_ids = Vec::with_capacity(480_000);
    let mut morph_bits = Vec::with_capacity(480_000);
    let mut strong_ids = Vec::with_capacity(480_000);
    let mut domain_ids = Vec::with_capacity(480_000);
    let mut syntax_role_ids = Vec::with_capacity(480_000);
    let mut token_verse_idx = Vec::with_capacity(480_000);

    let mut cur_vid: Option<VerseId> = None;
    let mut cur_start: u32 = 0;

    for tline in text_raw.lines() {
        let lline = lex_lines.next().unwrap_or("");
        let mline = morph_lines.next().unwrap_or("");
        let gline = gloss_lines.next().unwrap_or("");

        let mut tp = tline.split('\t');
        let Ok(seq_id) = tp.next().unwrap_or("").trim().parse::<u32>() else { continue; };
        let _col2 = tp.next();
        let surface = tp.next().unwrap_or("").trim();
        if surface.is_empty() { continue; }

        if let Some(boundary) = boundaries.get(&seq_id) {
            if let Some(prev) = cur_vid {
                let len = (surface_ids.len() as u32 - cur_start) as u16;
                if len > 0 {
                    verses.push(VerseSpan { verse_id: prev, token_start: cur_start, token_len: len });
                }
            }
            // Avoid duplicate alternate recensions (e.g. JoshA/JudgA after JoshB/JudgB)
            cur_vid = match boundary {
                Some(vid) if !seen_verses.contains_key(vid) => {
                    seen_verses.insert(*vid, true);
                    Some(*vid)
                }
                _ => None,
            };
            cur_start = surface_ids.len() as u32;
        }

        let Some(_active_vid) = cur_vid else { continue; };
        let vidx = verses.len() as u32;

        let lemma = lline.split('\t').nth(1).unwrap_or("").trim();
        let morph = mline.split('\t').nth(1).unwrap_or("").trim();
        let gloss_raw_s = gline.split('\t').nth(1).unwrap_or("").trim();
        let gloss = gloss_raw_s.replace("<br>", " ");

        let mb = MorphBits::from_lxx_code(morph);
        let norm_s = normalize_greek(surface);
        let norm_l = normalize_greek(lemma);

        surface_ids.push(interner.intern(surface));
        norm_ids.push(interner.intern(&norm_s));
        lemma_ids.push(interner.intern(lemma));
        norm_lemma_ids.push(interner.intern(&norm_l));
        after_ids.push(space_id);
        gloss_ids.push(interner.intern(&gloss));
        morph_code_ids.push(interner.intern(morph));
        morph_bits.push(mb.0);
        strong_ids.push(0);
        domain_ids.push(0);
        syntax_role_ids.push(0);
        token_verse_idx.push(vidx);
    }

    if let Some(prev) = cur_vid {
        let len = (surface_ids.len() as u32 - cur_start) as u16;
        if len > 0 {
            verses.push(VerseSpan { verse_id: prev, token_start: cur_start, token_len: len });
        }
    }

    Ok(TextPackData {
        manifest: PackManifest {
            id: "rahlfs-lxx-1935".into(),
            code: "LXX".into(),
            title: "Rahlfs Septuagint (Greek OT + CATSS Morphology)".into(),
            kind: PackKind::BibleText,
            language: "grc".into(),
            is_rtl: false,
            has_morphology: true,
            license: "CC BY-NC-SA 4.0".into(),
            attribution: "Rahlfs 1935 LXX + UPenn CATSS Morphology (via eliranwong/LXX-Rahlfs-1935, Non-Commercial)".into(),
            source_url: "https://github.com/eliranwong/LXX-Rahlfs-1935".into(),
        },
        strings: interner.strings,
        verses,
        surface_ids,
        norm_ids,
        lemma_ids,
        norm_lemma_ids,
        after_ids,
        gloss_ids,
        morph_code_ids,
        morph_bits,
        strong_ids,
        domain_ids,
        syntax_role_ids,
        token_verse_idx,
    })
}

/// Compiles CNTR Statistical Restoration Greek NT (`cntr-SR.tsv`).
fn compile_cntr_sr(path: &Path) -> Result<TextPackData, Box<dyn std::error::Error>> {
    let content = fs::read_to_string(path)?;
    let mut lines = content.lines();
    let _header = lines.next();

    let mut interner = StringInterner::default();
    let space_id = interner.intern(" ");
    let mut verses: Vec<VerseSpan> = Vec::with_capacity(8000);
    let mut surface_ids = Vec::with_capacity(140_000);
    let mut norm_ids = Vec::with_capacity(140_000);
    let mut lemma_ids = Vec::with_capacity(140_000);
    let mut norm_lemma_ids = Vec::with_capacity(140_000);
    let mut after_ids = Vec::with_capacity(140_000);
    let mut gloss_ids = Vec::with_capacity(140_000);
    let mut morph_code_ids = Vec::with_capacity(140_000);
    let mut morph_bits = Vec::with_capacity(140_000);
    let mut strong_ids = Vec::with_capacity(140_000);
    let mut domain_ids = Vec::with_capacity(140_000);
    let mut syntax_role_ids = Vec::with_capacity(140_000);
    let mut token_verse_idx = Vec::with_capacity(140_000);

    let mut cur_vid: Option<VerseId> = None;
    let mut cur_start: u32 = 0;

    for line in lines {
        if line.is_empty() { continue; }
        let f: Vec<&str> = line.split('\t').collect();
        if f.len() < 7 { continue; }
        // Verse format: BBCCCVVV e.g. 40001001
        let Ok(vnum_all) = f[0].trim().parse::<u32>() else { continue; };
        let b = (vnum_all / 1_000_000) as u8;
        let c = ((vnum_all / 1_000) % 1_000) as u16;
        let v = (vnum_all % 1_000) as u16;
        if !(40..=66).contains(&b) { continue; }
        let vid = VerseId::new(b, c, v);

        if cur_vid != Some(vid) {
            if let Some(prev) = cur_vid {
                let len = (surface_ids.len() as u32 - cur_start) as u16;
                verses.push(VerseSpan { verse_id: prev, token_start: cur_start, token_len: len });
            }
            cur_vid = Some(vid);
            cur_start = surface_ids.len() as u32;
        }
        let vidx = verses.len() as u32;

        let raw_mod = f[1].trim().trim_start_matches(['¶', '˚']);
        let lemma = f[3].trim();
        let esn: u32 = f[4].trim().parse().unwrap_or(0);
        let strong = if esn >= 10 { format!("G{}", esn / 10) } else { String::new() };
        let role = f[5].trim();
        let morph_raw = f[6].trim();
        let morph_code = format!("{role}-{morph_raw}");
        let mb = MorphBits::from_cntr_sr(role, morph_raw);

        let norm_s = normalize_greek(raw_mod);
        let norm_l = normalize_greek(lemma);

        surface_ids.push(interner.intern(raw_mod));
        norm_ids.push(interner.intern(&norm_s));
        lemma_ids.push(interner.intern(lemma));
        norm_lemma_ids.push(interner.intern(&norm_l));
        after_ids.push(space_id);
        gloss_ids.push(0);
        morph_code_ids.push(interner.intern(&morph_code));
        morph_bits.push(mb.0);
        strong_ids.push(interner.intern(&strong));
        domain_ids.push(0);
        syntax_role_ids.push(interner.intern(role));
        token_verse_idx.push(vidx);
    }

    if let Some(prev) = cur_vid {
        let len = (surface_ids.len() as u32 - cur_start) as u16;
        verses.push(VerseSpan { verse_id: prev, token_start: cur_start, token_len: len });
    }

    Ok(TextPackData {
        manifest: PackManifest {
            id: "cntr-srgnt".into(),
            code: "SRGNT".into(),
            title: "Statistical Restoration Greek NT (CNTR)".into(),
            kind: PackKind::BibleText,
            language: "grc".into(),
            is_rtl: false,
            has_morphology: true,
            license: "CC BY 4.0".into(),
            attribution: "Alan Bunning / Center for New Testament Restoration (greekcntr.org)".into(),
            source_url: "https://github.com/Center-for-New-Testament-Restoration/SR".into(),
        },
        strings: interner.strings,
        verses,
        surface_ids,
        norm_ids,
        lemma_ids,
        norm_lemma_ids,
        after_ids,
        gloss_ids,
        morph_code_ids,
        morph_bits,
        strong_ids,
        domain_ids,
        syntax_role_ids,
        token_verse_idx,
    })
}

#[derive(Deserialize)]
struct HelloAoSimple {
    books: Vec<HelloAoBook>,
}

#[derive(Deserialize)]
struct HelloAoBook {
    id: String,
    chapters: Vec<HelloAoChapterWrap>,
}

#[derive(Deserialize)]
struct HelloAoChapterWrap {
    chapter: HelloAoChapter,
}

#[derive(Deserialize)]
struct HelloAoChapter {
    number: u16,
    content: Vec<HelloAoContent>,
}

#[derive(Deserialize)]
struct HelloAoContent {
    #[serde(rename = "type")]
    kind: String,
    number: Option<u16>,
    text: Option<String>,
}

fn compile_helloao_simple(
    path: &Path,
    code: &str,
    title: &str,
    license: &str,
    attribution: &str,
    source_url: &str,
) -> Result<TextPackData, Box<dyn std::error::Error>> {
    let content = fs::read_to_string(path)?;
    let doc: HelloAoSimple = serde_json::from_str(&content)?;

    let mut interner = StringInterner::default();
    let mut verses: Vec<VerseSpan> = Vec::with_capacity(31_500);
    let mut surface_ids = Vec::with_capacity(800_000);
    let mut norm_ids = Vec::with_capacity(800_000);
    let mut lemma_ids = Vec::with_capacity(800_000);
    let mut norm_lemma_ids = Vec::with_capacity(800_000);
    let mut after_ids = Vec::with_capacity(800_000);
    let mut gloss_ids = Vec::with_capacity(800_000);
    let mut morph_code_ids = Vec::with_capacity(800_000);
    let mut morph_bits = Vec::with_capacity(800_000);
    let mut strong_ids = Vec::with_capacity(800_000);
    let mut domain_ids = Vec::with_capacity(800_000);
    let mut syntax_role_ids = Vec::with_capacity(800_000);
    let mut token_verse_idx = Vec::with_capacity(800_000);

    let space_id = interner.intern(" ");

    for book in doc.books {
        let Some(book_id) = parse_book(&book.id) else { continue; };
        for cw in book.chapters {
            let chap = cw.chapter.number;
            for item in cw.chapter.content {
                if item.kind != "verse" { continue; }
                let (Some(vnum), Some(vtext)) = (item.number, item.text) else { continue; };
                let vid = VerseId::new(book_id, chap, vnum);
                let vidx = verses.len() as u32;
                let start = surface_ids.len() as u32;

                let cleaned = vtext.replace('\n', " ");
                let words: Vec<&str> = cleaned.split_whitespace().collect();
                for (wi, word) in words.iter().enumerate() {
                    let norm = normalize_for_search("eng", word);
                    surface_ids.push(interner.intern(word));
                    norm_ids.push(interner.intern(&norm));
                    lemma_ids.push(0);
                    norm_lemma_ids.push(0);
                    after_ids.push(if wi + 1 < words.len() { space_id } else { 0 });
                    gloss_ids.push(0);
                    morph_code_ids.push(0);
                    morph_bits.push(0);
                    strong_ids.push(0);
                    domain_ids.push(0);
                    syntax_role_ids.push(0);
                    token_verse_idx.push(vidx);
                }

                let len = (surface_ids.len() as u32 - start) as u16;
                verses.push(VerseSpan { verse_id: vid, token_start: start, token_len: len });
            }
        }
    }

    Ok(TextPackData {
        manifest: PackManifest {
            id: format!("helloao-{}", code.to_ascii_lowercase()),
            code: code.to_string(),
            title: title.to_string(),
            kind: PackKind::BibleText,
            language: "eng".into(),
            is_rtl: false,
            has_morphology: false,
            license: license.to_string(),
            attribution: attribution.to_string(),
            source_url: source_url.to_string(),
        },
        strings: interner.strings,
        verses,
        surface_ids,
        norm_ids,
        lemma_ids,
        norm_lemma_ids,
        after_ids,
        gloss_ids,
        morph_code_ids,
        morph_bits,
        strong_ids,
        domain_ids,
        syntax_role_ids,
        token_verse_idx,
    })
}

#[derive(Deserialize)]
struct UbsRawEntry {
    #[serde(rename = "Lemma", default)]
    lemma: String,
    #[serde(rename = "StrongCodes", default)]
    strong_codes: Option<Vec<String>>,
    #[serde(rename = "BaseForms", default)]
    base_forms: Option<Vec<UbsBaseForm>>,
}

#[derive(Deserialize)]
struct UbsBaseForm {
    #[serde(rename = "LEXMeanings", default)]
    lex_meanings: Option<Vec<UbsMeaning>>,
}

#[derive(Deserialize)]
struct UbsMeaning {
    #[serde(rename = "LEXDomains", default)]
    domains: Option<Vec<UbsDomain>>,
    #[serde(rename = "LEXSubDomains", default)]
    sub_domains: Option<Vec<UbsDomain>>,
    #[serde(rename = "LEXSenses", default)]
    senses: Option<Vec<UbsSense>>,
}

#[derive(Deserialize)]
struct UbsDomain {
    #[serde(rename = "Domain", default)]
    domain: String,
}

#[derive(Deserialize)]
struct UbsSense {
    #[serde(rename = "DefinitionShort", default)]
    def_short: String,
    #[serde(rename = "DefinitionLong", default)]
    def_long: String,
    #[serde(rename = "Glosses", default)]
    glosses: Option<Vec<String>>,
}

fn compile_ubs_dictionary(
    path: &Path,
    code: &str,
    title: &str,
    lang: &str,
    strong_prefix: &str,
) -> Result<LexiconPackData, Box<dyn std::error::Error>> {
    let raw = fs::read_to_string(path)?;
    let items: Vec<UbsRawEntry> = serde_json::from_str(&raw)?;
    let mut entries = Vec::with_capacity(items.len());

    for item in items {
        if item.lemma.is_empty() { continue; }
        let norm_headword = normalize_for_search(lang, &item.lemma);
        let strongs: Vec<String> = item
            .strong_codes
            .unwrap_or_default()
            .into_iter()
            .filter_map(|s| {
                let digits: String = s.chars().filter(|c| c.is_ascii_digit()).collect();
                if digits.is_empty() {
                    None
                } else {
                    Some(format!("{}{}", strong_prefix, digits.parse::<u32>().unwrap_or(0)))
                }
            })
            .collect();

        let mut senses = Vec::new();
        let mut summary_glosses = Vec::new();
        for bf in item.base_forms.unwrap_or_default() {
            for m in bf.lex_meanings.unwrap_or_default() {
                let mut dom_parts = Vec::new();
                for d in m.domains.unwrap_or_default() {
                    if !d.domain.is_empty() { dom_parts.push(d.domain); }
                }
                for sd in m.sub_domains.unwrap_or_default() {
                    if !sd.domain.is_empty() { dom_parts.push(sd.domain); }
                }
                let domain = dom_parts.join(" › ");

                for s in m.senses.unwrap_or_default() {
                    let glosses = s.glosses.unwrap_or_default();
                    for g in glosses.iter().take(2) {
                        if summary_glosses.len() < 4 && !summary_glosses.contains(g) {
                            summary_glosses.push(g.clone());
                        }
                    }
                    let definition = if !s.def_short.is_empty() {
                        s.def_short
                    } else {
                        s.def_long
                    };
                    if !definition.is_empty() || !glosses.is_empty() {
                        senses.push(LexiconSense { domain: domain.clone(), glosses, definition });
                    }
                }
            }
        }

        let summary = summary_glosses.join(", ");
        entries.push(LexiconEntry {
            headword: item.lemma,
            norm_headword,
            strongs,
            summary,
            senses,
        });
    }

    Ok(LexiconPackData {
        manifest: PackManifest {
            id: code.to_ascii_lowercase(),
            code: code.to_string(),
            title: title.to_string(),
            kind: PackKind::Lexicon,
            language: lang.to_string(),
            is_rtl: lang == "heb",
            has_morphology: false,
            license: "CC BY-SA 4.0".into(),
            attribution: "United Bible Societies Open License Dictionaries (github.com/ubsicap/ubs-open-license)".into(),
            source_url: "https://github.com/ubsicap/ubs-open-license".into(),
        },
        entries,
    })
}

/// Compiles Abbott-Smith Manual Greek Lexicon (1922) TEI XML — preserving glosses, definitions, and Hebrew/LXX equivalents!
fn compile_abbott_smith(path: &Path) -> Result<LexiconPackData, Box<dyn std::error::Error>> {
    let raw = fs::read_to_string(path)?;
    let mut reader = Reader::from_str(&raw);
    reader.config_mut().trim_text(false);

    let mut entries = Vec::with_capacity(5600);
    let mut in_entry = false;
    let mut in_gloss = false;
    let mut in_heb = false;
    let mut cur_lemma = String::new();
    let mut cur_strong = String::new();
    let mut cur_glosses: Vec<String> = Vec::new();
    let mut cur_hebs: Vec<String> = Vec::new();
    let mut cur_body = String::new();
    let mut cur_gloss_buf = String::new();
    let mut cur_heb_buf = String::new();

    loop {
        match reader.read_event() {
            Ok(Event::Start(ref e)) => match e.name().as_ref() {
                b"entry" => {
                    in_entry = true;
                    cur_lemma.clear();
                    cur_strong.clear();
                    cur_glosses.clear();
                    cur_hebs.clear();
                    cur_body.clear();
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"lemma" => cur_lemma = attr.unescape_value().unwrap_or_default().into_owned(),
                            b"strong" => cur_strong = attr.unescape_value().unwrap_or_default().into_owned(),
                            _ => {}
                        }
                    }
                }
                b"gloss" if in_entry => {
                    in_gloss = true;
                    cur_gloss_buf.clear();
                }
                b"foreign" if in_entry => {
                    let is_h = e.attributes().flatten().any(|a| {
                        a.key.as_ref() == b"xml:lang"
                            && a.unescape_value().map(|v| v == "heb").unwrap_or(false)
                    });
                    if is_h {
                        in_heb = true;
                        cur_heb_buf.clear();
                    }
                }
                _ => {}
            },
            Ok(Event::Text(ref t)) if in_entry => {
                let txt = t.unescape().unwrap_or_default();
                if in_gloss {
                    cur_gloss_buf.push_str(&txt);
                }
                if in_heb {
                    cur_heb_buf.push_str(&txt);
                }
                if cur_body.len() < 1100 {
                    cur_body.push_str(&txt);
                }
            }
            Ok(Event::End(ref e)) => match e.name().as_ref() {
                b"gloss" if in_gloss => {
                    in_gloss = false;
                    let g = cur_gloss_buf.trim().to_string();
                    if !g.is_empty() && !cur_glosses.contains(&g) && cur_glosses.len() < 8 {
                        cur_glosses.push(g);
                    }
                }
                b"foreign" if in_heb => {
                    in_heb = false;
                    let h = cur_heb_buf.trim().to_string();
                    if !h.is_empty() && !cur_hebs.contains(&h) && cur_hebs.len() < 8 {
                        cur_hebs.push(h);
                    }
                }
                b"entry" if in_entry => {
                    in_entry = false;
                    if !cur_lemma.is_empty() {
                        let norm_headword = normalize_greek(&cur_lemma);
                        let strongs = if !cur_strong.is_empty() {
                            vec![cur_strong.clone()]
                        } else {
                            Vec::new()
                        };
                        let compact_body: String = cur_body
                            .split_whitespace()
                            .collect::<Vec<_>>()
                            .join(" ")
                            .chars()
                            .take(900)
                            .collect();
                        let mut senses = Vec::new();
                        if !cur_hebs.is_empty() {
                            senses.push(LexiconSense {
                                domain: "LXX / Hebrew Equivalents".into(),
                                glosses: cur_hebs.clone(),
                                definition: format!("Septuagint corresponds to Hebrew: {}", cur_hebs.join(", ")),
                            });
                        }
                        senses.push(LexiconSense {
                            domain: "Abbott-Smith (1922)".into(),
                            glosses: cur_glosses.clone(),
                            definition: compact_body,
                        });
                        entries.push(LexiconEntry {
                            headword: cur_lemma.clone(),
                            norm_headword,
                            strongs,
                            summary: cur_glosses.iter().take(4).cloned().collect::<Vec<_>>().join(", "),
                            senses,
                        });
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
    }

    Ok(LexiconPackData {
        manifest: PackManifest {
            id: "abbott-smith".into(),
            code: "ABBOTT".into(),
            title: "Abbott-Smith Manual Greek Lexicon (1922)".into(),
            kind: PackKind::Lexicon,
            language: "grc".into(),
            is_rtl: false,
            has_morphology: false,
            license: "Public Domain".into(),
            attribution: "G. Abbott-Smith (1922) TEI XML via Translatable Exegetical Tools".into(),
            source_url: "https://github.com/translatable-exegetical-tools/Abbott-Smith".into(),
        },
        entries,
    })
}

/// Compiles OpenBible / TSK cross-references (~340,000 ranked verse links).
fn compile_cross_refs(path: &Path) -> Result<CrossRefPackData, Box<dyn std::error::Error>> {
    let raw = fs::read_to_string(path)?;
    let mut map: BTreeMap<u32, Vec<CrossRefEdge>> = BTreeMap::new();

    for line in raw.lines().skip(1) {
        let mut p = line.split('\t');
        let (Some(from_s), Some(to_s), Some(votes_s)) = (p.next(), p.next(), p.next()) else {
            continue;
        };
        let Some(from_vid) = parse_dotted_ref(from_s) else { continue; };
        let (to_start, to_end) = if let Some((a, b)) = to_s.split_once('-') {
            let Some(va) = parse_dotted_ref(a) else { continue; };
            let vb = parse_dotted_ref(b).unwrap_or(va);
            (va.raw(), vb.raw())
        } else {
            let Some(va) = parse_dotted_ref(to_s) else { continue; };
            (va.raw(), va.raw())
        };
        let votes: i16 = votes_s.trim().parse::<i32>().unwrap_or(0).clamp(i16::MIN as i32, i16::MAX as i32) as i16;
        if votes < 0 { continue; }
        map.entry(from_vid.raw()).or_default().push(CrossRefEdge { to_start, to_end, votes });
    }

    let mut entries = Vec::with_capacity(map.len());
    for (k, mut list) in map {
        list.sort_by(|a, b| b.votes.cmp(&a.votes));
        list.truncate(25); // Top 25 highest-ranked cross-references per verse
        entries.push((k, list));
    }

    Ok(CrossRefPackData {
        manifest: PackManifest {
            id: "openbible-xrefs".into(),
            code: "XREFS".into(),
            title: "Treasury of Scripture Knowledge / OpenBible Ranked Cross-References".into(),
            kind: PackKind::CrossRefs,
            language: "mul".into(),
            is_rtl: false,
            has_morphology: false,
            license: "CC BY 4.0".into(),
            attribution: "OpenBible.info Cross-References (Treasury of Scripture Knowledge + crowd votes)".into(),
            source_url: "https://www.openbible.info/labs/cross-references/".into(),
        },
        entries,
    })
}

/// Compiles Ancient Church Fathers & Medieval Catena commentaries from HistoricalChristianFaith SQLite.
fn compile_fathers(path: &Path) -> Result<CommentaryPackData, Box<dyn std::error::Error>> {
    let conn = Connection::open(path)?;

    // Build author table
    let mut author_map: HashMap<String, u16> = HashMap::new();
    let mut authors: Vec<CommentaryAuthor> = Vec::new();
    {
        let mut stmt = conn.prepare("SELECT name, default_year, father_category FROM father_meta")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1).unwrap_or_default(),
                r.get::<_, String>(2).unwrap_or_default(),
            ))
        })?;
        for row in rows.flatten() {
            let (name, year, cat) = row;
            if !author_map.contains_key(&name) {
                let id = authors.len() as u16;
                author_map.insert(name.clone(), id);
                let era = if !year.is_empty() {
                    format!("AD {year}")
                } else {
                    cat
                };
                authors.push(CommentaryAuthor { name, era });
            }
        }
    }

    let mut map: BTreeMap<u32, Vec<(i32, CommentaryItem)>> = BTreeMap::new();
    {
        // Prioritize classic early church & medieval catena voices (<= AD 1300)
        let mut stmt = conn.prepare(
            "SELECT father_name, ts, book, location_start, txt, source_title
             FROM commentary
             WHERE ts > 0 AND ts <= 1300 AND txt IS NOT NULL AND length(txt) > 30
             ORDER BY ts ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i32>(1).unwrap_or(500),
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3).unwrap_or(0),
                r.get::<_, String>(4)?,
                r.get::<_, String>(5).unwrap_or_default(),
            ))
        })?;

        for row in rows.flatten() {
            let (father, ts, book_s, loc, txt, work) = row;
            let Some(book_id) = parse_book(&book_s) else { continue; };
            let chap = (loc / 1_000_000) as u16;
            let verse = (loc % 1_000_000) as u16;
            if chap == 0 || chap > 511 || verse == 0 || verse > 511 { continue; }
            let vid = VerseId::new(book_id, chap, verse);

            let author_id = if let Some(&aid) = author_map.get(&father) {
                aid
            } else {
                let aid = authors.len() as u16;
                author_map.insert(father.clone(), aid);
                authors.push(CommentaryAuthor {
                    name: father,
                    era: format!("AD {ts}"),
                });
                aid
            };

            let list = map.entry(vid.raw()).or_default();
            if list.len() >= 7 {
                // Keep up to 7 chronologically diverse patristic voices per verse
                continue;
            }
            // Avoid duplicating the same father twice on the same verse
            if list.iter().any(|(_, it)| it.author_id == author_id) {
                continue;
            }

            let cleaned: String = txt
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .chars()
                .take(720)
                .collect();

            list.push((
                ts,
                CommentaryItem {
                    author_id,
                    work: work.chars().take(100).collect(),
                    text: cleaned,
                },
            ));
        }
    }

    let entries: Vec<(u32, Vec<CommentaryItem>)> = map
        .into_iter()
        .map(|(v, mut items)| {
            items.sort_by_key(|(ts, _)| *ts);
            (v, items.into_iter().map(|(_, it)| it).collect())
        })
        .collect();

    Ok(CommentaryPackData {
        manifest: PackManifest {
            id: "church-fathers".into(),
            code: "FATHERS".into(),
            title: "Ancient Church Fathers & Patristic Catenae (AD 50–1300)".into(),
            kind: PackKind::Commentary,
            language: "eng".into(),
            is_rtl: false,
            has_morphology: false,
            license: "Public Domain / Open Source".into(),
            attribution: "Historical Christian Faith Commentaries Database (github.com/HistoricalChristianFaith/Commentaries-Database)".into(),
            source_url: "https://github.com/HistoricalChristianFaith/Commentaries-Database".into(),
        },
        authors,
        entries,
    })
}

/// Compiles STEPBible TIPNR Proper Nouns (People & Places with bios & verse occurrence index).
fn compile_tipnr(path: &Path) -> Result<EntityPackData, Box<dyn std::error::Error>> {
    let raw = fs::read_to_string(path)?;
    let mut entities: Vec<EntityEntry> = Vec::with_capacity(4500);
    let mut current_section = String::from("Person");
    let mut current: Option<EntityEntry> = None;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("$==========") {
            if let Some(ent) = current.take() {
                if !ent.verses.is_empty() {
                    entities.push(ent);
                }
            }
            if trimmed.contains("PLACE") {
                current_section = "Place".into();
            } else if trimmed.contains("OTHER") {
                current_section = "Other".into();
            } else {
                current_section = "Person".into();
            }
            continue;
        }

        // Sub-lines for current entity
        if let Some(ref mut ent) = current {
            if let Some(short_bio) = trimmed.strip_prefix("@Short=") {
                let s = short_bio.trim();
                if !s.is_empty() {
                    ent.description = s.to_string();
                }
                continue;
            }
            if let Some(brief_bio) = trimmed.strip_prefix("@Brief=") {
                if ent.description.is_empty() {
                    let s = brief_bio.trim();
                    if !s.is_empty() {
                        ent.description = s.to_string();
                    }
                }
                continue;
            }
            if trimmed.starts_with("– Named") || trimmed.starts_with("– Greek") || trimmed.starts_with("- Named") || trimmed.starts_with("- Greek") {
                let cols: Vec<&str> = line.split('\t').collect();
                if let Some(ref_col) = cols.get(4) {
                    for token in ref_col.split(';') {
                        if let Some(vid) = parse_dotted_ref(token.trim()) {
                            let vraw = vid.raw();
                            if !ent.verses.contains(&vraw) {
                                ent.verses.push(vraw);
                            }
                        }
                    }
                }
                continue;
            }
            if trimmed.starts_with('@') || trimmed.starts_with('–') {
                continue;
            }
        }

        // Potential new entity header row: `Name@Ref=Strong\tShortDesc\t...`
        if line.contains('@') && line.contains('\t') && !trimmed.starts_with('#') {
            let cols: Vec<&str> = line.split('\t').collect();
            let id_col = cols[0].trim();
            if let Some((name_part, rest)) = id_col.split_once('@') {
                if name_part.is_empty() || name_part.contains(' ') && name_part.len() > 35 {
                    continue;
                }
                if let Some(ent) = current.take() {
                    if !ent.verses.is_empty() {
                        entities.push(ent);
                    }
                }
                let strong = rest
                    .split_once('=')
                    .map(|(_, s)| {
                        let clean: String = s.chars().take_while(|c| c.is_ascii_alphanumeric()).collect();
                        clean
                    })
                    .unwrap_or_default();
                let desc = cols.get(1).copied().unwrap_or("").trim().to_string();
                let mut verses = Vec::new();
                // Also grab first reference from the `@Ref` part if valid
                let first_ref = rest.split(['=', '-']).next().unwrap_or("");
                if let Some(vid) = parse_dotted_ref(first_ref) {
                    verses.push(vid.raw());
                }
                current = Some(EntityEntry {
                    id: id_col.to_string(),
                    name: name_part.to_string(),
                    kind: current_section.clone(),
                    description: desc,
                    strong,
                    verses,
                });
            }
        }
    }

    if let Some(ent) = current.take() {
        if !ent.verses.is_empty() {
            entities.push(ent);
        }
    }

    Ok(EntityPackData {
        manifest: PackManifest {
            id: "stepbible-tipnr".into(),
            code: "TIPNR".into(),
            title: "STEPBible Proper Nouns (People, Places & Entities)".into(),
            kind: PackKind::Entities,
            language: "eng".into(),
            is_rtl: false,
            has_morphology: false,
            license: "CC BY 4.0".into(),
            attribution: "STEPBible.org / Tyndale House, Cambridge (CC BY 4.0)".into(),
            source_url: "https://github.com/STEPBible/STEPBible-Data".into(),
        },
        entities,
    })
}
