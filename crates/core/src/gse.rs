use std::collections::HashMap;
use roaring::RoaringBitmap;
use serde::{Deserialize, Serialize};

use crate::canon::VerseId;
use crate::morph::{
    compile_morph_pattern, MASK_CASE, MASK_GENDER, MASK_NUMBER, MASK_PERSON, MASK_TENSE,
};
use crate::normalize::{normalize_for_search, phonetic_to_greek, phonetic_to_hebrew};
use crate::pack::TextPack;
use crate::query::{SearchHit, SearchResult};

/// Graphical Search Engine (GSE) node specification.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GseNode {
    pub id: u8,
    pub label: String,
    pub lemma: Option<String>,
    pub exact_surface: Option<String>,
    pub strong: Option<String>,
    pub morph_pattern: Option<String>,
    pub domain: Option<String>,
}

/// Directed/undirected constraint between two GSE nodes inside a verse.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GseEdge {
    pub from: u8,
    pub to: u8,
    pub ordered: bool,
    pub min_dist: u16,
    pub max_dist: u16,
    pub agree_case: bool,
    pub agree_gender: bool,
    pub agree_number: bool,
    pub agree_person: bool,
    pub agree_tense: bool,
    pub agree_lemma: bool,
    /// Optional exclusion: require no token matching this morph pattern between `from` and `to` (e.g., no article for Granville Sharp!)
    pub forbid_between_morph: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GseQuery {
    pub name: String,
    pub version_code: String,
    pub nodes: Vec<GseNode>,
    pub edges: Vec<GseEdge>,
    pub limit_books: Option<Vec<u8>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GsePreset {
    pub id: String,
    pub title: String,
    pub description: String,
    pub query: GseQuery,
}

/// Curated scholarly GSE presets ready for one-click execution or visual editing.
pub fn gse_presets() -> Vec<GsePreset> {
    vec![
        GsePreset {
            id: "granville-sharp".into(),
            title: "Granville Sharp Construction".into(),
            description: "Article + Singular Noun + καί + Singular Noun (same case/gender/number, no second article)".into(),
            query: GseQuery {
                name: "Granville Sharp".into(),
                version_code: "N1904".into(),
                nodes: vec![
                    GseNode { id: 0, label: "Article".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("t*s*".into()), domain: None },
                    GseNode { id: 1, label: "Noun 1".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("n*s*".into()), domain: None },
                    GseNode { id: 2, label: "καί".into(), lemma: Some("καί".into()), exact_surface: None, strong: None, morph_pattern: None, domain: None },
                    GseNode { id: 3, label: "Noun 2".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("n*s*".into()), domain: None },
                ],
                edges: vec![
                    GseEdge { from: 0, to: 1, ordered: true, min_dist: 1, max_dist: 2, agree_case: true, agree_gender: true, agree_number: true, agree_person: false, agree_tense: false, agree_lemma: false, forbid_between_morph: None },
                    GseEdge { from: 1, to: 2, ordered: true, min_dist: 1, max_dist: 2, agree_case: false, agree_gender: false, agree_number: false, agree_person: false, agree_tense: false, agree_lemma: false, forbid_between_morph: None },
                    GseEdge { from: 2, to: 3, ordered: true, min_dist: 1, max_dist: 2, agree_case: false, agree_gender: false, agree_number: false, agree_person: false, agree_tense: false, agree_lemma: false, forbid_between_morph: Some("t*".into()) },
                    GseEdge { from: 1, to: 3, ordered: true, min_dist: 2, max_dist: 4, agree_case: true, agree_gender: true, agree_number: true, agree_person: false, agree_tense: false, agree_lemma: false, forbid_between_morph: None },
                ],
                limit_books: None,
            },
        },
        GsePreset {
            id: "genitive-absolute".into(),
            title: "Genitive Absolute".into(),
            description: "Genitive Noun/Pronoun paired with a Genitive Participle within 3 words (same gender/number)".into(),
            query: GseQuery {
                name: "Genitive Absolute".into(),
                version_code: "N1904".into(),
                nodes: vec![
                    GseNode { id: 0, label: "Gen. Participle".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("vp**g".into()), domain: None },
                    GseNode { id: 1, label: "Gen. Noun/Pron".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("r*g".into()), domain: None },
                ],
                edges: vec![
                    GseEdge { from: 0, to: 1, ordered: false, min_dist: 1, max_dist: 3, agree_case: true, agree_gender: true, agree_number: true, agree_person: false, agree_tense: false, agree_lemma: false, forbid_between_morph: None },
                ],
                limit_books: None,
            },
        },
        GsePreset {
            id: "aor-ptcp-impv".into(),
            title: "Aorist Participle + Imperative".into(),
            description: "Classic NT exhortation structure (e.g. 'going, make disciples' in Matt 28:19)".into(),
            query: GseQuery {
                name: "Aorist Participle + Imperative".into(),
                version_code: "N1904".into(),
                nodes: vec![
                    GseNode { id: 0, label: "Aor. Participle".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("vpa*".into()), domain: None },
                    GseNode { id: 1, label: "Imperative".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("vm*".into()), domain: None },
                ],
                edges: vec![
                    GseEdge { from: 0, to: 1, ordered: true, min_dist: 1, max_dist: 6, agree_case: false, agree_gender: false, agree_number: true, agree_person: false, agree_tense: false, agree_lemma: false, forbid_between_morph: None },
                ],
                limit_books: None,
            },
        },
        GsePreset {
            id: "articular-infinitive".into(),
            title: "Articular Infinitive".into(),
            description: "Preposition/Article + Infinitive within 2 words (purpose, result, or temporal clauses)".into(),
            query: GseQuery {
                name: "Articular Infinitive".into(),
                version_code: "N1904".into(),
                nodes: vec![
                    GseNode { id: 0, label: "Article".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("t*n".into()), domain: None },
                    GseNode { id: 1, label: "Infinitive".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("vn*".into()), domain: None },
                ],
                edges: vec![
                    GseEdge { from: 0, to: 1, ordered: true, min_dist: 1, max_dist: 2, agree_case: false, agree_gender: false, agree_number: false, agree_person: false, agree_tense: false, agree_lemma: false, forbid_between_morph: None },
                ],
                limit_books: None,
            },
        },
        GsePreset {
            id: "hina-subj".into(),
            title: "ἵνα + Subjunctive Purpose Clause".into(),
            description: "Conjunction ἵνα followed by a Subjunctive verb within 5 words".into(),
            query: GseQuery {
                name: "ἵνα + Subjunctive".into(),
                version_code: "N1904".into(),
                nodes: vec![
                    GseNode { id: 0, label: "ἵνα".into(), lemma: Some("ἵνα".into()), exact_surface: None, strong: None, morph_pattern: None, domain: None },
                    GseNode { id: 1, label: "Subjunctive".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("vs*".into()), domain: None },
                ],
                edges: vec![
                    GseEdge { from: 0, to: 1, ordered: true, min_dist: 1, max_dist: 5, agree_case: false, agree_gender: false, agree_number: false, agree_person: false, agree_tense: false, agree_lemma: false, forbid_between_morph: None },
                ],
                limit_books: None,
            },
        },
        GsePreset {
            id: "heb-inf-abs".into(),
            title: "Hebrew Infinitive Absolute + Cognate Verb".into(),
            description: "Emphatic paronomastic construction ('surely die', 'surely bless') — same Hebrew root!".into(),
            query: GseQuery {
                name: "Hebrew Inf. Abs. + Finite Verb".into(),
                version_code: "WLC".into(),
                nodes: vec![
                    GseNode { id: 0, label: "Inf. Absolute".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("v*a".into()), domain: None },
                    GseNode { id: 1, label: "Same-Root Verb".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("v*".into()), domain: None },
                ],
                edges: vec![
                    GseEdge { from: 0, to: 1, ordered: false, min_dist: 1, max_dist: 3, agree_case: false, agree_gender: false, agree_number: false, agree_person: false, agree_tense: false, agree_lemma: true, forbid_between_morph: None },
                ],
                limit_books: None,
            },
        },
        GsePreset {
            id: "heb-yhwh-qal".into(),
            title: "YHWH + Qal Perfect (Qatal)".into(),
            description: "Divine name יהוה paired with a Qal Qatal 3ms verb within 3 words".into(),
            query: GseQuery {
                name: "YHWH + Qal Qatal".into(),
                version_code: "WLC".into(),
                nodes: vec![
                    GseNode { id: 0, label: "YHWH".into(), lemma: None, exact_surface: None, strong: Some("H3068".into()), morph_pattern: None, domain: None },
                    GseNode { id: 1, label: "Qal Qatal 3ms".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("vqp3ms".into()), domain: None },
                ],
                edges: vec![
                    GseEdge { from: 0, to: 1, ordered: false, min_dist: 1, max_dist: 3, agree_case: false, agree_gender: false, agree_number: false, agree_person: false, agree_tense: false, agree_lemma: false, forbid_between_morph: None },
                ],
                limit_books: None,
            },
        },
        GsePreset {
            id: "lxx-kyrios-aor".into(),
            title: "LXX: κύριος + Aorist Active Verb".into(),
            description: "Septuagint occurrences of κύριος within 3 words of an Aorist Active Indicative verb".into(),
            query: GseQuery {
                name: "LXX κύριος + Aorist".into(),
                version_code: "LXX".into(),
                nodes: vec![
                    GseNode { id: 0, label: "κύριος".into(), lemma: Some("κύριος".into()), exact_surface: None, strong: None, morph_pattern: None, domain: None },
                    GseNode { id: 1, label: "Aor. Act. Ind.".into(), lemma: None, exact_surface: None, strong: None, morph_pattern: Some("viaa*".into()), domain: None },
                ],
                edges: vec![
                    GseEdge { from: 0, to: 1, ordered: false, min_dist: 1, max_dist: 3, agree_case: false, agree_gender: false, agree_number: false, agree_person: false, agree_tense: false, agree_lemma: false, forbid_between_morph: None },
                ],
                limit_books: None,
            },
        },
    ]
}

struct CompiledNode {
    norm_lemma_id: Option<u32>,
    norm_surf_id: Option<u32>,
    strong_id: Option<u32>,
    morph_filter: Option<(u64, u64)>,
    domain_sub: Option<String>,
}

impl CompiledNode {
    #[inline]
    fn matches_token(&self, pack: &TextPack, tid: usize) -> bool {
        if let Some(lid) = self.norm_lemma_id {
            if pack.data.norm_lemma_ids[tid] != lid {
                return false;
            }
        }
        if let Some(sid) = self.norm_surf_id {
            if pack.data.norm_ids[tid] != sid {
                return false;
            }
        }
        if let Some(st) = self.strong_id {
            if pack.data.strong_ids[tid] != st {
                return false;
            }
        }
        if let Some((mask, exp)) = self.morph_filter {
            if (pack.data.morph_bits[tid] & mask) != exp {
                return false;
            }
        }
        if let Some(ref dom) = self.domain_sub {
            let d = pack.s(pack.data.domain_ids[tid]);
            if !d.contains(dom.as_str()) {
                return false;
            }
        }
        true
    }
}

pub fn execute_gse(pack: &TextPack, query: &GseQuery, max_results: usize) -> Result<SearchResult, String> {
    if query.nodes.is_empty() {
        return Err("GSE query must contain at least one node".into());
    }
    let lang = pack.data.manifest.language.as_str();
    let is_greek = matches!(lang, "grc" | "el" | "greek");
    let is_hebrew = matches!(lang, "heb" | "hbo" | "arc" | "hebrew");

    // 1. Compile each node and collect RoaringBitmap verse pre-filters wherever indexed
    let mut compiled: Vec<CompiledNode> = Vec::with_capacity(query.nodes.len());
    let mut candidate_verses = if let Some(ref books) = query.limit_books {
        let mut bm = RoaringBitmap::new();
        for &b in books {
            if let Some(bbm) = pack.book_verses.get(&b) {
                bm |= bbm;
            }
        }
        bm
    } else {
        pack.all_verses.clone()
    };

    for node in &query.nodes {
        let norm_lemma_id = if let Some(ref l) = node.lemma {
            let trimmed = l.trim();
            if trimmed.is_empty() {
                None
            } else {
                let raw = if trimmed.chars().all(|c| c.is_ascii()) {
                    if is_greek { phonetic_to_greek(trimmed) }
                    else if is_hebrew { phonetic_to_hebrew(trimmed) }
                    else { trimmed.to_string() }
                } else {
                    trimmed.to_string()
                };
                let norm = normalize_for_search(lang, &raw);
                let Some(&id) = pack.str_to_id.get(&norm) else {
                    return Ok(empty_result(pack, &query.name));
                };
                if let Some(bm) = pack.lemma_verses.get(&id) {
                    candidate_verses &= bm;
                } else {
                    return Ok(empty_result(pack, &query.name));
                }
                Some(id)
            }
        } else {
            None
        };

        let norm_surf_id = if let Some(ref s) = node.exact_surface {
            let trimmed = s.trim();
            if trimmed.is_empty() {
                None
            } else {
                let raw = if trimmed.chars().all(|c| c.is_ascii()) {
                    if is_greek { phonetic_to_greek(trimmed) }
                    else if is_hebrew { phonetic_to_hebrew(trimmed) }
                    else { trimmed.to_string() }
                } else {
                    trimmed.to_string()
                };
                let norm = normalize_for_search(lang, &raw);
                let Some(&id) = pack.str_to_id.get(&norm) else {
                    return Ok(empty_result(pack, &query.name));
                };
                if let Some(bm) = pack.norm_verses.get(&id) {
                    candidate_verses &= bm;
                } else {
                    return Ok(empty_result(pack, &query.name));
                }
                Some(id)
            }
        } else {
            None
        };

        let strong_id = if let Some(ref st) = node.strong {
            let trimmed = st.trim().to_ascii_uppercase();
            if trimmed.is_empty() {
                None
            } else {
                let Some(&id) = pack.str_to_id.get(&trimmed) else {
                    return Ok(empty_result(pack, &query.name));
                };
                if let Some(bm) = pack.strong_verses.get(&id) {
                    candidate_verses &= bm;
                } else {
                    return Ok(empty_result(pack, &query.name));
                }
                Some(id)
            }
        } else {
            None
        };

        let morph_filter = node
            .morph_pattern
            .as_deref()
            .filter(|s| !s.trim().is_empty() && s.trim() != "*")
            .map(|mp| compile_morph_pattern(mp, is_hebrew, false));

        let domain_sub = node
            .domain
            .as_ref()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        compiled.push(CompiledNode {
            norm_lemma_id,
            norm_surf_id,
            strong_id,
            morph_filter,
            domain_sub,
        });
    }

    // Pre-compile edge forbid masks & agreement masks
    struct CompiledEdge {
        from: usize,
        to: usize,
        ordered: bool,
        min_dist: u32,
        max_dist: u32,
        agree_mask: u64,
        agree_lemma: bool,
        forbid_between: Option<(u64, u64)>,
    }

    let id_to_idx: HashMap<u8, usize> = query
        .nodes
        .iter()
        .enumerate()
        .map(|(i, n)| (n.id, i))
        .collect();

    let mut edges: Vec<CompiledEdge> = Vec::with_capacity(query.edges.len());
    for e in &query.edges {
        let (Some(&fi), Some(&ti)) = (id_to_idx.get(&e.from), id_to_idx.get(&e.to)) else {
            continue;
        };
        let mut am = 0u64;
        if e.agree_case { am |= MASK_CASE; }
        if e.agree_gender { am |= MASK_GENDER; }
        if e.agree_number { am |= MASK_NUMBER; }
        if e.agree_person { am |= MASK_PERSON; }
        if e.agree_tense { am |= MASK_TENSE; }
        let forbid_between = e
            .forbid_between_morph
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|mp| compile_morph_pattern(mp, is_hebrew, false));

        edges.push(CompiledEdge {
            from: fi,
            to: ti,
            ordered: e.ordered,
            min_dist: e.min_dist as u32,
            max_dist: e.max_dist as u32,
            agree_mask: am,
            agree_lemma: e.agree_lemma,
            forbid_between,
        });
    }

    // 2. Evaluate each candidate verse with fast backtracking over per-node matching tokens
    let n_nodes = compiled.len();
    let mut node_candidates: Vec<Vec<u32>> = vec![Vec::new(); n_nodes];
    let mut assignment: Vec<u32> = vec![0; n_nodes];
    let mut book_map: HashMap<u8, u32> = HashMap::new();
    let mut total_verses: u32 = 0;
    let mut total_hits: u32 = 0;
    let mut hits: Vec<SearchHit> = Vec::new();

    for vraw in candidate_verses.iter() {
        let vid = VerseId(vraw);
        let Some(&vidx) = pack.verse_lookup.get(&vid) else { continue; };
        let span = pack.data.verses[vidx as usize];
        let t_start = span.token_start as usize;
        let t_end = t_start + span.token_len as usize;

        let mut possible = true;
        for ni in 0..n_nodes {
            node_candidates[ni].clear();
            for tid in t_start..t_end {
                if compiled[ni].matches_token(pack, tid) {
                    node_candidates[ni].push(tid as u32);
                }
            }
            if node_candidates[ni].is_empty() {
                possible = false;
                break;
            }
        }
        if !possible {
            continue;
        }

        // Recursive backtracking within verse
        let mut matched_toks: Vec<u32> = Vec::new();
        fn dfs(
            depth: usize,
            n_nodes: usize,
            pack: &TextPack,
            node_candidates: &[Vec<u32>],
            edges: &[CompiledEdge],
            assignment: &mut [u32],
            matched_toks: &mut Vec<u32>,
        ) -> bool {
            if depth == n_nodes {
                matched_toks.extend_from_slice(assignment);
                return true;
            }
            for &cand in &node_candidates[depth] {
                // Distinct tokens for distinct nodes
                if assignment[..depth].contains(&cand) {
                    continue;
                }
                assignment[depth] = cand;
                let mut ok = true;
                for e in edges {
                    if (e.from == depth && e.to < depth) || (e.to == depth && e.from < depth) {
                        let a = assignment[e.from];
                        let b = assignment[e.to];
                        if e.ordered && b <= a {
                            ok = false;
                            break;
                        }
                        let dist = a.abs_diff(b);
                        if dist < e.min_dist || dist > e.max_dist {
                            ok = false;
                            break;
                        }
                        if e.agree_lemma
                            && pack.data.norm_lemma_ids[a as usize] != pack.data.norm_lemma_ids[b as usize]
                        {
                            ok = false;
                            break;
                        }
                        if e.agree_mask != 0
                            && !pack
                                .morph_bits(a)
                                .agrees_on_mask(pack.morph_bits(b), e.agree_mask)
                        {
                            ok = false;
                            break;
                        }
                        if let Some((fmask, fexp)) = e.forbid_between {
                            let lo = a.min(b) + 1;
                            let hi = a.max(b);
                            for mid in lo..hi {
                                if (pack.data.morph_bits[mid as usize] & fmask) == fexp {
                                    ok = false;
                                    break;
                                }
                            }
                            if !ok {
                                break;
                            }
                        }
                    }
                }
                if ok && dfs(depth + 1, n_nodes, pack, node_candidates, edges, assignment, matched_toks) {
                    return true;
                }
            }
            false
        }

        if dfs(0, n_nodes, pack, &node_candidates, &edges, &mut assignment, &mut matched_toks) {
            total_verses += 1;
            total_hits += matched_toks.len() as u32;
            *book_map.entry(vid.book()).or_default() += 1;
            if hits.len() < max_results {
                matched_toks.sort_unstable();
                matched_toks.dedup();
                hits.push(SearchHit {
                    verse_id: vraw,
                    reference: vid.format_short(),
                    matched_token_ids: matched_toks,
                    snippet: pack.verse_text(vid).unwrap_or_default(),
                });
            }
        }
    }

    let mut book_counts: Vec<(u8, u32)> = book_map.into_iter().collect();
    book_counts.sort_by_key(|&(b, _)| b);

    Ok(SearchResult {
        query: format!("GSE: {}", query.name),
        version_code: pack.data.manifest.code.clone(),
        total_verses,
        total_hits,
        hits,
        book_counts,
    })
}

fn empty_result(pack: &TextPack, name: &str) -> SearchResult {
    SearchResult {
        query: format!("GSE: {name}"),
        version_code: pack.data.manifest.code.clone(),
        total_verses: 0,
        total_hits: 0,
        hits: Vec::new(),
        book_counts: Vec::new(),
    }
}
