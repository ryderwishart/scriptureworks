use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use quick_xml::events::Event;
use quick_xml::Reader;
use scriptureworks_core::normalize::{normalize_greek, normalize_hebrew};
use scriptureworks_core::pack::{
    LexiconEntry, LexiconPack, LexiconPackData, LexiconSense, PackKind, PackManifest,
};
use serde::Deserialize;

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    let mut tag_buf = String::new();
    for ch in input.chars() {
        if ch == '<' {
            in_tag = true;
            tag_buf.clear();
            continue;
        }
        if in_tag {
            if ch == '>' {
                in_tag = false;
                let t = tag_buf.trim().to_ascii_lowercase();
                if t.starts_with("br") || t.starts_with("/p") || t.starts_with("/div") {
                    out.push('\n');
                }
            } else {
                tag_buf.push(ch);
            }
            continue;
        }
        out.push(ch);
    }
    let decoded = out
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ");

    // Collapse excess whitespace while preserving intentional single newlines
    let mut lines = Vec::new();
    for line in decoded.lines() {
        let collapsed: String = line.split_whitespace().collect::<Vec<_>>().join(" ");
        if !collapsed.is_empty() {
            lines.push(collapsed);
        }
    }
    lines.join("\n")
}

fn truncate_clean(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max_chars).collect();
    if let Some(pos) = out.rfind(' ') {
        if pos > max_chars / 2 {
            out.truncate(pos);
        }
    }
    out.push('…');
    out
}

fn norm_strong_code(raw: &str, prefix: char) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let stripped = trimmed
        .trim_start_matches(|c: char| !c.is_ascii_digit())
        .trim_end_matches(|c: char| !c.is_ascii_digit());
    let num: u32 = stripped.parse().ok()?;
    if num == 0 {
        return None;
    }
    Some(format!("{prefix}{num}"))
}

fn save_lexicon(
    out_dir: &Path,
    filename: &str,
    data: &LexiconPackData,
) -> Result<usize, Box<dyn std::error::Error>> {
    let raw = LexiconPack::to_bytes(data)?;
    let zst = zstd::encode_all(raw.as_slice(), 9)?;
    fs::write(out_dir.join(filename), &zst)?;
    println!(
        "[{:8}] {:6} entries -> {:5.2} MB raw / {:4.2} MB zst",
        data.manifest.code,
        data.entries.len(),
        raw.len() as f64 / 1_048_576.0,
        zst.len() as f64 / 1_048_576.0,
    );
    Ok(zst.len())
}

fn upsert_index(
    out_dir: &Path,
    file: &str,
    tier: &str,
    size: usize,
    manifest: &PackManifest,
) -> Result<(), Box<dyn std::error::Error>> {
    let idx_path = out_dir.join("index.json");
    let mut index: Vec<serde_json::Value> = serde_json::from_str(&fs::read_to_string(&idx_path)?)?;
    index.retain(|e| e.get("file").and_then(|v| v.as_str()) != Some(file));
    index.push(serde_json::json!({
        "file": file,
        "tier": tier,
        "size": size,
        "manifest": manifest,
    }));
    fs::write(&idx_path, serde_json::to_string_pretty(&index)?)?;
    Ok(())
}

// =============================================================================
// 1. Thayer's Greek-English Lexicon of the New Testament (1889, Public Domain)
// =============================================================================
#[derive(Deserialize)]
struct ThayerRow {
    #[serde(default)]
    strongs: Option<String>,
    #[serde(default)]
    lemma: Option<String>,
    #[serde(default)]
    lemma_normalized: Option<String>,
    #[serde(default)]
    transliteration: Option<String>,
    #[serde(default)]
    grammar: Option<String>,
    #[serde(default)]
    text: Option<String>,
}

fn compile_thayer(wave1: &Path, out_dir: &Path) -> Result<(PackManifest, usize), Box<dyn std::error::Error>> {
    let t0 = Instant::now();
    let content = fs::read_to_string(wave1.join("thayer_lexicon.jsonl"))?;
    let mut entries = Vec::new();

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(row) = serde_json::from_str::<ThayerRow>(trimmed) else {
            continue;
        };
        let raw_lemma = row
            .lemma
            .as_deref()
            .or(row.lemma_normalized.as_deref())
            .unwrap_or("")
            .trim();
        if raw_lemma.is_empty() {
            continue;
        }
        // Take primary Greek headword before comma/parenthesis for clean normalization
        let primary_hw = raw_lemma
            .split(|c: char| c == ',' || c == '(' || c == ';')
            .next()
            .unwrap_or(raw_lemma)
            .trim();
        let norm_hw = normalize_greek(primary_hw);
        let mut strongs = Vec::new();
        if let Some(st) = row.strongs.as_deref().and_then(|s| norm_strong_code(s, 'G')) {
            strongs.push(st);
        }
        let body = strip_html_tags(row.text.as_deref().unwrap_or(""));
        if body.is_empty() {
            continue;
        }
        let mut domain_label = String::new();
        if let Some(g) = row.grammar.as_deref() {
            let g = g.trim();
            if !g.is_empty() {
                domain_label.push_str(g);
            }
        }
        if let Some(tr) = row.transliteration.as_deref() {
            let tr = tr.trim();
            if !tr.is_empty() {
                if !domain_label.is_empty() {
                    domain_label.push_str(" · ");
                }
                domain_label.push_str(tr);
            }
        }

        // Split long Thayer articles into up to 4 readable sense chunks
        let cleaned = truncate_clean(&body, 2200);
        let senses = vec![LexiconSense {
            domain: domain_label,
            glosses: Vec::new(),
            definition: cleaned,
        }];

        entries.push(LexiconEntry {
            headword: primary_hw.to_string(),
            norm_headword: norm_hw,
            strongs,
            summary: truncate_clean(&body, 140),
            senses,
        });
    }

    let manifest = PackManifest {
        id: "thayer-greek-1889".into(),
        code: "THAYER".into(),
        title: "Thayer's Greek-English Lexicon of the New Testament (1889)".into(),
        kind: PackKind::Lexicon,
        language: "grc".into(),
        is_rtl: false,
        has_morphology: false,
        license: "Public Domain".into(),
        attribution: "Joseph Henry Thayer (1889) via nigelmsipa/thayers-greek-lexicon-dataset".into(),
        source_url: "https://github.com/nigelmsipa/thayers-greek-lexicon-dataset".into(),
    };
    let data = LexiconPackData {
        manifest: manifest.clone(),
        entries,
    };
    let sz = save_lexicon(out_dir, "thayer.spack", &data)?;
    println!("  (Thayer compiled in {:.0} ms)", t0.elapsed().as_millis());
    Ok((manifest, sz))
}

// =============================================================================
// 2. STEPBible Tab-Delimited Lexicons (TBESG, TBESH, TFLSJ)
// =============================================================================
fn compile_stepbible_tsv(
    paths: &[PathBuf],
    out_dir: &Path,
    out_file: &str,
    id: &str,
    code: &str,
    title: &str,
    language: &str,
    is_rtl: bool,
    strong_prefix: char,
    max_def_chars: usize,
) -> Result<(PackManifest, usize), Box<dyn std::error::Error>> {
    let t0 = Instant::now();
    let mut entries: Vec<LexiconEntry> = Vec::new();
    let mut seen_keys: HashSet<(String, String)> = HashSet::new();

    for path in paths {
        if !path.exists() {
            continue;
        }
        let content = fs::read_to_string(path)?;
        for line in content.lines() {
            if line.is_empty() || line.starts_with('#') || !line.starts_with(strong_prefix) {
                continue;
            }
            let cols: Vec<&str> = line.split('\t').collect();
            if cols.len() < 7 {
                continue;
            }
            let raw_strong = cols[0].trim();
            let headword = cols[3].trim();
            let xlit = cols[4].trim();
            let grammar = cols[5].trim();
            let gloss = cols[6].trim();
            let raw_def = cols.get(7).copied().unwrap_or("").trim();

            if headword.is_empty() {
                continue;
            }
            let norm_hw = if is_rtl {
                normalize_hebrew(headword)
            } else {
                normalize_greek(headword)
            };
            if norm_hw.is_empty() {
                continue;
            }

            let mut strongs = Vec::new();
            if let Some(st) = norm_strong_code(raw_strong, strong_prefix) {
                strongs.push(st);
            }
            // Also keep extended Strong's code if distinct (e.g. H0001G)
            let ext_code = raw_strong.to_ascii_uppercase();
            if !ext_code.is_empty() && !strongs.contains(&ext_code) {
                strongs.push(ext_code.clone());
            }

            let dedup_key = (norm_hw.clone(), strongs.first().cloned().unwrap_or_default());
            if !seen_keys.insert(dedup_key) {
                // Avoid duplicate extended entries flooding identical headwords unless distinct homonym
                if entries.last().map(|e| e.norm_headword == norm_hw).unwrap_or(false) && raw_def.len() < 80 {
                    continue;
                }
            }

            let def_clean = truncate_clean(&strip_html_tags(raw_def), max_def_chars);
            let mut domain_label = String::new();
            if !grammar.is_empty() {
                domain_label.push_str(grammar);
            }
            if !xlit.is_empty() {
                if !domain_label.is_empty() {
                    domain_label.push_str(" · ");
                }
                domain_label.push_str(xlit);
            }

            let glosses = if !gloss.is_empty() {
                vec![gloss.to_string()]
            } else {
                Vec::new()
            };

            entries.push(LexiconEntry {
                headword: headword.to_string(),
                norm_headword: norm_hw,
                strongs,
                summary: if !gloss.is_empty() {
                    gloss.to_string()
                } else {
                    truncate_clean(&def_clean, 120)
                },
                senses: vec![LexiconSense {
                    domain: domain_label,
                    glosses,
                    definition: if def_clean.is_empty() {
                        gloss.to_string()
                    } else {
                        def_clean
                    },
                }],
            });
        }
    }

    let manifest = PackManifest {
        id: id.into(),
        code: code.into(),
        title: title.into(),
        kind: PackKind::Lexicon,
        language: language.into(),
        is_rtl,
        has_morphology: false,
        license: "CC BY 4.0".into(),
        attribution: "STEPBible.org / Tyndale House, Cambridge (CC BY 4.0)".into(),
        source_url: "https://github.com/STEPBible/STEPBible-Data".into(),
    };
    let data = LexiconPackData {
        manifest: manifest.clone(),
        entries,
    };
    let sz = save_lexicon(out_dir, out_file, &data)?;
    println!("  ({code} compiled in {:.0} ms)", t0.elapsed().as_millis());
    Ok((manifest, sz))
}

// =============================================================================
// 3. Dodson Greek-English Lexicon (CC0 1.0)
// =============================================================================
fn compile_dodson(wave1: &Path, out_dir: &Path) -> Result<(PackManifest, usize), Box<dyn std::error::Error>> {
    let t0 = Instant::now();
    let xml = fs::read_to_string(wave1.join("dodson.xml"))?;
    let mut reader = Reader::from_str(&xml);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();
    let mut entries = Vec::new();

    let mut cur_strong = String::new();
    let mut cur_orth = String::new();
    let mut cur_brief = String::new();
    let mut cur_full = String::new();
    let mut active_tag: Option<String> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if name == "entry" {
                    cur_strong.clear();
                    cur_orth.clear();
                    cur_brief.clear();
                    cur_full.clear();
                    for a in e.attributes().flatten() {
                        if a.key.as_ref() == b"n" {
                            let val = String::from_utf8_lossy(&a.value);
                            if let Some((_, num_part)) = val.split_once('|') {
                                if let Some(st) = norm_strong_code(num_part, 'G') {
                                    cur_strong = st;
                                }
                            }
                        }
                    }
                } else if name == "orth" {
                    active_tag = Some("orth".into());
                } else if name == "def" {
                    let mut role = String::new();
                    for a in e.attributes().flatten() {
                        if a.key.as_ref() == b"role" {
                            role = String::from_utf8_lossy(&a.value).into_owned();
                        }
                    }
                    active_tag = Some(if role == "brief" { "brief".into() } else { "full".into() });
                }
            }
            Ok(Event::Text(ref t)) => {
                if let Some(ref tag) = active_tag {
                    if let Ok(txt) = t.unescape() {
                        match tag.as_str() {
                            "orth" => cur_orth.push_str(&txt),
                            "brief" => cur_brief.push_str(&txt),
                            "full" => cur_full.push_str(&txt),
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::End(ref e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                if name == "orth" || name == "def" {
                    active_tag = None;
                } else if name == "entry" {
                    let primary_hw = cur_orth
                        .split(',')
                        .next()
                        .unwrap_or(&cur_orth)
                        .trim()
                        .to_string();
                    let norm_hw = normalize_greek(&primary_hw);
                    if !norm_hw.is_empty() {
                        let brief = cur_brief.split_whitespace().collect::<Vec<_>>().join(" ");
                        let full = cur_full.split_whitespace().collect::<Vec<_>>().join(" ");
                        entries.push(LexiconEntry {
                            headword: primary_hw,
                            norm_headword: norm_hw,
                            strongs: if cur_strong.is_empty() { vec![] } else { vec![cur_strong.clone()] },
                            summary: brief.clone(),
                            senses: vec![LexiconSense {
                                domain: String::new(),
                                glosses: if brief.is_empty() { vec![] } else { vec![brief] },
                                definition: if full.is_empty() { cur_brief.clone() } else { full },
                            }],
                        });
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("Dodson XML error: {e}").into()),
            _ => {}
        }
        buf.clear();
    }

    let manifest = PackManifest {
        id: "dodson-greek-lexicon".into(),
        code: "DODSON".into(),
        title: "Dodson Greek-English Lexicon (Public Domain / CC0)".into(),
        kind: PackKind::Lexicon,
        language: "grc".into(),
        is_rtl: false,
        has_morphology: false,
        license: "CC0 1.0".into(),
        attribution: "Jeffrey Dodson via Biblical Humanities (github.com/biblicalhumanities/Dodson-Greek-Lexicon)".into(),
        source_url: "https://github.com/biblicalhumanities/Dodson-Greek-Lexicon".into(),
    };
    let data = LexiconPackData {
        manifest: manifest.clone(),
        entries,
    };
    let sz = save_lexicon(out_dir, "dodson.spack", &data)?;
    println!("  (Dodson compiled in {:.0} ms)", t0.elapsed().as_millis());
    Ok((manifest, sz))
}

// =============================================================================
// 4. OpenScriptures Strong's Hebrew Dictionary (JS JSON object)
// =============================================================================
#[derive(Deserialize)]
struct StrongsEntry {
    #[serde(default)]
    lemma: String,
    #[serde(default)]
    xlit: String,
    #[serde(default)]
    derivation: String,
    #[serde(default)]
    strongs_def: String,
    #[serde(default)]
    kjv_def: String,
}

fn compile_strongs_js(
    path: &Path,
    out_file: &str,
    id: &str,
    code: &str,
    title: &str,
    language: &str,
    is_rtl: bool,
    prefix: char,
    out_dir: &Path,
) -> Result<(PackManifest, usize), Box<dyn std::error::Error>> {
    let t0 = Instant::now();
    let raw = fs::read_to_string(path)?;
    let start = raw.find('{').ok_or("No JSON object in strongs js")?;
    let end = raw.rfind('}').ok_or("No closing brace in strongs js")?;
    let json_slice = &raw[start..=end];
    let map: HashMap<String, StrongsEntry> = serde_json::from_str(json_slice)?;

    let mut entries = Vec::with_capacity(map.len());
    for (k, v) in map {
        let hw = v.lemma.trim();
        if hw.is_empty() {
            continue;
        }
        let norm_hw = if is_rtl { normalize_hebrew(hw) } else { normalize_greek(hw) };
        let st = norm_strong_code(&k, prefix).unwrap_or(k);
        let mut def = v.strongs_def.trim().to_string();
        if !v.kjv_def.trim().is_empty() {
            if !def.is_empty() {
                def.push_str("\nKJV: ");
            }
            def.push_str(v.kjv_def.trim());
        }
        entries.push(LexiconEntry {
            headword: hw.to_string(),
            norm_headword: norm_hw,
            strongs: vec![st],
            summary: truncate_clean(v.strongs_def.trim(), 120),
            senses: vec![LexiconSense {
                domain: v.xlit.trim().to_string(),
                glosses: Vec::new(),
                definition: if !v.derivation.trim().is_empty() {
                    format!("{def}\n(Note: {})", v.derivation.trim())
                } else {
                    def
                },
            }],
        });
    }
    entries.sort_by(|a, b| a.strongs.cmp(&b.strongs));

    let manifest = PackManifest {
        id: id.into(),
        code: code.into(),
        title: title.into(),
        kind: PackKind::Lexicon,
        language: language.into(),
        is_rtl,
        has_morphology: false,
        license: "CC BY-SA 4.0 / Public Domain".into(),
        attribution: "OpenScriptures Strong's Dictionary (github.com/openscriptures/strongs)".into(),
        source_url: "https://github.com/openscriptures/strongs".into(),
    };
    let data = LexiconPackData {
        manifest: manifest.clone(),
        entries,
    };
    let sz = save_lexicon(out_dir, out_file, &data)?;
    println!("  ({code} compiled in {:.0} ms)", t0.elapsed().as_millis());
    Ok((manifest, sz))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let wave1 = PathBuf::from("data-raw/wave1");
    let out_dir = PathBuf::from("apps/web/public/packs");

    if wave1.join("thayer_lexicon.jsonl").exists() {
        let (m, sz) = compile_thayer(&wave1, &out_dir)?;
        upsert_index(&out_dir, "thayer.spack", "background", sz, &m)?;
    }

    if wave1.join("tbesg.txt").exists() {
        let (m, sz) = compile_stepbible_tsv(
            &[wave1.join("tbesg.txt")],
            &out_dir,
            "tbesg.spack",
            "stepbible-tbesg",
            "STEP-GRC",
            "STEPBible Extended Strong's Greek Lexicon (TBESG)",
            "grc",
            false,
            'G',
            1800,
        )?;
        upsert_index(&out_dir, "tbesg.spack", "background", sz, &m)?;
    }

    if wave1.join("tbesh.txt").exists() {
        let (m, sz) = compile_stepbible_tsv(
            &[wave1.join("tbesh.txt")],
            &out_dir,
            "tbesh.spack",
            "stepbible-tbesh",
            "STEP-HEB",
            "STEPBible Extended Strong's Hebrew & Aramaic Lexicon (TBESH)",
            "heb",
            true,
            'H',
            1800,
        )?;
        upsert_index(&out_dir, "tbesh.spack", "background", sz, &m)?;
    }

    if wave1.join("tflsj_main.txt").exists() {
        let (m, sz) = compile_stepbible_tsv(
            &[wave1.join("tflsj_main.txt"), wave1.join("tflsj_extra.txt")],
            &out_dir,
            "tflsj.spack",
            "stepbible-tflsj",
            "LSJ-BIBLE",
            "STEPBible Full Formatted LSJ Bible Greek Lexicon (Papyri, LXX & NT)",
            "grc",
            false,
            'G',
            2600,
        )?;
        upsert_index(&out_dir, "tflsj.spack", "background", sz, &m)?;
    }

    if wave1.join("dodson.xml").exists() {
        let (m, sz) = compile_dodson(&wave1, &out_dir)?;
        upsert_index(&out_dir, "dodson.spack", "background", sz, &m)?;
    }

    if wave1.join("strongs-heb.js").exists() {
        let (m, sz) = compile_strongs_js(
            &wave1.join("strongs-heb.js"),
            "strongs_heb.spack",
            "openscriptures-strongs-heb",
            "STRONGS-H",
            "Strong's Hebrew & Aramaic Dictionary (OpenScriptures)",
            "heb",
            true,
            'H',
            &out_dir,
        )?;
        upsert_index(&out_dir, "strongs_heb.spack", "background", sz, &m)?;
    }

    Ok(())
}
