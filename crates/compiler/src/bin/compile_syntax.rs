use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use quick_xml::events::Event;
use quick_xml::Reader;
use scriptureworks_core::canon::{parse_reference, VerseId};
use scriptureworks_core::pack::{PackKind, PackManifest, SyntaxNode, SyntaxPack, SyntaxPackData, VerseSyntax};

fn attr_str(e: &quick_xml::events::BytesStart, key: &[u8]) -> String {
    for a in e.attributes().flatten() {
        if a.key.as_ref() == key {
            return String::from_utf8_lossy(&a.value).into_owned();
        }
    }
    String::new()
}

fn parse_ref_verse(ref_str: &str) -> Option<VerseId> {
    let base = ref_str.split('!').next()?.trim();
    parse_reference(base)
}

fn collect_verses_in_node(node: &SyntaxNode, out: &mut HashSet<u32>, word_verses: &HashMap<String, u32>) {
    if node.node_type == "w" {
        if let Some(&vid) = word_verses.get(&node.xml_id) {
            out.insert(vid);
        }
    } else {
        for c in &node.children {
            collect_verses_in_node(c, out, word_verses);
        }
    }
}

/// Filters a multi-verse sentence tree down to the exact clause/phrase subtree for a single verse,
/// preserving clause wrappers, roles, and rules!
fn prune_for_verse(node: &SyntaxNode, target_vid: u32, word_verses: &HashMap<String, u32>) -> Option<SyntaxNode> {
    if node.node_type == "w" {
        if word_verses.get(&node.xml_id).copied() == Some(target_vid) {
            return Some(node.clone());
        }
        return None;
    }
    let mut kept = Vec::new();
    for c in &node.children {
        if let Some(sub) = prune_for_verse(c, target_vid, word_verses) {
            kept.push(sub);
        }
    }
    if kept.is_empty() {
        return None;
    }
    let mut cloned = node.clone();
    cloned.children = kept;
    Some(cloned)
}

fn flatten_text(node: &SyntaxNode, out: &mut Vec<String>) {
    if node.node_type == "w" && !node.surface.is_empty() {
        out.push(node.surface.clone());
    } else {
        for c in &node.children {
            flatten_text(c, out);
        }
    }
}

fn parse_greek_lowfat_file(path: &Path, by_verse: &mut BTreeMap<u32, Vec<SyntaxNode>>) -> Result<usize, Box<dyn std::error::Error>> {
    let xml = fs::read_to_string(path)?;
    let mut reader = Reader::from_str(&xml);
    reader.config_mut().trim_text(true);

    let mut buf = Vec::new();
    let mut in_sentence = false;
    let mut stack: Vec<SyntaxNode> = Vec::new();
    let mut word_verses: HashMap<String, u32> = HashMap::new();
    let mut current_word: Option<SyntaxNode> = None;
    let mut sentence_roots: Vec<SyntaxNode> = Vec::new();
    let mut verse_count = 0usize;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => match e.name().as_ref() {
                b"sentence" => {
                    in_sentence = true;
                    stack.clear();
                    word_verses.clear();
                    sentence_roots.clear();
                }
                b"wg" if in_sentence => {
                    let node = SyntaxNode {
                        node_type: attr_str(e, b"class"),
                        role: attr_str(e, b"role"),
                        rule: attr_str(e, b"rule"),
                        clause_type: attr_str(e, b"cltype"),
                        surface: String::new(),
                        lemma: String::new(),
                        gloss: String::new(),
                        morph: String::new(),
                        strong: String::new(),
                        xml_id: String::new(),
                        referent: String::new(),
                        subjref: String::new(),
                        frame: String::new(),
                        children: Vec::new(),
                    };
                    stack.push(node);
                }
                b"w" if in_sentence => {
                    let ref_s = attr_str(e, b"ref");
                    let xml_id = attr_str(e, b"xml:id");
                    if let Some(vid) = parse_ref_verse(&ref_s) {
                        word_verses.insert(xml_id.clone(), vid.raw());
                    }
                    let strong_raw = attr_str(e, b"strong");
                    let strong = if !strong_raw.is_empty() && !strong_raw.starts_with('G') {
                        format!("G{strong_raw}")
                    } else {
                        strong_raw
                    };
                    let gloss = {
                        let g = attr_str(e, b"gloss");
                        if !g.is_empty() { g } else { attr_str(e, b"english") }
                    };
                    let surface = attr_str(e, b"unicode");
                    current_word = Some(SyntaxNode {
                        node_type: "w".to_string(),
                        role: attr_str(e, b"role"),
                        rule: attr_str(e, b"class"),
                        clause_type: String::new(),
                        surface,
                        lemma: attr_str(e, b"lemma"),
                        gloss,
                        morph: attr_str(e, b"morph"),
                        strong,
                        xml_id,
                        referent: attr_str(e, b"referent"),
                        subjref: attr_str(e, b"subjref"),
                        frame: attr_str(e, b"frame"),
                        children: Vec::new(),
                    });
                }
                _ => {}
            },
            Ok(Event::Text(ref t)) => {
                if let Some(ref mut w) = current_word {
                    if w.surface.is_empty() {
                        if let Ok(txt) = t.unescape() {
                            w.surface = txt.into_owned();
                        }
                    }
                }
            }
            Ok(Event::End(ref e)) => match e.name().as_ref() {
                b"w" if in_sentence => {
                    if let Some(w) = current_word.take() {
                        if let Some(parent) = stack.last_mut() {
                            parent.children.push(w);
                        } else {
                            sentence_roots.push(w);
                        }
                    }
                }
                b"wg" if in_sentence => {
                    if let Some(finished) = stack.pop() {
                        if let Some(parent) = stack.last_mut() {
                            parent.children.push(finished);
                        } else {
                            sentence_roots.push(finished);
                        }
                    }
                }
                b"sentence" => {
                    in_sentence = false;
                    let mut touched: HashSet<u32> = HashSet::new();
                    for root in &sentence_roots {
                        collect_verses_in_node(root, &mut touched, &word_verses);
                    }
                    for vid in touched {
                        for root in &sentence_roots {
                            if let Some(sub) = prune_for_verse(root, vid, &word_verses) {
                                by_verse.entry(vid).or_default().push(sub);
                                verse_count += 1;
                            }
                        }
                    }
                }
                _ => {}
            },
            Ok(Event::Eof) => break,
            Err(err) => return Err(format!("XML error in {}: {err}", path.display()).into()),
            _ => {}
        }
        buf.clear();
    }

    Ok(verse_count)
}

fn compile_hebrew_syntax(tsv_path: &Path, out: &mut Vec<VerseSyntax>) -> Result<usize, Box<dyn std::error::Error>> {
    let raw = fs::read_to_string(tsv_path)?;
    let mut lines = raw.lines();
    let header_line = lines.next().ok_or("Empty Hebrew TSV")?;
    let cols: HashMap<&str, usize> = header_line
        .split('\t')
        .enumerate()
        .map(|(i, h)| (h.trim(), i))
        .collect();

    let get = |fields: &[&str], name: &str| -> String {
        cols.get(name)
            .and_then(|&i| fields.get(i))
            .map(|s| s.trim().to_string())
            .unwrap_or_default()
    };

    let mut per_verse: BTreeMap<u32, Vec<SyntaxNode>> = BTreeMap::new();
    for line in lines {
        if line.is_empty() {
            continue;
        }
        let fields: Vec<&str> = line.split('\t').collect();
        let ref_s = get(&fields, "ref");
        let Some(vid) = parse_ref_verse(&ref_s) else { continue };
        let surf = get(&fields, "text");
        if surf.is_empty() {
            continue;
        }
        let pos = get(&fields, "pos");
        let stem = get(&fields, "stem");
        let role = match pos.as_str() {
            "verb" => "v".to_string(),
            "conj" => "cj".to_string(),
            "prep" => "p".to_string(),
            "adv" => "adv".to_string(),
            _ => String::new(),
        };
        let strong_raw = get(&fields, "strongnumberx");
        let strong = if !strong_raw.is_empty() {
            format!("H{}", strong_raw.trim_start_matches('H'))
        } else {
            String::new()
        };
        let gloss = {
            let g = get(&fields, "gloss");
            if !g.is_empty() { g } else { get(&fields, "english") }
        };
        let referent = get(&fields, "participantref");
        let node = SyntaxNode {
            node_type: "w".to_string(),
            role,
            rule: if !stem.is_empty() { format!("{pos} ({stem})") } else { pos },
            clause_type: get(&fields, "lexdomain"),
            surface: surf,
            lemma: get(&fields, "lemma"),
            gloss,
            morph: get(&fields, "morph"),
            strong,
            xml_id: get(&fields, "xml:id"),
            referent,
            subjref: get(&fields, "subjref"),
            frame: get(&fields, "frame"),
            children: Vec::new(),
        };
        per_verse.entry(vid.raw()).or_default().push(node);
    }

    let mut count = 0usize;
    for (vid, words) in per_verse {
        // Group Hebrew words into clause segments split on major conjunctions/verbs for clean OpenText-style clause rows
        let mut clauses: Vec<SyntaxNode> = Vec::new();
        let mut cur_clause: Vec<SyntaxNode> = Vec::new();
        let mut has_verb = false;

        for w in words {
            let is_conj = w.role == "cj" && w.lemma == "וְ";
            let is_verb = w.role == "v";
            if (is_conj && has_verb && cur_clause.len() >= 2) || (is_verb && has_verb && cur_clause.len() >= 3) {
                clauses.push(SyntaxNode {
                    node_type: "cl".to_string(),
                    role: String::new(),
                    rule: "HebrewClause".to_string(),
                    clause_type: if has_verb { "verbal".into() } else { "nominal".into() },
                    surface: String::new(),
                    lemma: String::new(),
                    gloss: String::new(),
                    morph: String::new(),
                    strong: String::new(),
                    xml_id: String::new(),
                    referent: String::new(),
                    subjref: String::new(),
                    frame: String::new(),
                    children: std::mem::take(&mut cur_clause),
                });
                has_verb = false;
            }
            if is_verb {
                has_verb = true;
            }
            cur_clause.push(w);
        }
        if !cur_clause.is_empty() {
            clauses.push(SyntaxNode {
                node_type: "cl".to_string(),
                role: String::new(),
                rule: "HebrewClause".to_string(),
                clause_type: if has_verb { "verbal".into() } else { "nominal".into() },
                surface: String::new(),
                lemma: String::new(),
                gloss: String::new(),
                morph: String::new(),
                strong: String::new(),
                xml_id: String::new(),
                referent: String::new(),
                subjref: String::new(),
                frame: String::new(),
                children: cur_clause,
            });
        }

        let root = if clauses.len() == 1 {
            clauses.pop().unwrap()
        } else {
            SyntaxNode {
                node_type: "cl".to_string(),
                role: String::new(),
                rule: "VerseClauses".to_string(),
                clause_type: "compound".to_string(),
                surface: String::new(),
                lemma: String::new(),
                gloss: String::new(),
                morph: String::new(),
                strong: String::new(),
                xml_id: String::new(),
                referent: String::new(),
                subjref: String::new(),
                frame: String::new(),
                children: clauses,
            }
        };

        let mut tokens = Vec::new();
        flatten_text(&root, &mut tokens);
        out.push(VerseSyntax {
            verse_id: vid,
            language: "heb".to_string(),
            sentence_text: tokens.join(" "),
            root,
        });
        count += 1;
    }

    Ok(count)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let t0 = Instant::now();
    let raw_dir = PathBuf::from("data-raw");
    let out_dir = PathBuf::from("apps/web/public/packs");

    let mut nt_by_verse: BTreeMap<u32, Vec<SyntaxNode>> = BTreeMap::new();
    let lowfat_dir = raw_dir.join("macula-greek-lowfat");
    let mut xml_files: Vec<PathBuf> = fs::read_dir(&lowfat_dir)?
        .filter_map(|e| e.ok().map(|x| x.path()))
        .filter(|p| p.extension().and_then(|e| e.to_str()) == Some("xml"))
        .collect();
    xml_files.sort();

    for f in &xml_files {
        parse_greek_lowfat_file(f, &mut nt_by_verse)?;
    }

    let mut verses: Vec<VerseSyntax> = Vec::with_capacity(nt_by_verse.len() + 24000);
    for (vid, mut roots) in nt_by_verse {
        let root = if roots.len() == 1 {
            roots.pop().unwrap()
        } else {
            SyntaxNode {
                node_type: "cl".to_string(),
                role: String::new(),
                rule: "Sentence".to_string(),
                clause_type: "compound".to_string(),
                surface: String::new(),
                lemma: String::new(),
                gloss: String::new(),
                morph: String::new(),
                strong: String::new(),
                xml_id: String::new(),
                referent: String::new(),
                subjref: String::new(),
                frame: String::new(),
                children: roots,
            }
        };
        let mut tokens = Vec::new();
        flatten_text(&root, &mut tokens);
        verses.push(VerseSyntax {
            verse_id: vid,
            language: "grc".to_string(),
            sentence_text: tokens.join(" "),
            root,
        });
    }
    let nt_count = verses.len();

    let heb_tsv = raw_dir.join("macula-hebrew.tsv");
    let ot_count = if heb_tsv.exists() {
        compile_hebrew_syntax(&heb_tsv, &mut verses)?
    } else {
        0
    };

    let manifest = PackManifest {
        id: "macula-syntax-trees".into(),
        code: "SYNTAX".into(),
        title: "MACULA Greek LOWFAT & Hebrew Clause Syntax Trees".into(),
        kind: PackKind::Syntax,
        language: "mul".into(),
        is_rtl: false,
        has_morphology: true,
        license: "CC BY 4.0".into(),
        attribution: "Clear Bible MACULA Greek (LOWFAT Trees) & MACULA Hebrew (Groves/Participants)".into(),
        source_url: "https://github.com/Clear-Bible/macula-greek".into(),
    };

    let pack_data = SyntaxPackData {
        manifest: manifest.clone(),
        verses,
    };
    let raw_bytes = SyntaxPack::to_bytes(&pack_data)?;
    let zst_bytes = zstd::encode_all(raw_bytes.as_slice(), 9)?;
    fs::write(out_dir.join("syntax.spack"), &zst_bytes)?;

    // Update apps/web/public/packs/index.json cleanly
    let idx_path = out_dir.join("index.json");
    let mut index: Vec<serde_json::Value> = serde_json::from_str(&fs::read_to_string(&idx_path)?)?;
    index.retain(|e| e.get("file").and_then(|v| v.as_str()) != Some("syntax.spack"));
    index.push(serde_json::json!({
        "file": "syntax.spack",
        "tier": "background",
        "size": zst_bytes.len(),
        "manifest": manifest,
    }));
    fs::write(&idx_path, serde_json::to_string_pretty(&index)?)?;

    println!(
        "[SYNTAX]  {} NT trees + {} OT clause trees -> {:.2} MB raw / {:.2} MB zst ({:.0} ms)",
        nt_count,
        ot_count,
        raw_bytes.len() as f64 / 1_048_576.0,
        zst_bytes.len() as f64 / 1_048_576.0,
        t0.elapsed().as_millis()
    );
    Ok(())
}
