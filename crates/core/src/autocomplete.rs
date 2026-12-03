use std::collections::HashSet;

use serde::{Deserialize, Serialize};

use crate::canon::{parse_reference, VerseId, BOOKS};
use crate::gse::gse_presets;
use crate::normalize::{normalize_greek, normalize_hebrew, phonetic_to_greek, phonetic_to_hebrew};
use crate::tools::synopsis_catalog;
use crate::Engine;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutocompleteItem {
    pub id: String,
    pub category: String,
    pub title: String,
    pub subtitle: String,
    pub badge: Option<String>,
    pub script: Option<String>,
    pub action_kind: String, // "command" | "jump" | "gse_preset" | "tool" | "synopsis"
    pub action_value: String,
    pub target_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutocompleteSection {
    pub id: String,
    pub label: String,
    pub items: Vec<AutocompleteItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutocompleteResponse {
    pub query: String,
    pub sections: Vec<AutocompleteSection>,
}

struct GrammarEntry {
    title: &'static str,
    subtitle: &'static str,
    version: &'static str,
    cmd: &'static str,
    badge: &'static str,
    keywords: &'static [&'static str],
}

const GRAMMAR_CATALOG: &[GrammarEntry] = &[
    GrammarEntry {
        title: "Participle (Greek)",
        subtitle: "All Greek participial forms in N1904",
        version: "N1904",
        cmd: ".*@vp*",
        badge: "*@vp*",
        keywords: &["participle", "participles", "ptcp", "vp", "greek participle"],
    },
    GrammarEntry {
        title: "Passive Voice (Greek)",
        subtitle: "All Greek passive verb forms in N1904",
        version: "N1904",
        cmd: ".*@v**p*",
        badge: "*@v**p*",
        keywords: &["passive", "passive voice", "greek passive", "v**p"],
    },
    GrammarEntry {
        title: "Participle (Hebrew)",
        subtitle: "All Hebrew participles in WLC",
        version: "WLC",
        cmd: ".*@v*r*",
        badge: "*@v*r*",
        keywords: &["participle", "hebrew participle", "ptcp"],
    },
    GrammarEntry {
        title: "Aorist Participle (Greek)",
        subtitle: "Aorist participial forms (e.g. antecedent action)",
        version: "N1904",
        cmd: ".*@vpa*",
        badge: "*@vpa*",
        keywords: &["aorist", "participle", "aorist participle", "vpa"],
    },
    GrammarEntry {
        title: "Present Participle (Greek)",
        subtitle: "Present participial forms (ongoing/continuous)",
        version: "N1904",
        cmd: ".*@vpp*",
        badge: "*@vpp*",
        keywords: &["present", "participle", "present participle", "vpp"],
    },
    GrammarEntry {
        title: "Imperative Verbs (Greek)",
        subtitle: "All Greek commands & exhortations in N1904",
        version: "N1904",
        cmd: ".*@vm*",
        badge: "*@vm*",
        keywords: &["imperative", "imperatives", "command", "commands", "vm"],
    },
    GrammarEntry {
        title: "Subjunctive Mood (Greek)",
        subtitle: "Purpose, condition, and exhortation clauses",
        version: "N1904",
        cmd: ".*@vs*",
        badge: "*@vs*",
        keywords: &["subjunctive", "subjunctives", "vs", "purpose"],
    },
    GrammarEntry {
        title: "Optative Mood (Greek)",
        subtitle: "Rare wishes & prayers (e.g. μὴ γένοιτο)",
        version: "N1904",
        cmd: ".*@vo*",
        badge: "*@vo*",
        keywords: &["optative", "wish", "vo"],
    },
    GrammarEntry {
        title: "Infinitive (Greek)",
        subtitle: "All Greek infinitive verbs in N1904",
        version: "N1904",
        cmd: ".*@vn*",
        badge: "*@vn*",
        keywords: &["infinitive", "infinitives", "vn"],
    },
    GrammarEntry {
        title: "Perfect Tense (Greek)",
        subtitle: "Completed action with abiding results",
        version: "N1904",
        cmd: ".*@v*r*",
        badge: "*@v*r*",
        keywords: &["perfect", "perfect tense", "completed", "v*r"],
    },
    GrammarEntry {
        title: "Pluperfect Tense (Greek)",
        subtitle: "Past completed action in N1904",
        version: "N1904",
        cmd: ".*@v*l*",
        badge: "*@v*l*",
        keywords: &["pluperfect", "past perfect"],
    },
    GrammarEntry {
        title: "Middle Voice (Greek)",
        subtitle: "Subject-affected Greek verbs",
        version: "N1904",
        cmd: ".*@v**m*",
        badge: "*@v**m*",
        keywords: &["middle", "middle voice", "deponent"],
    },
    GrammarEntry {
        title: "Genitive Nouns (Greek)",
        subtitle: "Possessive, source, and descriptive genitives",
        version: "N1904",
        cmd: ".*@ng*",
        badge: "*@ng*",
        keywords: &["genitive", "genitive noun", "ng"],
    },
    GrammarEntry {
        title: "Dative Nouns (Greek)",
        subtitle: "Indirect object, sphere, or instrument",
        version: "N1904",
        cmd: ".*@nd*",
        badge: "*@nd*",
        keywords: &["dative", "dative noun", "nd"],
    },
    GrammarEntry {
        title: "Vocative Nouns (Greek)",
        subtitle: "Direct address forms in N1904",
        version: "N1904",
        cmd: ".*@nv*",
        badge: "*@nv*",
        keywords: &["vocative", "direct address", "nv"],
    },
    GrammarEntry {
        title: "Piel Stem (Hebrew)",
        subtitle: "Factitive / intensive Hebrew verbs in WLC",
        version: "WLC",
        cmd: ".*@vp*",
        badge: "*@vp*",
        keywords: &["piel", "hebrew piel", "intensive", "stem", "binyan"],
    },
    GrammarEntry {
        title: "Hiphil Stem (Hebrew)",
        subtitle: "Causative Hebrew verbs in WLC",
        version: "WLC",
        cmd: ".*@vh*",
        badge: "*@vh*",
        keywords: &["hiphil", "causative", "hebrew hiphil", "stem", "binyan"],
    },
    GrammarEntry {
        title: "Niphal Stem (Hebrew)",
        subtitle: "Passive / reflexive Hebrew verbs in WLC",
        version: "WLC",
        cmd: ".*@vn*",
        badge: "*@vn*",
        keywords: &["niphal", "passive", "reflexive", "hebrew niphal", "binyan"],
    },
    GrammarEntry {
        title: "Hithpael Stem (Hebrew)",
        subtitle: "Reflexive / iterative Hebrew verbs in WLC",
        version: "WLC",
        cmd: ".*@vt*",
        badge: "*@vt*",
        keywords: &["hithpael", "reflexive", "hebrew hithpael", "binyan"],
    },
    GrammarEntry {
        title: "Qal Wayyiqtol (Hebrew)",
        subtitle: "Narrative waw-consecutive verbs in WLC",
        version: "WLC",
        cmd: ".*@vqw*",
        badge: "*@vqw*",
        keywords: &["wayyiqtol", "waw consecutive", "qal", "narrative", "past"],
    },
    GrammarEntry {
        title: "Infinitive Absolute (Hebrew)",
        subtitle: "Emphatic Hebrew infinitive absolute forms",
        version: "WLC",
        cmd: ".*@v*a*",
        badge: "*@v*a*",
        keywords: &["infinitive absolute", "emphatic", "hebrew infinitive"],
    },
];

struct CorpusScopeEntry {
    title: &'static str,
    subtitle: &'static str,
    cmd: &'static str,
    badge: &'static str,
    keywords: &'static [&'static str],
}

const CORPUS_SCOPES: &[CorpusScopeEntry] = &[
    CorpusScopeEntry {
        title: "Pauline Epistles",
        subtitle: "Limit search scope to Romans – Philemon",
        cmd: "l rom-phm",
        badge: "Scope",
        keywords: &["paul", "pauline", "pauline epistles", "letters of paul"],
    },
    CorpusScopeEntry {
        title: "Pastoral Epistles",
        subtitle: "Limit search scope to 1–2 Timothy & Titus",
        cmd: "l 1ti-tit",
        badge: "Scope",
        keywords: &["pastoral", "pastoral epistles", "timothy", "titus"],
    },
    CorpusScopeEntry {
        title: "Pentateuch / Torah",
        subtitle: "Limit search scope to Genesis – Deuteronomy",
        cmd: "l gen-deu",
        badge: "Scope",
        keywords: &["pentateuch", "torah", "law", "moses"],
    },
    CorpusScopeEntry {
        title: "Four Gospels",
        subtitle: "Limit search scope to Matthew – John",
        cmd: "l mat-jhn",
        badge: "Scope",
        keywords: &["gospels", "four gospels", "synoptics"],
    },
    CorpusScopeEntry {
        title: "Prophets",
        subtitle: "Limit search scope to Isaiah – Malachi",
        cmd: "l isa-mal",
        badge: "Scope",
        keywords: &["prophets", "major prophets", "minor prophets"],
    },
];

struct ToolEntry {
    id: &'static str,
    title: &'static str,
    subtitle: &'static str,
    badge: &'static str,
    keywords: &'static [&'static str],
}

const TOOL_CATALOG: &[ToolEntry] = &[
    ToolEntry {
        id: "gse",
        title: "Graphical Search Engine (GSE)",
        subtitle: "Visual syntax, proximity & agreement builder",
        badge: "Tool",
        keywords: &["gse", "graphical", "syntax", "grammar", "search", "agreement"],
    },
    ToolEntry {
        id: "wlm",
        title: "Word List Manager",
        subtitle: "Book vocabulary, hapax legomena & set operations",
        badge: "Tool",
        keywords: &["word list", "wlm", "hapax", "vocabulary", "vocab", "frequency"],
    },
    ToolEntry {
        id: "vlm",
        title: "Verse List Manager",
        subtitle: "Save, intersect & compare passage collections",
        badge: "Tool",
        keywords: &["verse list", "vlm", "saved", "passages", "collection"],
    },
    ToolEntry {
        id: "synopsis",
        title: "Synopsis & OT-in-NT Harmony",
        subtitle: "Side-by-side Synoptic Gospels & OT quotations",
        badge: "Tool",
        keywords: &["synopsis", "harmony", "parallel", "parallels", "synoptic", "parable"],
    },
    ToolEntry {
        id: "flashcards",
        title: "Vocabulary Flashcards",
        subtitle: "Drill Greek & Hebrew vocabulary from active chapter",
        badge: "Tool",
        keywords: &["flashcards", "cards", "drill", "study", "memorize", "vocab"],
    },
    ToolEntry {
        id: "report",
        title: "Exegetical Dossier Export",
        subtitle: "Publication-ready Markdown study brief",
        badge: "Tool",
        keywords: &["dossier", "report", "export", "markdown", "copy", "sermon"],
    },
    ToolEntry {
        id: "manuscripts",
        title: "Deep-Zoom Manuscript Explorer (IIIF)",
        subtitle: "Codex Vaticanus (B/03) & Codex Bezae (D/05) live folios",
        badge: "IIIF",
        keywords: &["manuscript", "manuscripts", "mss", "vaticanus", "bezae", "codex", "folio", "papyrus", "iiif"],
    },
    ToolEntry {
        id: "phrasing",
        title: "Phrasing & Arcing Studio",
        subtitle: "Indent Greek/Hebrew clauses, tag relations & export SVG",
        badge: "Tool",
        keywords: &["phrasing", "arcing", "diagram", "diagramming", "clauses", "syntax", "outline"],
    },
    ToolEntry {
        id: "atlas",
        title: "Biblical Atlas & Geography",
        subtitle: "Offline ancient map auto-linked to passage places",
        badge: "Map",
        keywords: &["atlas", "map", "maps", "geography", "places", "jerusalem", "galilee", "paul journeys"],
    },
    ToolEntry {
        id: "perf",
        title: "Packs & Performance Telemetry",
        subtitle: "15 open scholarly modules & live worker timings",
        badge: "Packs",
        keywords: &["packs", "modules", "performance", "telemetry", "licenses", "resources"],
    },
];

fn truncate_snippet(s: &str, max_chars: usize) -> String {
    if s.chars().count() <= max_chars {
        return s.to_string();
    }
    let cut: String = s.chars().take(max_chars).collect();
    format!("{}…", cut.trim_end())
}

pub fn autocomplete(engine: &Engine, raw_query: &str, active_version: &str) -> AutocompleteResponse {
    let trimmed = raw_query.trim();
    if trimmed.is_empty() {
        return AutocompleteResponse {
            query: String::new(),
            sections: Vec::new(),
        };
    }

    // -------------------------------------------------------------------------
    // 0. MORPHOLOGY COMPLETION AFTER '@' (e.g., `.pisteuw@`, `.pisteuw@vp`, `agapaw@aor`)
    // -------------------------------------------------------------------------
    if let Some((head_part, morph_part)) = trimmed.rsplit_once('@') {
        let m_lower = morph_part.trim().to_ascii_lowercase();
        let is_heb = active_version.eq_ignore_ascii_case("WLC");
        let target_ver = if is_heb { "WLC" } else { "N1904" };
        let mut morph_items: Vec<AutocompleteItem> = Vec::new();
        for g in GRAMMAR_CATALOG {
            if (is_heb && g.version != "WLC") || (!is_heb && g.version == "WLC") {
                continue;
            }
            let code = g.badge.trim_start_matches("*@");
            let tl = g.title.to_ascii_lowercase();
            let hit = m_lower.is_empty()
                || code.starts_with(&m_lower)
                || tl.contains(&m_lower)
                || g.keywords.iter().any(|k| k.starts_with(&m_lower) || k.contains(&m_lower));
            if hit {
                let completed = format!("{head_part}@{code}");
                morph_items.push(AutocompleteItem {
                    id: format!("morph-{completed}"),
                    category: "grammar".into(),
                    title: completed.clone(),
                    subtitle: format!("{} — {}", g.title, g.subtitle),
                    badge: Some(format!("@{code}")),
                    script: None,
                    action_kind: "command".into(),
                    action_value: completed,
                    target_version: Some(target_ver.to_string()),
                });
                if morph_items.len() >= 8 {
                    break;
                }
            }
        }
        return AutocompleteResponse {
            query: trimmed.to_string(),
            sections: if morph_items.is_empty() {
                Vec::new()
            } else {
                vec![AutocompleteSection {
                    id: "grammar".into(),
                    label: "Morphology Completions".into(),
                    items: morph_items,
                }]
            },
        };
    }

    // Strip leading BibleWorks command prefixes (., /, ', *) so `.pas` or `.agapaw kos` autocompletes cleanly!
    let has_bw_prefix = trimmed.starts_with('.') || trimmed.starts_with('/') || trimmed.starts_with('\'');
    let lead_prefix = if trimmed.starts_with('/') {
        "/"
    } else if trimmed.starts_with('\'') {
        "'"
    } else {
        "."
    };

    // For multi-word BW9 searches like `.agapaw kos`, autocomplete the trailing token while keeping `.agapaw ` prefix
    let (cmd_prefix, token_raw): (String, &str) = if has_bw_prefix {
        let stripped = trimmed.trim_start_matches(['.', '/', '\'', '*']);
        if let Some((before, last)) = stripped.rsplit_once(' ') {
            if !last.is_empty() {
                (format!("{lead_prefix}{before} "), last)
            } else {
                (lead_prefix.to_string(), stripped)
            }
        } else {
            (lead_prefix.to_string(), stripped)
        }
    } else {
        (".".to_string(), trimmed)
    };

    let q_clean = token_raw.trim();
    let q_lower = q_clean.to_ascii_lowercase();
    if q_lower.is_empty() {
        return AutocompleteResponse {
            query: trimmed.to_string(),
            sections: Vec::new(),
        };
    }

    let mut sections: Vec<AutocompleteSection> = Vec::new();

    // -------------------------------------------------------------------------
    // 1. PASSAGES, BOOKS & SCOPES (skip when explicitly inside `.word` search prefix)
    // -------------------------------------------------------------------------
    let mut passage_items: Vec<AutocompleteItem> = Vec::new();
    if !has_bw_prefix {
        if let Some(vid) = parse_reference(trimmed) {
            passage_items.push(AutocompleteItem {
                id: format!("jump-{}", vid.raw()),
                category: "passage".into(),
                title: vid.format_display(),
                subtitle: format!("Jump directly to {}", vid.format_short()),
                badge: Some("Jump".into()),
                script: None,
                action_kind: "jump".into(),
                action_value: vid.raw().to_string(),
                target_version: None,
            });
        } else if q_lower.len() >= 2 {
            // Match canonical books (prefix first, then substring)
            let mut book_matches: Vec<(u8, &str, &str, bool, u8)> = Vec::new();
            for b in BOOKS {
                let nl = b.name.to_ascii_lowercase();
                let ul = b.usfm.to_ascii_lowercase();
                if nl.starts_with(&q_lower) || ul.starts_with(&q_lower) || b.aliases.iter().any(|a| a.starts_with(&q_lower)) {
                    book_matches.push((b.id, b.name, b.usfm, b.is_nt, 0));
                } else if q_lower.len() >= 3 && nl.contains(&q_lower) {
                    book_matches.push((b.id, b.name, b.usfm, b.is_nt, 1));
                }
            }
            book_matches.sort_by_key(|x| (x.4, x.0));
            for (bid, name, usfm, is_nt, _) in book_matches.into_iter().take(3) {
                let vid = VerseId::new(bid, 1, 1);
                passage_items.push(AutocompleteItem {
                    id: format!("book-{bid}"),
                    category: "passage".into(),
                    title: format!("{name} 1:1"),
                    subtitle: format!("{} · Open chapter 1", if is_nt { "New Testament" } else { "Old Testament" }),
                    badge: Some(usfm.to_string()),
                    script: None,
                    action_kind: "jump".into(),
                    action_value: vid.raw().to_string(),
                    target_version: None,
                });
            }

            // Match corpus scopes (e.g. "pa" -> Pauline Epistles, Pastoral Epistles)
            for sc in CORPUS_SCOPES {
                if sc.title.to_ascii_lowercase().starts_with(&q_lower)
                    || sc.keywords.iter().any(|k| k.starts_with(&q_lower))
                {
                    passage_items.push(AutocompleteItem {
                        id: format!("scope-{}", sc.cmd),
                        category: "passage".into(),
                        title: sc.title.to_string(),
                        subtitle: sc.subtitle.to_string(),
                        badge: Some(sc.badge.to_string()),
                        script: None,
                        action_kind: "command".into(),
                        action_value: sc.cmd.to_string(),
                        target_version: None,
                    });
                    if passage_items.len() >= 4 {
                        break;
                    }
                }
            }
        }
    }

    if !passage_items.is_empty() {
        sections.push(AutocompleteSection {
            id: "passage".into(),
            label: "Passages & Scope".into(),
            items: passage_items,
        });
    }

    // -------------------------------------------------------------------------
    // 2. ORIGINAL-LANGUAGE LEMMAS (Phonetic Greek/Hebrew + English Gloss via UBS/Abbott)
    //    Surface first when user explicitly typed `.pas` or active version is Greek/Hebrew!
    // -------------------------------------------------------------------------
    let mut lemma_items: Vec<AutocompleteItem> = Vec::new();
    if q_lower.len() >= 2 {
        let mut seen_heads: HashSet<String> = HashSet::new();
        let grc_prefix = normalize_greek(&phonetic_to_greek(q_clean));
        let heb_prefix = normalize_hebrew(&phonetic_to_hebrew(q_clean));

        let mut scored_lex: Vec<(u8, u32, String, String, String, String)> = Vec::new();
        for code in &engine.lexicon_order {
            if let Some(lex) = engine.lexicons.get(code) {
                let is_heb = lex.data.manifest.language == "heb";
                let target_prefix = if is_heb { &heb_prefix } else { &grc_prefix };
                let target_ver = if is_heb { "WLC" } else { "N1904" };
                let pack_opt = engine.packs.get(target_ver);

                for entry in &lex.data.entries {
                    let primary_head = entry
                        .headword
                        .split([',', ';', ' '])
                        .next()
                        .unwrap_or(&entry.headword)
                        .trim();
                    let norm_head = if is_heb {
                        normalize_hebrew(primary_head)
                    } else {
                        normalize_greek(primary_head)
                    };
                    let sum_lower = entry.summary.to_ascii_lowercase();

                    let rank: Option<u8> = if !target_prefix.is_empty() && norm_head == *target_prefix {
                        Some(0)
                    } else if !target_prefix.is_empty()
                        && target_prefix.chars().count() >= 2
                        && norm_head.starts_with(target_prefix.as_str())
                    {
                        Some(1)
                    } else if sum_lower.split(|c: char| !c.is_alphabetic()).any(|w| w == q_lower) {
                        Some(2)
                    } else if q_lower.len() >= 3
                        && sum_lower.split(|c: char| !c.is_alphabetic()).any(|w| w.starts_with(&q_lower))
                    {
                        Some(3)
                    } else {
                        None
                    };

                    if let Some(r) = rank {
                        let freq = pack_opt
                            .and_then(|p| p.str_to_id.get(&norm_head).and_then(|id| p.lemma_verses.get(id)))
                            .map(|bm| bm.len() as u32)
                            .unwrap_or(0);
                        if freq > 0 || r <= 1 {
                            scored_lex.push((
                                r,
                                freq,
                                primary_head.to_string(),
                                entry.summary.clone(),
                                lex.data.manifest.code.clone(),
                                lex.data.manifest.language.clone(),
                            ));
                        }
                    }
                }
            }
        }

        scored_lex.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.cmp(&a.1)));

        for (_, freq, clean_head, summary, lex_code, lang) in scored_lex {
            if clean_head.is_empty() || !seen_heads.insert(clean_head.clone()) {
                continue;
            }
            let target_ver = if lang == "heb" { "WLC" } else { "N1904" };
            let freq_str = if freq > 0 {
                format!("{freq}v · ")
            } else {
                String::new()
            };
            lemma_items.push(AutocompleteItem {
                id: format!("lemma-{lex_code}-{clean_head}"),
                category: "lemma".into(),
                title: clean_head.clone(),
                subtitle: format!("{freq_str}{} ({lex_code})", truncate_snippet(&summary, 52)),
                badge: Some(target_ver.to_string()),
                script: Some(lang),
                action_kind: "command".into(),
                action_value: format!("{cmd_prefix}{clean_head}"),
                target_version: Some(target_ver.to_string()),
            });
            if lemma_items.len() >= 5 {
                break;
            }
        }
    }

    // -------------------------------------------------------------------------
    // 3. WORDING / TEXT MATCHES (Instant inverted-index prefix scan in BSB/active)
    // -------------------------------------------------------------------------
    let mut wording_items: Vec<AutocompleteItem> = Vec::new();
    let is_ascii_alpha = q_lower.len() >= 2 && q_lower.chars().all(|c| c.is_ascii_alphabetic());
    if is_ascii_alpha {
        let eng_ver = if matches!(active_version, "BSB" | "WEB" | "KJV" | "ASV" | "YLT") {
            active_version
        } else {
            "BSB"
        };
        if let Some(pack) = engine.packs.get(eng_ver) {
            let mut hits: Vec<(&str, u64, u32)> = Vec::new();
            for (&nid, bm) in &pack.norm_verses {
                let term = pack.s(nid);
                if term.starts_with(&q_lower) && term.len() >= q_lower.len() {
                    if let Some(first_vid) = bm.iter().next() {
                        hits.push((term, bm.len(), first_vid));
                    }
                }
            }
            hits.sort_by(|a, b| {
                let a_exact = a.0 == q_lower;
                let b_exact = b.0 == q_lower;
                b_exact.cmp(&a_exact).then_with(|| b.1.cmp(&a.1))
            });

            for (term, count, first_raw) in hits.into_iter().take(4) {
                let vid = VerseId(first_raw);
                let preview = pack
                    .verse_text(vid)
                    .map(|t| truncate_snippet(&t, 64))
                    .unwrap_or_default();
                wording_items.push(AutocompleteItem {
                    id: format!("wording-{eng_ver}-{term}"),
                    category: "wording".into(),
                    title: term.to_string(),
                    subtitle: format!("{count} verses · {} — {preview}", vid.format_short()),
                    badge: Some(eng_ver.to_string()),
                    script: None,
                    action_kind: "command".into(),
                    action_value: format!("{cmd_prefix}{term}"),
                    target_version: Some(eng_ver.to_string()),
                });
            }
        }
    }

    // Order Lemmas before Wording when user typed `.pas` or active version is an original language
    let prefer_orig = has_bw_prefix || matches!(active_version, "N1904" | "WLC" | "LXX" | "SRGNT");
    if prefer_orig {
        if !lemma_items.is_empty() {
            sections.push(AutocompleteSection {
                id: "lemma".into(),
                label: "Original Lemmas".into(),
                items: lemma_items,
            });
        }
        if !wording_items.is_empty() {
            sections.push(AutocompleteSection {
                id: "wording".into(),
                label: "Wording Matches".into(),
                items: wording_items,
            });
        }
    } else {
        if !wording_items.is_empty() {
            sections.push(AutocompleteSection {
                id: "wording".into(),
                label: "Wording Matches".into(),
                items: wording_items,
            });
        }
        if !lemma_items.is_empty() {
            sections.push(AutocompleteSection {
                id: "lemma".into(),
                label: "Original Lemmas".into(),
                items: lemma_items,
            });
        }
    }

    // -------------------------------------------------------------------------
    // 4. GRAMMAR, MORPHOLOGY & GSE CONSTRUCTIONS
    // -------------------------------------------------------------------------
    let mut grammar_items: Vec<AutocompleteItem> = Vec::new();
    if q_lower.len() >= 2 {
        for g in GRAMMAR_CATALOG {
            let tl = g.title.to_ascii_lowercase();
            let hit = tl.starts_with(&q_lower)
                || g.keywords.iter().any(|k| k.starts_with(&q_lower))
                || (q_lower.len() >= 3 && (tl.contains(&q_lower) || g.keywords.iter().any(|k| k.contains(&q_lower))));
            if hit {
                grammar_items.push(AutocompleteItem {
                    id: format!("gram-{}-{}", g.version, g.cmd),
                    category: "grammar".into(),
                    title: g.title.to_string(),
                    subtitle: g.subtitle.to_string(),
                    badge: Some(format!("{} {}", g.version, g.badge)),
                    script: None,
                    action_kind: "command".into(),
                    action_value: g.cmd.to_string(),
                    target_version: Some(g.version.to_string()),
                });
                if grammar_items.len() >= 4 {
                    break;
                }
            }
        }

        for preset in gse_presets() {
            let tl = preset.title.to_ascii_lowercase();
            let dl = preset.description.to_ascii_lowercase();
            if tl.contains(&q_lower) || (q_lower.len() >= 3 && dl.contains(&q_lower)) {
                grammar_items.push(AutocompleteItem {
                    id: format!("gse-{}", preset.id),
                    category: "grammar".into(),
                    title: preset.title,
                    subtitle: truncate_snippet(&preset.description, 64),
                    badge: Some("GSE".into()),
                    script: None,
                    action_kind: "gse_preset".into(),
                    action_value: preset.id,
                    target_version: Some(preset.query.version_code),
                });
                if grammar_items.len() >= 5 {
                    break;
                }
            }
        }
    }

    if !grammar_items.is_empty() {
        sections.push(AutocompleteSection {
            id: "grammar".into(),
            label: "Grammar & Syntax".into(),
            items: grammar_items,
        });
    }

    // -------------------------------------------------------------------------
    // 5. PEOPLE, PLACES & RESOURCES (TIPNR + Synopsis + Tools + Packs)
    // -------------------------------------------------------------------------
    let mut resource_items: Vec<AutocompleteItem> = Vec::new();
    if q_lower.len() >= 2 {
        let ents = engine.search_entities(q_clean, 3);
        for ent in ents {
            if let Some(&first_vid) = ent.verses.first() {
                resource_items.push(AutocompleteItem {
                    id: format!("ent-{}", ent.name),
                    category: "resource".into(),
                    title: ent.name,
                    subtitle: format!("{} refs · {}", ent.verses.len(), truncate_snippet(&ent.description, 52)),
                    badge: Some(ent.kind),
                    script: None,
                    action_kind: "jump".into(),
                    action_value: first_vid.to_string(),
                    target_version: None,
                });
            }
        }

        for syn in synopsis_catalog() {
            if syn.title.to_ascii_lowercase().contains(&q_lower) {
                resource_items.push(AutocompleteItem {
                    id: format!("syn-{}", syn.id),
                    category: "resource".into(),
                    title: syn.title,
                    subtitle: format!("{} Harmony", syn.category),
                    badge: Some("Synopsis".into()),
                    script: None,
                    action_kind: "synopsis".into(),
                    action_value: syn.id,
                    target_version: None,
                });
                if resource_items.len() >= 5 {
                    break;
                }
            }
        }

        for tool in TOOL_CATALOG {
            let tl = tool.title.to_ascii_lowercase();
            if tl.starts_with(&q_lower)
                || tool.keywords.iter().any(|k| k.starts_with(&q_lower))
                || (q_lower.len() >= 3 && tl.contains(&q_lower))
            {
                resource_items.push(AutocompleteItem {
                    id: format!("tool-{}", tool.id),
                    category: "resource".into(),
                    title: tool.title.to_string(),
                    subtitle: tool.subtitle.to_string(),
                    badge: Some(tool.badge.to_string()),
                    script: None,
                    action_kind: "tool".into(),
                    action_value: tool.id.to_string(),
                    target_version: None,
                });
                if resource_items.len() >= 6 {
                    break;
                }
            }
        }
    }

    if !resource_items.is_empty() {
        sections.push(AutocompleteSection {
            id: "resource".into(),
            label: "People, Places & Resources".into(),
            items: resource_items,
        });
    }

    AutocompleteResponse {
        query: trimmed.to_string(),
        sections,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn autocomplete_pa_returns_grammar_and_scopes() {
        let eng = Engine::new();
        let res = autocomplete(&eng, "pa", "N1904");
        assert!(res.sections.iter().any(|s| s.id == "grammar"));
        assert!(res.sections.iter().any(|s| s.id == "passage"));
        let gram = res.sections.iter().find(|s| s.id == "grammar").unwrap();
        assert!(gram.items.iter().any(|i| i.title.contains("Participle")));
        assert!(gram.items.iter().any(|i| i.title.contains("Passive")));
    }

    #[test]
    fn autocomplete_dot_pas_strips_prefix() {
        let eng = Engine::new();
        let res = autocomplete(&eng, ".pas", "N1904");
        assert!(res.sections.iter().any(|s| s.id == "grammar"));
        let gram = res.sections.iter().find(|s| s.id == "grammar").unwrap();
        assert!(gram.items.iter().any(|i| i.title.contains("Passive")));
    }

    #[test]
    fn autocomplete_at_morph_completes_codes() {
        let eng = Engine::new();
        let res = autocomplete(&eng, ".pisteuw@vp", "N1904");
        let gram = res.sections.iter().find(|s| s.id == "grammar").unwrap();
        assert!(gram.items.iter().any(|i| i.action_value == ".pisteuw@vpa*"));
        assert!(gram.items.iter().any(|i| i.action_value == ".pisteuw@vpp*"));
    }

    #[test]
    fn autocomplete_reference_returns_jump() {
        let eng = Engine::new();
        let res = autocomplete(&eng, "rom 8:28", "N1904");
        let pass = res.sections.iter().find(|s| s.id == "passage").unwrap();
        assert_eq!(pass.items[0].action_kind, "jump");
        assert_eq!(pass.items[0].title, "Romans 8:28");
    }
}
