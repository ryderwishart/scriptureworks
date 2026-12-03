use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use quick_xml::events::Event;
use quick_xml::Reader;
use scriptureworks_core::canon::VerseId;
use scriptureworks_core::normalize::{normalize_greek, normalize_hebrew};
use scriptureworks_core::pack::{
    CollationPack, CollationPackData, LexiconEntry, LexiconPack, LexiconPackData, LexiconSense,
    PackKind, PackManifest, TextPack, WitnessMeta, WitnessReading,
};

fn attr_str(e: &quick_xml::events::BytesStart, key: &[u8]) -> String {
    for a in e.attributes().flatten() {
        if a.key.as_ref() == key {
            return String::from_utf8_lossy(&a.value).into_owned();
        }
    }
    String::new()
}

fn collapse_ws(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev_ws = true;
    for c in s.chars() {
        if c.is_whitespace() {
            if !prev_ws {
                out.push(' ');
                prev_ws = true;
            }
        } else {
            out.push(c);
            prev_ws = false;
        }
    }
    out.trim().to_string()
}

fn truncate_clean(s: &str, max_chars: usize) -> String {
    let clean = collapse_ws(s);
    if clean.chars().count() <= max_chars {
        return clean;
    }
    let mut out: String = clean.chars().take(max_chars).collect();
    if let Some(pos) = out.rfind(' ') {
        if pos > max_chars / 2 {
            out.truncate(pos);
        }
    }
    out.push('…');
    out
}

// =============================================================================
// 1. OpenScriptures Brown-Driver-Briggs (BDB) Hebrew & Aramaic Lexicon
// =============================================================================
#[derive(Default)]
struct BdbIndexInfo {
    strongs: Vec<String>,
    xlit: String,
    pos: String,
    def: String,
    headword: String,
}

fn parse_bdb_index(path: &Path) -> Result<HashMap<String, BdbIndexInfo>, Box<dyn std::error::Error>> {
    let xml = fs::read_to_string(path)?;
    let mut reader = Reader::from_str(&xml);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();
    let mut map: HashMap<String, BdbIndexInfo> = HashMap::new();

    let mut cur_w = String::new();
    let mut cur_xlit = String::new();
    let mut cur_pos = String::new();
    let mut cur_def = String::new();
    let mut cur_bdb = String::new();
    let mut cur_strong = String::new();
    let mut active_tag: Option<Vec<u8>> = None;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let name = e.name().as_ref().to_vec();
                match name.as_slice() {
                    b"entry" => {
                        cur_w.clear();
                        cur_xlit.clear();
                        cur_pos.clear();
                        cur_def.clear();
                        cur_bdb.clear();
                        cur_strong.clear();
                    }
                    b"w" => {
                        cur_xlit = attr_str(e, b"xlit");
                        active_tag = Some(name);
                    }
                    b"pos" | b"def" => {
                        active_tag = Some(name);
                    }
                    b"xref" => {
                        let bdb = attr_str(e, b"bdb");
                        let st = attr_str(e, b"strong");
                        if !bdb.is_empty() {
                            cur_bdb = bdb;
                        }
                        if !st.is_empty() {
                            cur_strong = st;
                        }
                    }
                    _ => {}
                }
            }
            Ok(Event::Empty(ref e)) => {
                if e.name().as_ref() == b"xref" {
                    let bdb = attr_str(e, b"bdb");
                    let st = attr_str(e, b"strong");
                    if !bdb.is_empty() {
                        cur_bdb = bdb;
                    }
                    if !st.is_empty() {
                        cur_strong = st;
                    }
                }
            }
            Ok(Event::Text(ref t)) => {
                if let Some(ref tag) = active_tag {
                    if let Ok(txt) = t.unescape() {
                        match tag.as_slice() {
                            b"w" => cur_w.push_str(&txt),
                            b"pos" => cur_pos.push_str(&txt),
                            b"def" => {
                                if !cur_def.is_empty() {
                                    cur_def.push_str("; ");
                                }
                                cur_def.push_str(&txt);
                            }
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::End(ref e)) => match e.name().as_ref() {
                b"w" | b"pos" | b"def" => active_tag = None,
                b"entry" => {
                    if !cur_bdb.is_empty() {
                        let info = map.entry(cur_bdb.clone()).or_default();
                        if !cur_strong.is_empty() {
                            let code = format!("H{}", cur_strong.trim_start_matches('H'));
                            if !info.strongs.contains(&code) {
                                info.strongs.push(code);
                            }
                        }
                        if info.xlit.is_empty() {
                            info.xlit = cur_xlit.clone();
                        }
                        if info.pos.is_empty() {
                            info.pos = cur_pos.clone();
                        }
                        if info.def.is_empty() {
                            info.def = cur_def.clone();
                        }
                        if info.headword.is_empty() {
                            info.headword = cur_w.clone();
                        }
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("LexicalIndex XML error: {e}").into()),
            _ => {}
        }
        buf.clear();
    }

    Ok(map)
}

fn compile_bdb(raw_dir: &Path, out_dir: &Path) -> Result<(PackManifest, usize), Box<dyn std::error::Error>> {
    let t0 = Instant::now();
    let idx_map = parse_bdb_index(&raw_dir.join("bdb/LexicalIndex.xml"))?;
    let xml = fs::read_to_string(raw_dir.join("bdb/BrownDriverBriggs.xml"))?;
    let mut reader = Reader::from_str(&xml);
    reader.config_mut().trim_text(false);

    let mut buf = Vec::new();
    let mut entries: Vec<LexiconEntry> = Vec::with_capacity(11_000);

    let mut in_entry = false;
    let mut in_status = false;
    let mut in_def = false;
    let mut in_pos = false;
    let mut in_first_w = false;
    let mut saw_first_w = false;
    let mut entry_id = String::new();
    let mut headword = String::new();
    let mut pos_str = String::new();
    let mut intro_text = String::new();
    let mut entry_defs: Vec<String> = Vec::new();
    let mut cur_def_buf = String::new();

    // Track sense stack (we flatten nested senses cleanly into concise sense cards)
    let mut sense_depth = 0usize;
    let mut cur_sense_label = String::new();
    let mut cur_sense_text = String::new();
    let mut cur_sense_defs: Vec<String> = Vec::new();
    let mut senses: Vec<LexiconSense> = Vec::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => match e.name().as_ref() {
                b"entry" => {
                    in_entry = true;
                    in_status = false;
                    in_def = false;
                    in_pos = false;
                    in_first_w = false;
                    saw_first_w = false;
                    entry_id = attr_str(e, b"id");
                    headword.clear();
                    pos_str.clear();
                    intro_text.clear();
                    entry_defs.clear();
                    senses.clear();
                    sense_depth = 0;
                    cur_sense_label.clear();
                    cur_sense_text.clear();
                    cur_sense_defs.clear();
                }
                b"status" if in_entry => {
                    in_status = true;
                }
                b"w" if in_entry && !saw_first_w && sense_depth == 0 => {
                    in_first_w = true;
                }
                b"pos" if in_entry && sense_depth == 0 && pos_str.is_empty() => {
                    in_pos = true;
                }
                b"def" if in_entry && !in_status => {
                    in_def = true;
                    cur_def_buf.clear();
                }
                b"sense" if in_entry => {
                    let n = attr_str(e, b"n");
                    if sense_depth == 0 {
                        cur_sense_label = if n.is_empty() {
                            format!("{}", senses.len() + 1)
                        } else {
                            n
                        };
                        cur_sense_text.clear();
                        cur_sense_defs.clear();
                    } else if !n.is_empty() {
                        cur_sense_text.push_str(&format!(" ({n}) "));
                    }
                    sense_depth += 1;
                }
                _ => {}
            },
            Ok(Event::Text(ref t)) => {
                if !in_entry || in_status {
                    buf.clear();
                    continue;
                }
                if let Ok(txt) = t.unescape() {
                    if in_first_w {
                        headword.push_str(&txt);
                    }
                    if in_pos {
                        pos_str.push_str(&txt);
                    }
                    if in_def {
                        cur_def_buf.push_str(&txt);
                    }
                    if sense_depth > 0 {
                        cur_sense_text.push_str(&txt);
                    } else if !in_first_w {
                        intro_text.push_str(&txt);
                    }
                }
            }
            Ok(Event::End(ref e)) => match e.name().as_ref() {
                b"status" => in_status = false,
                b"w" if in_first_w => {
                    in_first_w = false;
                    saw_first_w = true;
                }
                b"pos" if in_pos => in_pos = false,
                b"def" if in_def => {
                    in_def = false;
                    let d = collapse_ws(&cur_def_buf);
                    if !d.is_empty() {
                        if sense_depth > 0 {
                            if cur_sense_defs.len() < 4 && !cur_sense_defs.contains(&d) {
                                cur_sense_defs.push(d.clone());
                            }
                        }
                        if entry_defs.len() < 6 && !entry_defs.contains(&d) {
                            entry_defs.push(d);
                        }
                    }
                }
                b"sense" if in_entry && sense_depth > 0 => {
                    sense_depth -= 1;
                    if sense_depth == 0 && senses.len() < 10 {
                        let def_clean = truncate_clean(&cur_sense_text, 420);
                        if !def_clean.is_empty() {
                            senses.push(LexiconSense {
                                domain: format!("Sense {}", cur_sense_label),
                                glosses: std::mem::take(&mut cur_sense_defs),
                                definition: def_clean,
                            });
                        }
                    }
                }
                b"entry" if in_entry => {
                    in_entry = false;
                    let info = idx_map.get(&entry_id);
                    let mut hw = collapse_ws(&headword);
                    if hw.is_empty() {
                        if let Some(i) = info {
                            hw = i.headword.clone();
                        }
                    }
                    let norm_hw = normalize_hebrew(&hw);
                    if norm_hw.is_empty() {
                        buf.clear();
                        continue;
                    }
                    let strongs = info.map(|i| i.strongs.clone()).unwrap_or_default();
                    let pos = collapse_ws(&pos_str);
                    let xlit = info.map(|i| i.xlit.as_str()).unwrap_or("");

                    // Build concise summary
                    let mut summary_parts = Vec::new();
                    if !xlit.is_empty() {
                        summary_parts.push(format!("({xlit})"));
                    }
                    if !pos.is_empty() {
                        summary_parts.push(pos);
                    }
                    if !entry_defs.is_empty() {
                        summary_parts.push(entry_defs.iter().take(4).cloned().collect::<Vec<_>>().join("; "));
                    } else if let Some(i) = info {
                        if !i.def.is_empty() {
                            summary_parts.push(i.def.clone());
                        }
                    }
                    let summary = if summary_parts.is_empty() {
                        truncate_clean(&intro_text, 220)
                    } else {
                        summary_parts.join(" ")
                    };

                    if senses.is_empty() {
                        let intro_clean = truncate_clean(&intro_text, 440);
                        if !intro_clean.is_empty() {
                            senses.push(LexiconSense {
                                domain: "BDB".into(),
                                glosses: entry_defs.iter().take(4).cloned().collect(),
                                definition: intro_clean,
                            });
                        }
                    }

                    if !summary.is_empty() || !senses.is_empty() {
                        entries.push(LexiconEntry {
                            headword: hw,
                            norm_headword: norm_hw,
                            strongs,
                            summary,
                            senses: std::mem::take(&mut senses),
                        });
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(e) => return Err(format!("BDB XML error: {e}").into()),
            _ => {}
        }
        buf.clear();
    }

    let manifest = PackManifest {
        id: "openscriptures-bdb".into(),
        code: "BDB".into(),
        title: "Brown-Driver-Briggs Hebrew & Aramaic Lexicon".into(),
        kind: PackKind::Lexicon,
        language: "heb".into(),
        is_rtl: true,
        has_morphology: false,
        license: "CC BY 4.0 / Public Domain".into(),
        attribution: "OpenScriptures Hebrew Lexicon (Brown-Driver-Briggs, 1906)".into(),
        source_url: "https://github.com/openscriptures/HebrewLexicon".into(),
    };
    let data = LexiconPackData {
        manifest: manifest.clone(),
        entries,
    };
    let n_entries = data.entries.len();
    let raw = LexiconPack::to_bytes(&data)?;
    let zst = zstd::encode_all(raw.as_slice(), 9)?;
    fs::write(out_dir.join("bdb.spack"), &zst)?;
    println!(
        "[BDB]     {} entries -> {:.2} MB raw / {:.2} MB zst ({:.0} ms)",
        n_entries,
        raw.len() as f64 / 1_048_576.0,
        zst.len() as f64 / 1_048_576.0,
        t0.elapsed().as_millis()
    );
    Ok((manifest, zst.len()))
}

// =============================================================================
// 2. Logeion LSJ Classical & LXX Greek Lexicon (filtered to 100% NT + LXX lemmas)
// =============================================================================
fn collect_attested_greek_lemmas(packs_dir: &Path) -> Result<HashSet<String>, Box<dyn std::error::Error>> {
    let mut set = HashSet::with_capacity(22_000);
    for file in ["n1904.spack", "lxx.spack", "srgnt.spack"] {
        let path = packs_dir.join(file);
        if !path.exists() {
            continue;
        }
        let zst = fs::read(&path)?;
        let raw = zstd::decode_all(zst.as_slice())?;
        let pack = TextPack::from_bytes(&raw)?;
        for &nlid in &pack.data.norm_lemma_ids {
            if nlid != 0 {
                let s = pack.s(nlid);
                if !s.is_empty() {
                    set.insert(s.to_string());
                }
            }
        }
        for &lid in &pack.data.lemma_ids {
            if lid != 0 {
                let n = normalize_greek(pack.s(lid));
                if !n.is_empty() {
                    set.insert(n);
                }
            }
        }
    }
    Ok(set)
}

fn compile_lsj(raw_dir: &Path, out_dir: &Path) -> Result<(PackManifest, usize), Box<dyn std::error::Error>> {
    let t0 = Instant::now();
    let attested = collect_attested_greek_lemmas(out_dir)?;
    println!("[LSJ]     Attested NT+LXX Greek lemma set: {} lemmas", attested.len());

    let mut entries: Vec<LexiconEntry> = Vec::with_capacity(18_000);
    let lsj_dir = raw_dir.join("lsj");
    let mut files: Vec<PathBuf> = fs::read_dir(&lsj_dir)?
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with("greatscott") && n.ends_with(".xml") && n != "greatscott01.xml")
                .unwrap_or(false)
        })
        .collect();
    files.sort();

    let mut buf = Vec::new();
    for file in &files {
        let xml = fs::read_to_string(file)?;
        let mut reader = Reader::from_str(&xml);
        reader.config_mut().trim_text(false);

        let mut in_div2 = false;
        let mut keep_entry = false;
        let mut in_head = false;
        let mut in_italic = false;
        let mut in_bibl = 0usize;
        let mut headword = String::new();
        let mut norm_hw = String::new();
        let mut intro_text = String::new();
        let mut glosses_all: Vec<String> = Vec::new();
        let mut cur_italic = String::new();

        let mut in_sense = false;
        let mut cur_sense_n = String::new();
        let mut cur_sense_text = String::new();
        let mut cur_sense_glosses: Vec<String> = Vec::new();
        let mut senses: Vec<LexiconSense> = Vec::new();

        loop {
            match reader.read_event_into(&mut buf) {
                Ok(Event::Start(ref e)) => match e.name().as_ref() {
                    b"div2" => {
                        in_div2 = true;
                        keep_entry = false;
                        in_head = false;
                        in_italic = false;
                        in_bibl = 0;
                        headword.clear();
                        norm_hw.clear();
                        intro_text.clear();
                        glosses_all.clear();
                        senses.clear();
                        in_sense = false;
                    }
                    b"head" if in_div2 && headword.is_empty() => {
                        in_head = true;
                    }
                    b"bibl" if keep_entry => {
                        in_bibl += 1;
                    }
                    b"i" | b"tr" if keep_entry && in_bibl == 0 => {
                        in_italic = true;
                        cur_italic.clear();
                    }
                    b"sense" if keep_entry => {
                        if in_sense && senses.len() < 7 {
                            let def_clean = truncate_clean(&cur_sense_text, 280);
                            if !def_clean.is_empty() {
                                senses.push(LexiconSense {
                                    domain: if cur_sense_n.is_empty() {
                                        "LSJ".into()
                                    } else {
                                        format!("LSJ {}", cur_sense_n)
                                    },
                                    glosses: std::mem::take(&mut cur_sense_glosses),
                                    definition: def_clean,
                                });
                            }
                        }
                        in_sense = true;
                        cur_sense_n = attr_str(e, b"n");
                        cur_sense_text.clear();
                        cur_sense_glosses.clear();
                    }
                    _ => {}
                },
                Ok(Event::Text(ref t)) => {
                    if !in_div2 {
                        buf.clear();
                        continue;
                    }
                    if in_head {
                        if let Ok(txt) = t.unescape() {
                            headword.push_str(&txt);
                        }
                    } else if keep_entry && in_bibl == 0 {
                        if let Ok(txt) = t.unescape() {
                            if in_italic {
                                cur_italic.push_str(&txt);
                            }
                            if in_sense {
                                cur_sense_text.push_str(&txt);
                            } else {
                                intro_text.push_str(&txt);
                            }
                        }
                    }
                }
                Ok(Event::End(ref e)) => match e.name().as_ref() {
                    b"head" if in_head => {
                        in_head = false;
                        let cleaned_hw = headword
                            .trim()
                            .trim_end_matches(|c: char| c.is_ascii_digit() || c == '-' || c == '·' || c == ',');
                        let n = normalize_greek(cleaned_hw);
                        if !n.is_empty() && attested.contains(&n) {
                            headword = cleaned_hw.to_string();
                            norm_hw = n;
                            keep_entry = true;
                        }
                    }
                    b"bibl" if in_bibl > 0 => {
                        in_bibl -= 1;
                    }
                    b"i" | b"tr" if in_italic => {
                        in_italic = false;
                        let g = collapse_ws(&cur_italic)
                            .trim_matches(|c: char| matches!(c, ',' | ';' | '.' | ':'))
                            .to_string();
                        if g.len() >= 2 && g.len() <= 55 {
                            if in_sense && cur_sense_glosses.len() < 4 && !cur_sense_glosses.contains(&g) {
                                cur_sense_glosses.push(g.clone());
                            }
                            if glosses_all.len() < 5 && !glosses_all.contains(&g) {
                                glosses_all.push(g);
                            }
                        }
                    }
                    b"sense" if keep_entry && in_sense => {
                        in_sense = false;
                        if senses.len() < 7 {
                            let def_clean = truncate_clean(&cur_sense_text, 280);
                            if !def_clean.is_empty() {
                                senses.push(LexiconSense {
                                    domain: if cur_sense_n.is_empty() {
                                        "LSJ".into()
                                    } else {
                                        format!("LSJ {}", cur_sense_n)
                                    },
                                    glosses: std::mem::take(&mut cur_sense_glosses),
                                    definition: def_clean,
                                });
                            }
                        }
                    }
                    b"div2" if in_div2 => {
                        in_div2 = false;
                        if keep_entry {
                            if in_sense && senses.len() < 7 {
                                let def_clean = truncate_clean(&cur_sense_text, 280);
                                if !def_clean.is_empty() {
                                    senses.push(LexiconSense {
                                        domain: if cur_sense_n.is_empty() {
                                            "LSJ".into()
                                        } else {
                                            format!("LSJ {}", cur_sense_n)
                                        },
                                        glosses: std::mem::take(&mut cur_sense_glosses),
                                        definition: def_clean,
                                    });
                                }
                            }
                            let summary = if !glosses_all.is_empty() {
                                glosses_all.join("; ")
                            } else {
                                truncate_clean(&intro_text, 180)
                            };
                            if senses.is_empty() {
                                let intro = truncate_clean(&intro_text, 280);
                                if !intro.is_empty() {
                                    senses.push(LexiconSense {
                                        domain: "LSJ".into(),
                                        glosses: glosses_all.clone(),
                                        definition: intro,
                                    });
                                }
                            }
                            if !summary.is_empty() || !senses.is_empty() {
                                entries.push(LexiconEntry {
                                    headword: headword.clone(),
                                    norm_headword: norm_hw.clone(),
                                    strongs: Vec::new(),
                                    summary,
                                    senses: std::mem::take(&mut senses),
                                });
                            }
                        }
                    }
                    _ => {}
                },
                Ok(Event::Eof) => break,
                Err(e) => return Err(format!("LSJ XML error in {}: {e}", file.display()).into()),
                _ => {}
            }
            buf.clear();
        }
    }

    let manifest = PackManifest {
        id: "logeion-lsj-biblical".into(),
        code: "LSJ".into(),
        title: "Liddell-Scott-Jones Classical & LXX Greek Lexicon".into(),
        kind: PackKind::Lexicon,
        language: "grc".into(),
        is_rtl: false,
        has_morphology: false,
        license: "CC BY-SA 4.0".into(),
        attribution: "Liddell-Scott-Jones (1940) via Perseus & Logeion / Helma Dik (Unicode edition)".into(),
        source_url: "https://github.com/helmadik/LSJLogeion".into(),
    };
    let data = LexiconPackData {
        manifest: manifest.clone(),
        entries,
    };
    let n_entries = data.entries.len();
    let raw = LexiconPack::to_bytes(&data)?;
    let zst = zstd::encode_all(raw.as_slice(), 9)?;
    fs::write(out_dir.join("lsj.spack"), &zst)?;
    println!(
        "[LSJ]     {} entries -> {:.2} MB raw / {:.2} MB zst ({:.0} ms)",
        n_entries,
        raw.len() as f64 / 1_048_576.0,
        zst.len() as f64 / 1_048_576.0,
        t0.elapsed().as_millis()
    );
    Ok((manifest, zst.len()))
}

// =============================================================================
// 3. CNTR Per-Witness Early NT Manuscript Collation Pack
// =============================================================================
fn clean_cntr_line(raw: &str) -> (String, String) {
    // Extract first folio/page token like \1186 or \123a
    let mut page = String::new();
    let mut no_pages = String::with_capacity(raw.len());
    let chars: Vec<char> = raw.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '\\' {
            i += 1;
            let mut p = String::new();
            while i < chars.len() && (chars[i].is_ascii_alphanumeric() || chars[i] == '.' || chars[i] == '-') {
                p.push(chars[i]);
                i += 1;
            }
            if page.is_empty() && !p.is_empty() {
                page = p;
            }
            continue;
        }
        no_pages.push(chars[i]);
        i += 1;
    }

    // Resolve scribal corrections `x{orig} {corr}` -> prefer non-empty corrected text (or orig if corr empty)
    let mut resolved = String::with_capacity(no_pages.len());
    let s = no_pages.as_str();
    let mut pos = 0;
    while pos < s.len() {
        if s[pos..].starts_with("x{") {
            let after_x = pos + 2;
            if let Some(close1) = s[after_x..].find('}') {
                let orig = &s[after_x..after_x + close1];
                let after_c1 = after_x + close1 + 1;
                let trimmed = s[after_c1..].trim_start();
                let ws_len = s[after_c1..].len() - trimmed.len();
                if trimmed.starts_with('{') {
                    let corr_start = after_c1 + ws_len + 1;
                    if let Some(close2) = s[corr_start..].find('}') {
                        let corr = &s[corr_start..corr_start + close2];
                        let chosen = if !corr.trim().is_empty() { corr } else { orig };
                        resolved.push_str(chosen);
                        pos = corr_start + close2 + 1;
                        continue;
                    }
                }
                resolved.push_str(orig);
                pos = after_c1;
                continue;
            }
        }
        let ch = s[pos..].chars().next().unwrap();
        resolved.push(ch);
        pos += ch.len_utf8();
    }

    // Strip line/column breaks & uncertainty sigils: '/', '|', '%', '^', '{', '}', '+'
    let stripped: String = resolved
        .chars()
        .filter(|&c| !matches!(c, '/' | '|' | '%' | '^' | '{' | '}' | '+' | '@' | '#'))
        .collect();

    // Format nomina sacra (`=θσ` -> `θ̅σ̅`) and collapse whitespace
    let mut words = Vec::new();
    for tok in stripped.split_whitespace() {
        if let Some(ns) = tok.strip_prefix('=') {
            let mut overlined = String::with_capacity(ns.len() * 2);
            for ch in ns.chars() {
                overlined.push(ch);
                if ch.is_alphabetic() {
                    overlined.push('\u{0305}');
                }
            }
            words.push(overlined);
        } else {
            words.push(tok.to_string());
        }
    }

    (page, words.join(" "))
}

fn compile_collation(raw_dir: &Path, out_dir: &Path) -> Result<(PackManifest, usize), Box<dyn std::error::Error>> {
    let t0 = Instant::now();
    let specs: &[(&str, &str, &str, &str)] = &[
        ("P45", "𝔓⁴⁵", "Papyrus 45 (Chester Beatty I)", "c. AD 250"),
        ("P46", "𝔓⁴⁶", "Papyrus 46 (Chester Beatty II)", "c. AD 200"),
        ("P66", "𝔓⁶⁶", "Papyrus 66 (Bodmer II)", "c. AD 200"),
        ("P72", "𝔓⁷²", "Papyrus 72 (Bodmer VII–VIII)", "3rd–4th c."),
        ("P75", "𝔓⁷⁵", "Papyrus 75 (Bodmer XIV–XV)", "c. AD 200"),
        ("01", "א\u{200E} (01)", "Codex Sinaiticus", "4th c."),
        ("03", "B (03)", "Codex Vaticanus", "4th c."),
        ("02", "A (02)", "Codex Alexandrinus", "5th c."),
        ("04", "C (04)", "Codex Ephraemi Rescriptus", "5th c."),
        ("05", "D (05)", "Codex Bezae Cantabrigiensis", "5th c."),
        ("032", "W (032)", "Codex Washingtonianus", "5th c."),
    ];

    let witnesses: Vec<WitnessMeta> = specs
        .iter()
        .map(|&(code, siglum, name, date)| WitnessMeta {
            code: code.into(),
            siglum: siglum.into(),
            name: name.into(),
            date: date.into(),
        })
        .collect();

    let mut by_verse: BTreeMap<u32, Vec<WitnessReading>> = BTreeMap::new();
    let mut total_readings = 0usize;

    for (widx, &(code, _, _, _)) in specs.iter().enumerate() {
        let path = raw_dir.join("cntr-mss").join(format!("{code}.txt"));
        if !path.exists() {
            continue;
        }
        let raw = fs::read_to_string(&path)?;
        for line in raw.lines() {
            let line = line.trim();
            if line.len() < 10 {
                continue;
            }
            let (id_part, rest) = match line.split_once(char::is_whitespace) {
                Some(p) => p,
                None => continue,
            };
            if id_part.len() != 8 || !id_part.chars().all(|c| c.is_ascii_digit()) {
                continue;
            }
            let book: u8 = id_part[0..2].parse().unwrap_or(0);
            let ch: u16 = id_part[2..5].parse().unwrap_or(0);
            let vs: u16 = id_part[5..8].parse().unwrap_or(0);
            if !(40..=66).contains(&book) || ch == 0 || vs == 0 {
                continue;
            }
            let vid = VerseId::new(book, ch, vs).raw();
            let (page, text) = clean_cntr_line(rest);
            if text.is_empty() {
                continue;
            }
            by_verse.entry(vid).or_default().push(WitnessReading {
                witness_idx: widx as u8,
                page,
                text,
            });
            total_readings += 1;
        }
    }

    let verses: Vec<(u32, Vec<WitnessReading>)> = by_verse.into_iter().collect();
    let n_verses = verses.len();
    let manifest = PackManifest {
        id: "cntr-nt-collation".into(),
        code: "CNTR-MSS".into(),
        title: "CNTR Early NT Manuscript Collation (P45–P75, א, B, A, C, D, W)".into(),
        kind: PackKind::Collation,
        language: "grc".into(),
        is_rtl: false,
        has_morphology: false,
        license: "CC BY-SA 4.0".into(),
        attribution: "Center for New Testament Restoration (CNTR) Manuscript Transcriptions".into(),
        source_url: "https://github.com/CenterForNewTestamentRestoration/manuscripts".into(),
    };
    let data = CollationPackData {
        manifest: manifest.clone(),
        witnesses,
        verses,
    };
    let raw = CollationPack::to_bytes(&data)?;
    let zst = zstd::encode_all(raw.as_slice(), 9)?;
    fs::write(out_dir.join("collation.spack"), &zst)?;
    println!(
        "[CNTR]    {} witnesses, {} verses ({} readings) -> {:.2} MB raw / {:.2} MB zst ({:.0} ms)",
        specs.len(),
        n_verses,
        total_readings,
        raw.len() as f64 / 1_048_576.0,
        zst.len() as f64 / 1_048_576.0,
        t0.elapsed().as_millis()
    );
    Ok((manifest, zst.len()))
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

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let raw_dir = PathBuf::from("data-raw");
    let out_dir = PathBuf::from("apps/web/public/packs");

    let (bdb_m, bdb_sz) = compile_bdb(&raw_dir, &out_dir)?;
    upsert_index(&out_dir, "bdb.spack", "background", bdb_sz, &bdb_m)?;

    let (lsj_m, lsj_sz) = compile_lsj(&raw_dir, &out_dir)?;
    upsert_index(&out_dir, "lsj.spack", "background", lsj_sz, &lsj_m)?;

    let (cntr_m, cntr_sz) = compile_collation(&raw_dir, &out_dir)?;
    upsert_index(&out_dir, "collation.spack", "background", cntr_sz, &cntr_m)?;

    Ok(())
}
