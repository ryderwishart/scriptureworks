use std::collections::{HashMap, HashSet};
use roaring::RoaringBitmap;
use serde::{Deserialize, Serialize};

use crate::analysis::diff_verse_words;
use crate::canon::{book_name, VerseId};
use crate::pack::TextPack;

/// Word List Manager (WLM) item
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WordListItem {
    pub lemma: String,
    pub norm_lemma: String,
    pub strong: String,
    pub gloss: String,
    pub morph_sample: String,
    pub range_count: u32,
    pub corpus_count: u32,
    pub sample_verse_id: u32,
    pub sample_ref: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WordListFilter {
    pub books: Option<Vec<u8>>,
    pub chapter: Option<u16>,
    pub verse_ids: Option<Vec<u32>>,
    pub min_freq: Option<u32>,
    pub max_freq: Option<u32>,
    pub max_corpus_freq: Option<u32>,
    pub pos_code: Option<String>, // "noun", "verb", "adj", etc.
    pub limit: usize,
}

/// Extracts a vocabulary frequency list from a TextPack matching the specified range & filters.
pub fn extract_word_list(pack: &TextPack, filter: &WordListFilter) -> Vec<WordListItem> {
    let verse_set: Option<HashSet<u32>> = filter
        .verse_ids
        .as_ref()
        .map(|v| v.iter().copied().collect());
    let book_set: Option<HashSet<u8>> = filter
        .books
        .as_ref()
        .map(|b| b.iter().copied().collect());

    let pos_target = filter.pos_code.as_deref().and_then(|p| match p.to_ascii_lowercase().as_str() {
        "noun" => Some(crate::morph::POS_NOUN),
        "verb" => Some(crate::morph::POS_VERB),
        "adj" | "adjective" => Some(crate::morph::POS_ADJ),
        "adv" | "adverb" => Some(crate::morph::POS_ADV),
        "prep" | "preposition" => Some(crate::morph::POS_PREP),
        "conj" | "conjunction" => Some(crate::morph::POS_CONJ),
        _ => None,
    });

    // key = norm_lemma_id (or norm_id for unlemmatized English packs)
    let use_lemma = pack.data.manifest.has_morphology;
    let mut agg: HashMap<u32, (u32, usize, u32)> = HashMap::new(); // key -> (count, first_tid, first_vraw)

    for vs in &pack.data.verses {
        let vid = vs.verse_id;
        if let Some(ref bset) = book_set {
            if !bset.contains(&vid.book()) {
                continue;
            }
        }
        if let Some(ch) = filter.chapter {
            if vid.chapter() != ch {
                continue;
            }
        }
        if let Some(ref vset) = verse_set {
            if !vset.contains(&vid.raw()) {
                continue;
            }
        }
        let start = vs.token_start as usize;
        let end = start + vs.token_len as usize;
        for tid in start..end {
            if let Some(pt) = pos_target {
                if pack.morph_bits(tid as u32).pos() != pt {
                    continue;
                }
            }
            let key = if use_lemma {
                pack.data.norm_lemma_ids[tid]
            } else {
                pack.data.norm_ids[tid]
            };
            if key == 0 {
                continue;
            }
            let entry = agg.entry(key).or_insert((0, tid, vid.raw()));
            entry.0 += 1;
        }
    }

    let mut items: Vec<WordListItem> = Vec::with_capacity(agg.len());
    for (key, (range_count, first_tid, first_vraw)) in agg {
        if let Some(mn) = filter.min_freq {
            if range_count < mn { continue; }
        }
        if let Some(mx) = filter.max_freq {
            if range_count > mx { continue; }
        }
        let corpus_count = if use_lemma {
            pack.lemma_tokens.get(&key).map(|v| v.len() as u32).unwrap_or(range_count)
        } else {
            pack.norm_tokens.get(&key).map(|v| v.len() as u32).unwrap_or(range_count)
        };
        if let Some(mxc) = filter.max_corpus_freq {
            if corpus_count > mxc { continue; }
        }
        let lemma = if use_lemma {
            pack.s(pack.data.lemma_ids[first_tid]).to_string()
        } else {
            pack.s(pack.data.surface_ids[first_tid]).to_string()
        };
        items.push(WordListItem {
            lemma,
            norm_lemma: pack.s(key).to_string(),
            strong: pack.s(pack.data.strong_ids[first_tid]).to_string(),
            gloss: pack.s(pack.data.gloss_ids[first_tid]).to_string(),
            morph_sample: pack.s(pack.data.morph_code_ids[first_tid]).to_string(),
            range_count,
            corpus_count,
            sample_verse_id: first_vraw,
            sample_ref: VerseId(first_vraw).format_short(),
        });
    }

    items.sort_by(|a, b| b.range_count.cmp(&a.range_count).then_with(|| a.lemma.cmp(&b.lemma)));
    if filter.limit > 0 && items.len() > filter.limit {
        items.truncate(filter.limit);
    }
    items
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SetOp {
    Union,
    Intersection,
    Difference,
}

/// Performs set operations (Union / Intersection / Difference) on two Word Lists (e.g., words in Romans NOT in Galatians).
pub fn combine_word_lists(a: &[WordListItem], b: &[WordListItem], op: SetOp) -> Vec<WordListItem> {
    let b_keys: HashSet<&str> = b.iter().map(|x| x.norm_lemma.as_str()).collect();
    match op {
        SetOp::Intersection => a
            .iter()
            .filter(|x| b_keys.contains(x.norm_lemma.as_str()))
            .cloned()
            .collect(),
        SetOp::Difference => a
            .iter()
            .filter(|x| !b_keys.contains(x.norm_lemma.as_str()))
            .cloned()
            .collect(),
        SetOp::Union => {
            let mut map: HashMap<String, WordListItem> = HashMap::new();
            for item in a {
                map.insert(item.norm_lemma.clone(), item.clone());
            }
            for item in b {
                map.entry(item.norm_lemma.clone())
                    .and_modify(|e| e.range_count += item.range_count)
                    .or_insert_with(|| item.clone());
            }
            let mut out: Vec<WordListItem> = map.into_values().collect();
            out.sort_by(|x, y| y.range_count.cmp(&x.range_count).then_with(|| x.lemma.cmp(&y.lemma)));
            out
        }
    }
}

/// Hardware-speed RoaringBitmap set operations for Verse List Manager (VLM).
pub fn combine_verse_lists(a: &[u32], b: &[u32], op: SetOp) -> Vec<u32> {
    let ba: RoaringBitmap = a.iter().copied().collect();
    let bb: RoaringBitmap = b.iter().copied().collect();
    let res = match op {
        SetOp::Union => ba | bb,
        SetOp::Intersection => ba & bb,
        SetOp::Difference => ba - bb,
    };
    res.iter().collect()
}

/// Related Verses / Phrase Matching (TF-IDF weighted rare-lemma overlap).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelatedVerse {
    pub verse_id: u32,
    pub reference: String,
    pub score: f32,
    pub shared_words: Vec<String>,
    pub snippet: String,
}

pub fn find_related_verses(pack: &TextPack, verse_id: VerseId, limit: usize) -> Vec<RelatedVerse> {
    let Some(&vidx) = pack.verse_lookup.get(&verse_id) else {
        return Vec::new();
    };
    let span = pack.data.verses[vidx as usize];
    let use_lemma = pack.data.manifest.has_morphology;
    let total_verses = pack.data.verses.len().max(1) as f32;

    // Collect distinct non-stopword keys in the anchor verse
    let mut anchor_keys: Vec<(u32, f32, String)> = Vec::new();
    let mut seen = HashSet::new();
    for tid in span.token_start..(span.token_start + span.token_len as u32) {
        let t = tid as usize;
        let key = if use_lemma {
            pack.data.norm_lemma_ids[t]
        } else {
            pack.data.norm_ids[t]
        };
        if key == 0 || !seen.insert(key) {
            continue;
        }
        let df = if use_lemma {
            pack.lemma_verses.get(&key).map(|bm| bm.len() as f32).unwrap_or(0.0)
        } else {
            pack.norm_verses.get(&key).map(|bm| bm.len() as f32).unwrap_or(0.0)
        };
        // Skip ultra-common function words (occurring in > 12% of verses)
        if df <= 1.0 || df > total_verses * 0.12 {
            continue;
        }
        let idf = (total_verses / df).ln().max(0.5);
        let disp = if use_lemma {
            pack.s(pack.data.lemma_ids[t]).to_string()
        } else {
            pack.s(pack.data.surface_ids[t]).to_string()
        };
        anchor_keys.push((key, idf, disp));
    }

    let mut scores: HashMap<u32, (f32, Vec<String>)> = HashMap::new();
    for (key, idf, disp) in &anchor_keys {
        let bm = if use_lemma {
            pack.lemma_verses.get(key)
        } else {
            pack.norm_verses.get(key)
        };
        if let Some(bm) = bm {
            for vraw in bm.iter() {
                if vraw == verse_id.raw() {
                    continue;
                }
                let entry = scores.entry(vraw).or_insert_with(|| (0.0, Vec::new()));
                entry.0 += *idf;
                entry.1.push(disp.clone());
            }
        }
    }

    let mut ranked: Vec<(u32, f32, Vec<String>)> = scores
        .into_iter()
        .filter(|(_, (_, shared))| shared.len() >= 2)
        .map(|(v, (s, w))| (v, s, w))
        .collect();

    ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    ranked.truncate(limit);

    ranked
        .into_iter()
        .map(|(vraw, score, shared_words)| {
            let vid = VerseId(vraw);
            RelatedVerse {
                verse_id: vraw,
                reference: vid.format_short(),
                score: (score * 10.0).round() / 10.0,
                shared_words,
                snippet: pack.verse_text(vid).unwrap_or_default(),
            }
        })
        .collect()
}

/// Curated Manuscript & IIIF Resource Links for the MSS Tab
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManuscriptWitness {
    pub id: String,
    pub siglum: String,
    pub name: String,
    pub date: String,
    pub scope: String,
    pub repository: String,
    pub viewer_url: String,
    pub iiif_manifest: Option<String>,
    pub notes: String,
}

pub fn manuscript_witnesses_for_verse(verse_id: VerseId) -> Vec<ManuscriptWitness> {
    let book = verse_id.book();
    let ch = verse_id.chapter();
    let v = verse_id.verse();
    let bname = book_name(book).unwrap_or("Bible");
    let mut out = Vec::new();

    if book <= 39 {
        // Old Testament witnesses
        out.push(ManuscriptWitness {
            id: "leningrad".into(),
            siglum: "L (B19A)".into(),
            name: "Codex Leningradensis (WLC Base)".into(),
            date: "AD 1008".into(),
            scope: "Complete Hebrew Bible".into(),
            repository: "National Library of Russia / Tanach.us".into(),
            viewer_url: format!("https://www.tanach.us/Tanach.xml?{}{}:{}", crate::canon::book_bw_abbr(book).unwrap_or("Gen"), ch, v),
            iiif_manifest: None,
            notes: "Oldest complete manuscript of the Masoretic Hebrew Bible; base text of BHS & WLC.".into(),
        });
        out.push(ManuscriptWitness {
            id: "dss".into(),
            siglum: "DSS (Qumran)".into(),
            name: "Leon Levy Dead Sea Scrolls Digital Library".into(),
            date: "3rd c. BCE – 1st c. CE".into(),
            scope: "Biblical & Non-Biblical Scrolls".into(),
            repository: "Israel Antiquities Authority (IAA)".into(),
            viewer_url: format!("https://www.deadseascrolls.org.il/explore-the-archive/search#q={}", bname),
            iiif_manifest: None,
            notes: "Multispectral high-resolution imaging of Qumran biblical fragments (including Great Isaiah Scroll 1QIsa-a).".into(),
        });
        out.push(ManuscriptWitness {
            id: "vaticanus-lxx".into(),
            siglum: "B (03)".into(),
            name: "Codex Vaticanus (LXX Greek OT)".into(),
            date: "4th century AD".into(),
            scope: "Nearly complete Greek OT (LXX) & NT".into(),
            repository: "Biblioteca Apostolica Vaticana (DigiVatLib IIIF)".into(),
            viewer_url: "https://digi.vatlib.it/view/MSS_Vat.gr.1209".into(),
            iiif_manifest: Some("https://digi.vatlib.it/iiif/MSS_Vat.gr.1209/manifest.json".into()),
            notes: "Primary uncial witness for Rahlfs and Swete editions of the Greek Septuagint.".into(),
        });
        out.push(ManuscriptWitness {
            id: "sinaiticus-lxx".into(),
            siglum: "א (01)".into(),
            name: "Codex Sinaiticus (LXX & NT)".into(),
            date: "Mid-4th century AD".into(),
            scope: "Major portions of LXX + Complete NT".into(),
            repository: "British Library / Leipzig / Codex Sinaiticus Project".into(),
            viewer_url: format!("https://codexsinaiticus.org/en/manuscript.aspx?book={}&chapter={}&verse={}", book, ch, v),
            iiif_manifest: None,
            notes: "High-resolution folios with scribal correction layers and TEI transcription.".into(),
        });
    } else {
        // New Testament witnesses
        let nt_book_code = book; // 40..=66
        out.push(ManuscriptWitness {
            id: "sinaiticus".into(),
            siglum: "א (01)".into(),
            name: "Codex Sinaiticus".into(),
            date: "c. AD 330–360".into(),
            scope: "Complete Greek New Testament".into(),
            repository: "Codex Sinaiticus Project (BL / Leipzig)".into(),
            viewer_url: format!("https://codexsinaiticus.org/en/manuscript.aspx?book={}&chapter={}&verse={}", nt_book_code - 6, ch, v),
            iiif_manifest: None,
            notes: "Earliest complete copy of the Christian New Testament (Alexandrian witness).".into(),
        });
        out.push(ManuscriptWitness {
            id: "vaticanus".into(),
            siglum: "B (03)".into(),
            name: "Codex Vaticanus (Vat.gr.1209)".into(),
            date: "c. AD 300–325".into(),
            scope: "Gospels, Acts, General Epistles, Paul (to Heb 9:14)".into(),
            repository: "Vatican Apostolic Library (DigiVatLib IIIF)".into(),
            viewer_url: "https://digi.vatlib.it/view/MSS_Vat.gr.1209".into(),
            iiif_manifest: Some("https://digi.vatlib.it/iiif/MSS_Vat.gr.1209/manifest.json".into()),
            notes: "Premier early Alexandrian uncial; full IIIF manifest available directly from DigiVatLib.".into(),
        });
        if (40..=44).contains(&book) {
            out.push(ManuscriptWitness {
                id: "bezae".into(),
                siglum: "D (05)".into(),
                name: "Codex Bezae Cantabrigiensis".into(),
                date: "5th century AD".into(),
                scope: "Gospels & Acts (Bilingual Greek / Latin)".into(),
                repository: "Cambridge Digital Library (IIIF)".into(),
                viewer_url: "https://cudl.lib.cam.ac.uk/view/MS-NN-00002-00041/1".into(),
                iiif_manifest: Some("https://cudl.lib.cam.ac.uk/iiif/MS-NN-00002-00041".into()),
                notes: "Principal representative of the Western text-type with facing Greek & Old Latin columns.".into(),
            });
        }
        if book == 43 {
            out.push(ManuscriptWitness {
                id: "p66".into(),
                siglum: "𝔓66".into(),
                name: "Papyrus 66 (Bodmer II)".into(),
                date: "c. AD 200".into(),
                scope: "Gospel of John (near-complete)".into(),
                repository: "INTF / NTVMR (Münster) & CSNTM".into(),
                viewer_url: "https://ntvmr.uni-muenster.de/manuscript-workspace?docID=10066".into(),
                iiif_manifest: None,
                notes: "One of the earliest and best-preserved early papyri of the Gospel of John.".into(),
            });
        }
        if (45..=58).contains(&book) {
            out.push(ManuscriptWitness {
                id: "p46".into(),
                siglum: "𝔓46".into(),
                name: "Papyrus 46 (Chester Beatty II)".into(),
                date: "c. AD 175–225".into(),
                scope: "Pauline Epistles & Hebrews".into(),
                repository: "Chester Beatty Library / Univ. of Michigan / CSNTM".into(),
                viewer_url: "https://ntvmr.uni-muenster.de/manuscript-workspace?docID=10046".into(),
                iiif_manifest: None,
                notes: "Earliest surviving collection of Paul's letters (Romans through 1 Thessalonians + Hebrews).".into(),
            });
        }
        out.push(ManuscriptWitness {
            id: "ntvmr".into(),
            siglum: "INTF".into(),
            name: "New Testament Virtual Manuscript Room (NTVMR)".into(),
            date: "2nd–16th c. AD".into(),
            scope: "5,800+ cataloged Greek NT witnesses".into(),
            repository: "University of Münster (INTF)".into(),
            viewer_url: format!(
                "https://ntvmr.uni-muenster.de/nt-transcripts?indexContent={}.{}",
                crate::canon::book_bw_abbr(book).unwrap_or("Joh"),
                ch
            ),
            iiif_manifest: None,
            notes: "Search all digitized Greek NT papyri, uncials, and minuscules by verse.".into(),
        });
    }
    out
}

/// NT Textual Variant Comparison between N1904 (Nestle 1904) and SRGNT (CNTR Statistical Restoration)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VariantReport {
    pub verse_id: u32,
    pub reference: String,
    pub has_difference: bool,
    pub editions: Vec<EditionLine>,
    pub witnesses: Vec<ManuscriptWitness>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EditionLine {
    pub code: String,
    pub title: String,
    pub text: String,
    pub diff_spans: Vec<crate::analysis::DiffSpan>,
}

pub fn build_variant_report(
    packs: &HashMap<String, TextPack>,
    verse_id: VerseId,
) -> VariantReport {
    let mut editions = Vec::new();
    let order: &[&str] = if verse_id.book() >= 40 {
        &["N1904", "SRGNT"]
    } else {
        &["WLC", "LXX"]
    };

    let mut base_text: Option<String> = None;
    let mut has_difference = false;

    for &code in order {
        if let Some(p) = packs.get(code) {
            if let Some(txt) = p.verse_text(verse_id) {
                let spans = if let Some(ref base) = base_text {
                    if p.data.manifest.language == "grc" && verse_id.book() >= 40 {
                        let d = diff_verse_words(base, &txt);
                        if d.iter().any(|s| s.changed) {
                            has_difference = true;
                        }
                        d
                    } else {
                        vec![crate::analysis::DiffSpan { text: txt.clone(), changed: false }]
                    }
                } else {
                    base_text = Some(txt.clone());
                    vec![crate::analysis::DiffSpan { text: txt.clone(), changed: false }]
                };
                editions.push(EditionLine {
                    code: p.data.manifest.code.clone(),
                    title: p.data.manifest.title.clone(),
                    text: txt,
                    diff_spans: spans,
                });
            }
        }
    }

    VariantReport {
        verse_id: verse_id.raw(),
        reference: verse_id.format_short(),
        has_difference,
        editions,
        witnesses: manuscript_witnesses_for_verse(verse_id),
    }
}

/// Curated Synoptic Gospels & OT-in-NT Synopsis Catalog
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SynopsisPassageRef {
    pub label: String,
    pub book: u8,
    pub chapter: u16,
    pub start_verse: u16,
    pub end_verse: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SynopsisPericope {
    pub id: String,
    pub category: String, // "Gospels" | "OT in NT"
    pub title: String,
    pub parallels: Vec<SynopsisPassageRef>,
}

pub fn synopsis_catalog() -> Vec<SynopsisPericope> {
    vec![
        // SYNOPTIC GOSPELS
        SynopsisPericope {
            id: "baptism".into(),
            category: "Gospels".into(),
            title: "The Baptism of Jesus".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Matthew 3:13-17".into(), book: 40, chapter: 3, start_verse: 13, end_verse: 17 },
                SynopsisPassageRef { label: "Mark 1:9-11".into(), book: 41, chapter: 1, start_verse: 9, end_verse: 11 },
                SynopsisPassageRef { label: "Luke 3:21-22".into(), book: 42, chapter: 3, start_verse: 21, end_verse: 22 },
                SynopsisPassageRef { label: "John 1:29-34".into(), book: 43, chapter: 1, start_verse: 29, end_verse: 34 },
            ],
        },
        SynopsisPericope {
            id: "temptation".into(),
            category: "Gospels".into(),
            title: "The Temptation in the Wilderness".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Matthew 4:1-11".into(), book: 40, chapter: 4, start_verse: 1, end_verse: 11 },
                SynopsisPassageRef { label: "Mark 1:12-13".into(), book: 41, chapter: 1, start_verse: 12, end_verse: 13 },
                SynopsisPassageRef { label: "Luke 4:1-13".into(), book: 42, chapter: 4, start_verse: 1, end_verse: 13 },
            ],
        },
        SynopsisPericope {
            id: "beatitudes".into(),
            category: "Gospels".into(),
            title: "The Beatitudes".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Matthew 5:3-12".into(), book: 40, chapter: 5, start_verse: 3, end_verse: 12 },
                SynopsisPassageRef { label: "Luke 6:20-23".into(), book: 42, chapter: 6, start_verse: 20, end_verse: 23 },
            ],
        },
        SynopsisPericope {
            id: "lords-prayer".into(),
            category: "Gospels".into(),
            title: "The Lord’s Prayer".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Matthew 6:9-13".into(), book: 40, chapter: 6, start_verse: 9, end_verse: 13 },
                SynopsisPassageRef { label: "Luke 11:2-4".into(), book: 42, chapter: 11, start_verse: 2, end_verse: 4 },
            ],
        },
        SynopsisPericope {
            id: "sower".into(),
            category: "Gospels".into(),
            title: "Parable of the Sower".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Matthew 13:1-9".into(), book: 40, chapter: 13, start_verse: 1, end_verse: 9 },
                SynopsisPassageRef { label: "Mark 4:1-9".into(), book: 41, chapter: 4, start_verse: 1, end_verse: 9 },
                SynopsisPassageRef { label: "Luke 8:4-8".into(), book: 42, chapter: 8, start_verse: 4, end_verse: 8 },
            ],
        },
        SynopsisPericope {
            id: "feeding-5000".into(),
            category: "Gospels".into(),
            title: "Feeding of the Five Thousand".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Matthew 14:13-21".into(), book: 40, chapter: 14, start_verse: 13, end_verse: 21 },
                SynopsisPassageRef { label: "Mark 6:32-44".into(), book: 41, chapter: 6, start_verse: 32, end_verse: 44 },
                SynopsisPassageRef { label: "Luke 9:10-17".into(), book: 42, chapter: 9, start_verse: 10, end_verse: 17 },
                SynopsisPassageRef { label: "John 6:1-14".into(), book: 43, chapter: 6, start_verse: 1, end_verse: 14 },
            ],
        },
        SynopsisPericope {
            id: "peter-confession".into(),
            category: "Gospels".into(),
            title: "Peter’s Confession at Caesarea Philippi".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Matthew 16:13-20".into(), book: 40, chapter: 16, start_verse: 13, end_verse: 20 },
                SynopsisPassageRef { label: "Mark 8:27-30".into(), book: 41, chapter: 8, start_verse: 27, end_verse: 30 },
                SynopsisPassageRef { label: "Luke 9:18-21".into(), book: 42, chapter: 9, start_verse: 18, end_verse: 21 },
            ],
        },
        SynopsisPericope {
            id: "transfiguration".into(),
            category: "Gospels".into(),
            title: "The Transfiguration".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Matthew 17:1-8".into(), book: 40, chapter: 17, start_verse: 1, end_verse: 8 },
                SynopsisPassageRef { label: "Mark 9:2-8".into(), book: 41, chapter: 9, start_verse: 2, end_verse: 8 },
                SynopsisPassageRef { label: "Luke 9:28-36".into(), book: 42, chapter: 9, start_verse: 28, end_verse: 36 },
            ],
        },
        SynopsisPericope {
            id: "last-supper".into(),
            category: "Gospels".into(),
            title: "Institution of the Lord’s Supper".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Matthew 26:26-29".into(), book: 40, chapter: 26, start_verse: 26, end_verse: 29 },
                SynopsisPassageRef { label: "Mark 14:22-25".into(), book: 41, chapter: 14, start_verse: 22, end_verse: 25 },
                SynopsisPassageRef { label: "Luke 22:14-20".into(), book: 42, chapter: 22, start_verse: 14, end_verse: 20 },
                SynopsisPassageRef { label: "1 Cor 11:23-26".into(), book: 46, chapter: 11, start_verse: 23, end_verse: 26 },
            ],
        },
        SynopsisPericope {
            id: "resurrection".into(),
            category: "Gospels".into(),
            title: "The Empty Tomb & Resurrection".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Matthew 28:1-10".into(), book: 40, chapter: 28, start_verse: 1, end_verse: 10 },
                SynopsisPassageRef { label: "Mark 16:1-8".into(), book: 41, chapter: 16, start_verse: 1, end_verse: 8 },
                SynopsisPassageRef { label: "Luke 24:1-12".into(), book: 42, chapter: 24, start_verse: 1, end_verse: 12 },
                SynopsisPassageRef { label: "John 20:1-10".into(), book: 43, chapter: 20, start_verse: 1, end_verse: 10 },
            ],
        },
        // OT-IN-NT QUOTATIONS (MT + LXX + NT!)
        SynopsisPericope {
            id: "ot-gen15-rom4".into(),
            category: "OT in NT".into(),
            title: "Abraham Believed God (Gen 15:6 → Rom 4 / Gal 3 / Jas 2)".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Genesis 15:6".into(), book: 1, chapter: 15, start_verse: 6, end_verse: 6 },
                SynopsisPassageRef { label: "Romans 4:3".into(), book: 45, chapter: 4, start_verse: 3, end_verse: 3 },
                SynopsisPassageRef { label: "Galatians 3:6".into(), book: 48, chapter: 3, start_verse: 6, end_verse: 6 },
                SynopsisPassageRef { label: "James 2:23".into(), book: 59, chapter: 2, start_verse: 23, end_verse: 23 },
            ],
        },
        SynopsisPericope {
            id: "ot-hab2-rom1".into(),
            category: "OT in NT".into(),
            title: "The Righteous Shall Live by Faith (Hab 2:4 → Rom 1 / Gal 3 / Heb 10)".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Habakkuk 2:4".into(), book: 35, chapter: 2, start_verse: 4, end_verse: 4 },
                SynopsisPassageRef { label: "Romans 1:17".into(), book: 45, chapter: 1, start_verse: 17, end_verse: 17 },
                SynopsisPassageRef { label: "Galatians 3:11".into(), book: 48, chapter: 3, start_verse: 11, end_verse: 11 },
                SynopsisPassageRef { label: "Hebrews 10:38".into(), book: 58, chapter: 10, start_verse: 38, end_verse: 38 },
            ],
        },
        SynopsisPericope {
            id: "ot-isa53-1pe2".into(),
            category: "OT in NT".into(),
            title: "The Suffering Servant (Isa 53:4-9 → 1 Pet 2:22-25)".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Isaiah 53:4-9".into(), book: 23, chapter: 53, start_verse: 4, end_verse: 9 },
                SynopsisPassageRef { label: "1 Peter 2:22-25".into(), book: 60, chapter: 2, start_verse: 22, end_verse: 25 },
            ],
        },
        SynopsisPericope {
            id: "ot-jer31-heb8".into(),
            category: "OT in NT".into(),
            title: "The New Covenant (Jer 31:31-34 → Heb 8:8-12)".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Jeremiah 31:31-34".into(), book: 24, chapter: 31, start_verse: 31, end_verse: 34 },
                SynopsisPassageRef { label: "Hebrews 8:8-12".into(), book: 58, chapter: 8, start_verse: 8, end_verse: 12 },
            ],
        },
        SynopsisPericope {
            id: "ot-psa110-heb".into(),
            category: "OT in NT".into(),
            title: "Lord Said to My Lord / Melchizedek (Ps 110:1,4 → Mat 22 / Heb 5-7)".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Psalm 110:1-4".into(), book: 19, chapter: 110, start_verse: 1, end_verse: 4 },
                SynopsisPassageRef { label: "Matthew 22:41-46".into(), book: 40, chapter: 22, start_verse: 41, end_verse: 46 },
                SynopsisPassageRef { label: "Hebrews 7:17-21".into(), book: 58, chapter: 7, start_verse: 17, end_verse: 21 },
            ],
        },
        SynopsisPericope {
            id: "ot-joel2-act2".into(),
            category: "OT in NT".into(),
            title: "Outpouring of the Spirit (Joel 2:28-32 → Acts 2:17-21)".into(),
            parallels: vec![
                SynopsisPassageRef { label: "Joel 2:28-32".into(), book: 29, chapter: 2, start_verse: 28, end_verse: 32 },
                SynopsisPassageRef { label: "Acts 2:17-21".into(), book: 44, chapter: 2, start_verse: 17, end_verse: 21 },
            ],
        },
    ]
}
