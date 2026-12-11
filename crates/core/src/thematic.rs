use std::collections::{HashMap, HashSet};
use roaring::RoaringBitmap;
use serde::{Deserialize, Serialize};

use crate::canon::VerseId;
use crate::morph::{
    POS_ADJ, POS_ADV, POS_CONJ, POS_DET, POS_INTERJ, POS_NOUN, POS_NUM, POS_PART, POS_PREP,
    POS_PRON, POS_SUFFIX, POS_VERB,
};
use crate::normalize::{extract_gloss_keywords, normalize_for_search};
use crate::pack::{CorpusPack, CorpusTokenView, SyntaxNode, SyntaxPack, TextPack, VerseSyntax};

// ─────────────────────────────────────────────────────────────────────────────
// 1. Out-of-the-Box Lightweight Corpus Distributional Similarity Model
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DistributionalNeighbor {
    pub lemma: String,
    pub norm_lemma: String,
    pub gloss: String,
    pub pos: String,
    pub freq: u32,
    /// Shifted-PPMI cosine similarity on typed co-text + syntactic-slot vectors (0.0..1.0).
    pub cosine: f32,
    /// ClarkeDE asymmetric inclusion: how much of target's contexts are covered by this neighbor.
    pub inclusion_target_in_other: f32,
    /// ClarkeDE asymmetric inclusion: how much of this neighbor's contexts are covered by target.
    pub inclusion_other_in_target: f32,
    /// Top shared syntactic/co-text slots explaining why these two lexemes substitute for one another.
    pub shared_contexts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DistributionalNeighbors {
    pub version_code: String,
    pub language: String,
    pub lemma: String,
    pub norm_lemma: String,
    pub gloss: String,
    pub pos: String,
    pub freq: u32,
    pub corpus_tokens: u32,
    /// Shannon entropy (bits) of the target lexeme's contextual distribution.
    pub context_entropy: f32,
    /// Wishart (2018) Corpus Abstraction Index: 1.0 (most abstract/general) -> 10.0 (most concrete/specific).
    pub abstraction_index: f32,
    pub unique_contexts: u32,
    /// Top paradigmatic substitutes by Shifted-PPMI cosine similarity.
    pub neighbors: Vec<DistributionalNeighbor>,
    /// Broader superordinate / hypernym candidates (target context ⊂ candidate context, higher freq).
    pub hypernyms: Vec<DistributionalNeighbor>,
    /// Narrower subordinate / hyponym candidates (candidate context ⊂ target context, lower freq).
    pub hyponyms: Vec<DistributionalNeighbor>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum ContextFeat {
    Left1(u32),
    Right1(u32),
    Left2(u32),
    Right2(u32),
    VerseCo(u32),
    Role(u32),
    Gram(u16),
}

fn broad_pos_class(pos: u64) -> u8 {
    match pos {
        POS_VERB => 1,
        POS_NOUN | POS_ADJ | POS_NUM => 2,
        POS_ADV => 3,
        _ => 0,
    }
}

fn is_closed_class(pos: u64) -> bool {
    matches!(
        pos,
        POS_DET | POS_CONJ | POS_PREP | POS_PRON | POS_PART | POS_INTERJ | POS_SUFFIX
    )
}

fn pos_label(pos: u64) -> &'static str {
    match pos {
        POS_NOUN => "Noun",
        POS_VERB => "Verb",
        POS_ADJ => "Adjective",
        POS_ADV => "Adverb",
        POS_CONJ => "Conjunction",
        POS_PREP => "Preposition",
        POS_DET => "Article",
        POS_PRON => "Pronoun",
        POS_PART => "Particle",
        POS_INTERJ => "Interjection",
        POS_NUM => "Numeral",
        POS_SUFFIX => "Suffix",
        _ => "Word",
    }
}

fn lemma_canonical_meta(pack: &TextPack, nlid: u32) -> (String, String, u64) {
    let Some(tids) = pack.lemma_tokens.get(&nlid) else {
        return (pack.s(nlid).to_string(), String::new(), 0);
    };
    let mut lemma = String::new();
    let mut gloss_counts: HashMap<u32, u32> = HashMap::new();
    let mut pos_counts: HashMap<u64, u32> = HashMap::new();
    let step = (tids.len() / 64).max(1);
    for &tid in tids.iter().step_by(step) {
        let t = tid as usize;
        if lemma.is_empty() {
            let l = pack.s(pack.data.lemma_ids[t]);
            if !l.is_empty() {
                lemma = l.to_string();
            }
        }
        let gid = pack.data.gloss_ids[t];
        if gid != 0 {
            *gloss_counts.entry(gid).or_insert(0) += 1;
        }
        let pos = pack.morph_bits(tid).pos();
        if pos != 0 {
            *pos_counts.entry(pos).or_insert(0) += 1;
        }
    }
    if lemma.is_empty() {
        lemma = pack.s(nlid).to_string();
    }
    let best_gloss = gloss_counts
        .into_iter()
        .max_by_key(|&(_, c)| c)
        .map(|(gid, _)| clean_gloss(pack.s(gid)))
        .unwrap_or_default();
    let best_pos = pos_counts
        .into_iter()
        .max_by_key(|&(_, c)| c)
        .map(|(p, _)| p)
        .unwrap_or(0);
    (lemma, best_gloss, best_pos)
}

fn collect_lemma_context(
    pack: &TextPack,
    tids: &[u32],
    max_samples: usize,
) -> (HashMap<ContextFeat, f64>, f64) {
    let mut counts: HashMap<ContextFeat, f64> = HashMap::new();
    let mut total_weight = 0.0f64;
    if tids.is_empty() {
        return (counts, total_weight);
    }
    let step = (tids.len() / max_samples.max(1)).max(1);
    for &tid in tids.iter().step_by(step) {
        let t = tid as usize;
        let vidx = pack.data.token_verse_idx[t] as usize;
        let span = pack.data.verses[vidx];
        let v_start = span.token_start;
        let v_end = span.token_start + span.token_len as u32;

        // Syntactic role + grammatical frame signature
        let role_id = pack.data.syntax_role_ids[t];
        if role_id != 0 {
            *counts.entry(ContextFeat::Role(role_id)).or_insert(0.0) += 1.2;
            total_weight += 1.2;
        }
        let mb = pack.morph_bits(tid);
        let gram_key = ((mb.pos() as u16) << 8)
            | (((mb.0 >> 14) & 0x1F) as u16) << 4
            | (((mb.0 >> 23) & 0x0F) as u16);
        if gram_key != 0 {
            *counts.entry(ContextFeat::Gram(gram_key)).or_insert(0.0) += 0.45;
            total_weight += 0.45;
        }

        // Immediate positional slots L1, R1, L2, R2 within the verse
        if tid > v_start {
            let l1 = (tid - 1) as usize;
            let nlid = pack.data.norm_lemma_ids[l1];
            if nlid != 0 {
                let p = pack.morph_bits(tid - 1).pos();
                let w = if p == POS_DET { 0.4 } else { 1.4 };
                *counts.entry(ContextFeat::Left1(nlid)).or_insert(0.0) += w;
                total_weight += w;
            }
        }
        if tid + 1 < v_end {
            let r1 = (tid + 1) as usize;
            let nlid = pack.data.norm_lemma_ids[r1];
            if nlid != 0 {
                let p = pack.morph_bits(tid + 1).pos();
                let w = if p == POS_DET { 0.4 } else { 1.4 };
                *counts.entry(ContextFeat::Right1(nlid)).or_insert(0.0) += w;
                total_weight += w;
            }
        }
        if tid >= v_start + 2 {
            let l2 = (tid - 2) as usize;
            let nlid = pack.data.norm_lemma_ids[l2];
            if nlid != 0 && !is_closed_class(pack.morph_bits(tid - 2).pos()) {
                *counts.entry(ContextFeat::Left2(nlid)).or_insert(0.0) += 0.8;
                total_weight += 0.8;
            }
        }
        if tid + 2 < v_end {
            let r2 = (tid + 2) as usize;
            let nlid = pack.data.norm_lemma_ids[r2];
            if nlid != 0 && !is_closed_class(pack.morph_bits(tid + 2).pos()) {
                *counts.entry(ContextFeat::Right2(nlid)).or_insert(0.0) += 0.8;
                total_weight += 0.8;
            }
        }

        // Light verse-level content co-occurrence (crucial for rare biblical lemmas)
        let my_nlid = pack.data.norm_lemma_ids[t];
        for other_tid in v_start..v_end {
            if other_tid == tid {
                continue;
            }
            let ot = other_tid as usize;
            let onlid = pack.data.norm_lemma_ids[ot];
            if onlid == 0 || onlid == my_nlid {
                continue;
            }
            if !is_closed_class(pack.morph_bits(other_tid).pos()) {
                *counts.entry(ContextFeat::VerseCo(onlid)).or_insert(0.0) += 0.35;
                total_weight += 0.35;
            }
        }
    }
    (counts, total_weight)
}

fn to_ppmi_vec(
    raw: &HashMap<ContextFeat, f64>,
    lemma_freq: f64,
    total_tokens: f64,
    pack: &TextPack,
) -> (HashMap<ContextFeat, f64>, f64, f64) {
    let mut vec: HashMap<ContextFeat, f64> = HashMap::with_capacity(raw.len());
    let mut norm_sq = 0.0f64;
    let mut sum_w = 0.0f64;
    let p_target = (lemma_freq + 1.0) / (total_tokens + 10.0);

    for (&feat, &w) in raw {
        let feat_df = match feat {
            ContextFeat::Left1(nl)
            | ContextFeat::Right1(nl)
            | ContextFeat::Left2(nl)
            | ContextFeat::Right2(nl)
            | ContextFeat::VerseCo(nl) => pack
                .lemma_tokens
                .get(&nl)
                .map(|v| v.len() as f64)
                .unwrap_or(10.0),
            ContextFeat::Role(_) | ContextFeat::Gram(_) => total_tokens * 0.08,
        };
        let p_feat = (feat_df + 1.0) / (total_tokens + 10.0);
        let p_joint = w / (total_tokens + 10.0);
        // Shifted PPMI (log2 + smooth shift) so low-frequency Biblical slots remain positive and discriminative
        let pmi = (p_joint / (p_target * p_feat).max(1e-12)).log2() + 1.5;
        let ppmi = pmi.max(0.05) * (1.0 + w.ln_1p());
        vec.insert(feat, ppmi);
        norm_sq += ppmi * ppmi;
        sum_w += ppmi;
    }
    (vec, norm_sq.sqrt(), sum_w)
}

fn format_shared_context(pack: &TextPack, feat: ContextFeat) -> Option<String> {
    let (prefix, nlid) = match feat {
        ContextFeat::Left1(n) => ("← ", n),
        ContextFeat::Right1(n) => ("→ ", n),
        ContextFeat::Left2(n) => ("↞ ", n),
        ContextFeat::Right2(n) => ("↠ ", n),
        ContextFeat::VerseCo(n) => ("≈ ", n),
        ContextFeat::Role(r) => {
            let s = pack.s(r);
            return if s.is_empty() {
                None
            } else {
                Some(format!("role:{s}"))
            };
        }
        ContextFeat::Gram(_) => return None,
    };
    let (lemma, gloss, _) = lemma_canonical_meta(pack, nlid);
    if gloss.is_empty() {
        Some(format!("{prefix}{lemma}"))
    } else {
        Some(format!("{prefix}{lemma} ({gloss})"))
    }
}

/// Computes out-of-the-box lightweight distributional similarity (Shifted-PPMI cosine +
/// asymmetric ClarkeDE hypernym/hyponym inclusion + Wishart Abstraction Index) directly
/// from any loaded TextPack (Hebrew WLC, Greek N1904/LXX/SRGNT, or English).
pub fn compute_distributional_neighbors(
    pack: &TextPack,
    token_id: u32,
    limit: usize,
) -> Option<DistributionalNeighbors> {
    let t = token_id as usize;
    if t >= pack.data.surface_ids.len() {
        return None;
    }
    let target_nlid = pack.data.norm_lemma_ids[t];
    if target_nlid == 0 {
        return None;
    }
    let target_tids = pack.lemma_tokens.get(&target_nlid)?;
    let target_freq = target_tids.len() as u32;
    let total_tokens = pack.data.surface_ids.len() as f64;

    let (target_lemma, target_gloss, target_pos) = lemma_canonical_meta(pack, target_nlid);
    let target_broad = broad_pos_class(target_pos);
    let norm_lemma = pack.s(target_nlid).to_string();

    // 1. Build target context vector (bounded sample for O(1) latency on ultra-high-freq words)
    let (target_raw, target_total_w) = collect_lemma_context(pack, target_tids, 900);
    if target_raw.is_empty() {
        return None;
    }

    // Shannon entropy H_ctx of target's contextual distribution
    let mut entropy = 0.0f64;
    if target_total_w > 0.0 {
        for &w in target_raw.values() {
            let p = w / target_total_w;
            if p > 0.0 {
                entropy -= p * p.log2();
            }
        }
    }

    let (target_vec, target_norm, target_sum) =
        to_ppmi_vec(&target_raw, target_freq as f64, total_tokens, pack);

    // 2. Discover candidate paradigmatic substitutes via top discriminative context slots (fast inverted lookup!)
    let mut ranked_feats: Vec<(ContextFeat, f64)> = target_vec
        .iter()
        .filter(|(f, _)| {
            matches!(
                f,
                ContextFeat::Left1(_)
                    | ContextFeat::Right1(_)
                    | ContextFeat::Left2(_)
                    | ContextFeat::Right2(_)
                    | ContextFeat::VerseCo(_)
            )
        })
        .map(|(&f, &w)| (f, w))
        .collect();
    ranked_feats.sort_by(|a, b| b.1.total_cmp(&a.1));

    let mut candidate_hits: HashMap<u32, f64> = HashMap::new();
    for (feat, feat_weight) in ranked_feats.into_iter().take(36) {
        let (ctx_nlid, offset, is_verse_co): (u32, i32, bool) = match feat {
            ContextFeat::Left1(n) => (n, 1, false),   // ctx is to the left of target -> target is at ctx + 1
            ContextFeat::Right1(n) => (n, -1, false), // ctx is to the right of target -> target is at ctx - 1
            ContextFeat::Left2(n) => (n, 2, false),
            ContextFeat::Right2(n) => (n, -2, false),
            ContextFeat::VerseCo(n) => (n, 0, true),
            _ => continue,
        };
        let Some(ctx_tids) = pack.lemma_tokens.get(&ctx_nlid) else {
            continue;
        };
        // Skip ultra-frequent stop-words during candidate expansion if they occur >15,000 times
        let step = (ctx_tids.len() / 1200).max(1);
        for &ctid in ctx_tids.iter().step_by(step) {
            let ct = ctid as usize;
            let vidx = pack.data.token_verse_idx[ct] as usize;
            let span = pack.data.verses[vidx];
            let v_start = span.token_start;
            let v_end = span.token_start + span.token_len as u32;

            if is_verse_co {
                for otid in v_start..v_end {
                    let onlid = pack.data.norm_lemma_ids[otid as usize];
                    if onlid == 0 || onlid == target_nlid || onlid == ctx_nlid {
                        continue;
                    }
                    let opos = pack.morph_bits(otid).pos();
                    if is_closed_class(opos) {
                        continue;
                    }
                    if target_broad != 0 && broad_pos_class(opos) != target_broad {
                        continue;
                    }
                    *candidate_hits.entry(onlid).or_insert(0.0) += feat_weight * 0.25;
                }
            } else {
                let cand_pos_i64 = ctid as i64 + offset as i64;
                if cand_pos_i64 < v_start as i64 || cand_pos_i64 >= v_end as i64 {
                    continue;
                }
                let cand_tid = cand_pos_i64 as u32;
                let cnlid = pack.data.norm_lemma_ids[cand_tid as usize];
                if cnlid == 0 || cnlid == target_nlid {
                    continue;
                }
                let cpos = pack.morph_bits(cand_tid).pos();
                if is_closed_class(cpos) && !is_closed_class(target_pos) {
                    continue;
                }
                if target_broad != 0 && broad_pos_class(cpos) != target_broad {
                    continue;
                }
                *candidate_hits.entry(cnlid).or_insert(0.0) += feat_weight;
            }
        }
    }

    let mut top_candidates: Vec<(u32, f64)> = candidate_hits.into_iter().collect();
    top_candidates.sort_by(|a, b| b.1.total_cmp(&a.1));
    top_candidates.truncate(120);

    // 3. Score each candidate with Shifted-PPMI Cosine + ClarkeDE Asymmetric Inclusion
    let mut scored: Vec<DistributionalNeighbor> = Vec::with_capacity(top_candidates.len());
    for (cnlid, _) in top_candidates {
        let Some(ctids) = pack.lemma_tokens.get(&cnlid) else {
            continue;
        };
        if ctids.len() < 2 && target_freq >= 5 {
            continue;
        }
        let (cand_raw, _) = collect_lemma_context(pack, ctids, 550);
        let (cand_vec, cand_norm, cand_sum) =
            to_ppmi_vec(&cand_raw, ctids.len() as f64, total_tokens, pack);
        if cand_norm <= 1e-9 || target_norm <= 1e-9 {
            continue;
        }

        let mut dot = 0.0f64;
        let mut min_overlap = 0.0f64;
        let mut shared_scored: Vec<(ContextFeat, f64)> = Vec::new();
        for (&feat, &tw) in &target_vec {
            if let Some(&cw) = cand_vec.get(&feat) {
                dot += tw * cw;
                min_overlap += tw.min(cw);
                if !matches!(feat, ContextFeat::Gram(_)) {
                    shared_scored.push((feat, tw * cw));
                }
            }
        }
        let cosine = (dot / (target_norm * cand_norm)).clamp(0.0, 1.0);
        if cosine < 0.03 {
            continue;
        }
        let inc_t_in_c = if target_sum > 1e-9 {
            (min_overlap / target_sum).clamp(0.0, 1.0)
        } else {
            0.0
        };
        let inc_c_in_t = if cand_sum > 1e-9 {
            (min_overlap / cand_sum).clamp(0.0, 1.0)
        } else {
            0.0
        };

        shared_scored.sort_by(|a, b| b.1.total_cmp(&a.1));
        let mut shared_contexts: Vec<String> = Vec::new();
        let mut seen_ctx = HashSet::new();
        for (f, _) in shared_scored {
            if let Some(lbl) = format_shared_context(pack, f) {
                if seen_ctx.insert(lbl.clone()) {
                    shared_contexts.push(lbl);
                    if shared_contexts.len() >= 3 {
                        break;
                    }
                }
            }
        }

        let (clemma, cgloss, cpos) = lemma_canonical_meta(pack, cnlid);
        scored.push(DistributionalNeighbor {
            lemma: clemma,
            norm_lemma: pack.s(cnlid).to_string(),
            gloss: cgloss,
            pos: pos_label(cpos).to_string(),
            freq: ctids.len() as u32,
            cosine: cosine as f32,
            inclusion_target_in_other: inc_t_in_c as f32,
            inclusion_other_in_target: inc_c_in_t as f32,
            shared_contexts,
        });
    }

    scored.sort_by(|a, b| b.cosine.total_cmp(&a.cosine));

    // Wishart (2018) Corpus Abstraction Index: lower = more abstract/general, higher = more concrete/specific.
    // Combines contextual entropy, frequency generality, and mean top-10 neighbor similarity.
    let top_n_sim = scored.iter().take(10).map(|n| n.cosine as f64).sum::<f64>()
        / (scored.len().min(10).max(1) as f64);
    let freq_gen = (target_freq as f64 + 1.0).log2(); // 1..14
    let ent_gen = entropy.min(11.0); // 0..11
    let generality = (0.45 * (freq_gen / 11.0).clamp(0.0, 1.0)
        + 0.40 * (ent_gen / 9.5).clamp(0.0, 1.0)
        + 0.15 * (1.0 - top_n_sim).clamp(0.0, 1.0))
    .clamp(0.0, 1.0);
    let abstraction_index = (1.0 + (1.0 - generality) * 9.0) as f32;

    // Asymmetric hypernyms (broader superordinates) & hyponyms (narrower subordinates)
    let mut hypernyms: Vec<DistributionalNeighbor> = scored
        .iter()
        .filter(|n| {
            n.freq > target_freq
                && n.inclusion_target_in_other > n.inclusion_other_in_target + 0.02
                && n.cosine >= 0.06
        })
        .cloned()
        .collect();
    hypernyms.sort_by(|a, b| {
        let sa = a.inclusion_target_in_other * (a.cosine + 0.2);
        let sb = b.inclusion_target_in_other * (b.cosine + 0.2);
        sb.total_cmp(&sa)
    });
    hypernyms.truncate(6);

    let mut hyponyms: Vec<DistributionalNeighbor> = scored
        .iter()
        .filter(|n| {
            n.freq < target_freq
                && n.inclusion_other_in_target > n.inclusion_target_in_other + 0.02
                && n.cosine >= 0.06
        })
        .cloned()
        .collect();
    hyponyms.sort_by(|a, b| {
        let sa = a.inclusion_other_in_target * (a.cosine + 0.2);
        let sb = b.inclusion_other_in_target * (b.cosine + 0.2);
        sb.total_cmp(&sa)
    });
    hyponyms.truncate(8);

    scored.truncate(limit.clamp(4, 30));

    Some(DistributionalNeighbors {
        version_code: pack.data.manifest.code.clone(),
        language: pack.data.manifest.language.clone(),
        lemma: target_lemma,
        norm_lemma,
        gloss: target_gloss,
        pos: pos_label(target_pos).to_string(),
        freq: target_freq,
        corpus_tokens: pack.data.surface_ids.len() as u32,
        context_entropy: entropy as f32,
        abstraction_index,
        unique_contexts: target_raw.len() as u32,
        neighbors: scored,
        hypernyms,
        hyponyms,
    })
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Bible-Wide Thematic Formation Graph Extractor (Lemke / SFL Grammar)
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VerseRefProvenance {
    pub verse_id: u32,
    pub reference: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThematicNode {
    pub id: String,
    pub lemma: String,
    pub norm_lemma: String,
    pub gloss: String,
    /// SFL shape grammar: "participant" (rectangle), "process" (ellipse), "quality" (diamond).
    pub kind: String,
    pub count: u32,
    pub degree: u32,
    pub sample_token_id: Option<u32>,
    pub verses: Vec<VerseRefProvenance>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThematicEdge {
    pub id: String,
    pub source: String,
    pub target: String,
    /// Readable SFL/Lemke semantic relation (e.g., "Actor", "Goal", "Recipient", "Attribute", "in").
    pub relation: String,
    pub role_code: String,
    pub negated: bool,
    pub weight: u32,
    pub verses: Vec<VerseRefProvenance>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThematicPatternSummary {
    pub label: String,
    pub gloss_summary: String,
    pub weight: u32,
    pub negated: bool,
    pub sample_verse_id: u32,
    pub sample_reference: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThematicFormationGraph {
    pub version_code: String,
    pub language: String,
    pub total_verses: u32,
    pub total_clauses: u32,
    pub used_syntax_trees: bool,
    pub nodes: Vec<ThematicNode>,
    pub edges: Vec<ThematicEdge>,
    pub top_formations: Vec<ThematicPatternSummary>,
}

#[derive(Debug, Clone)]
struct ExtractedLexeme {
    lemma: String,
    norm_lemma: String,
    gloss: String,
    kind: &'static str, // "participant" | "process" | "quality"
}

struct NodeAcc {
    lemma: String,
    norm_lemma: String,
    kind: &'static str,
    gloss_counts: HashMap<String, u32>,
    count: u32,
    verses: Vec<VerseRefProvenance>,
    verse_seen: HashSet<u32>,
}

struct EdgeAcc {
    source: String,
    target: String,
    relation: String,
    role_code: String,
    negated: bool,
    weight: u32,
    verses: Vec<VerseRefProvenance>,
    verse_seen: HashSet<u32>,
}

struct GraphBuilder {
    nodes: HashMap<String, NodeAcc>,
    edges: HashMap<String, EdgeAcc>,
    total_clauses: u32,
}

impl GraphBuilder {
    fn new() -> Self {
        Self {
            nodes: HashMap::new(),
            edges: HashMap::new(),
            total_clauses: 0,
        }
    }

    fn add_node(&mut self, lex: &ExtractedLexeme, vid: u32, reference: &str) -> String {
        let id = format!("{}:{}", lex.kind, lex.norm_lemma);
        let entry = self.nodes.entry(id.clone()).or_insert_with(|| NodeAcc {
            lemma: lex.lemma.clone(),
            norm_lemma: lex.norm_lemma.clone(),
            kind: lex.kind,
            gloss_counts: HashMap::new(),
            count: 0,
            verses: Vec::new(),
            verse_seen: HashSet::new(),
        });
        entry.count += 1;
        if !lex.gloss.is_empty() {
            *entry.gloss_counts.entry(lex.gloss.clone()).or_insert(0) += 1;
        }
        if entry.verse_seen.insert(vid) && entry.verses.len() < 24 {
            entry.verses.push(VerseRefProvenance {
                verse_id: vid,
                reference: reference.to_string(),
            });
        }
        id
    }

    fn add_edge(
        &mut self,
        source: &ExtractedLexeme,
        target: &ExtractedLexeme,
        relation: &str,
        role_code: &str,
        negated: bool,
        vid: u32,
        reference: &str,
    ) {
        if source.norm_lemma.is_empty()
            || target.norm_lemma.is_empty()
            || (source.norm_lemma == target.norm_lemma && source.kind == target.kind)
        {
            return;
        }
        let src_id = self.add_node(source, vid, reference);
        let tgt_id = self.add_node(target, vid, reference);
        let edge_id = format!(
            "{src_id}->{tgt_id}:{relation}:{}",
            if negated { "neg" } else { "pos" }
        );
        let e = self.edges.entry(edge_id).or_insert_with(|| EdgeAcc {
            source: src_id,
            target: tgt_id,
            relation: relation.to_string(),
            role_code: role_code.to_string(),
            negated,
            weight: 0,
            verses: Vec::new(),
            verse_seen: HashSet::new(),
        });
        e.weight += 1;
        if e.verse_seen.insert(vid) && e.verses.len() < 16 {
            e.verses.push(VerseRefProvenance {
                verse_id: vid,
                reference: reference.to_string(),
            });
        }
    }
}

fn clean_gloss(raw: &str) -> String {
    let trimmed = raw
        .trim()
        .trim_matches(|c: char| matches!(c, '[' | ']' | '(' | ')' | ',' | ';' | '.'));
    // Strip leading "to " on overly verbose glosses only if very long; keep crisp English gloss
    let first = trimmed.split(';').next().unwrap_or(trimmed).trim();
    if first.len() > 28 {
        first.chars().take(27).collect::<String>() + "…"
    } else {
        first.to_string()
    }
}

fn is_negative_lemma(norm: &str, gloss: &str) -> bool {
    matches!(
        norm,
        "ου" | "ουκ"
            | "ουχ"
            | "μη"
            | "ουδεισ"
            | "μηδεισ"
            | "ουδε"
            | "μηδε"
            | "ουτε"
            | "μητε"
            | "ουκετι"
            | "μηκετι"
            | "ουπω"
            | "ουδεποτε"
            | "לא"
            | "אל"
            | "אין"
            | "בלתי"
            | "בל"
    ) || matches!(gloss.to_ascii_lowercase().as_str(), "not" | "no" | "never" | "neither")
}

fn is_copula_lemma(norm: &str) -> bool {
    matches!(norm, "ειμι" | "γινομαι" | "υπαρχω" | "היה")
}

fn is_skip_greek_stop(norm: &str, morph: &str) -> bool {
    if matches!(
        norm,
        "ο" | "και"
            | "δε"
            | "γαρ"
            | "ουν"
            | "αλλα"
            | "οτι"
            | "ινα"
            | "τε"
            | "μεν"
            | "ει"
            | "ωσ"
            | "η"
            | "οσ"
            | "οστις"
            | "ου"
            | "μη"
    ) {
        return true;
    }
    let m = morph.to_ascii_uppercase();
    m.starts_with("T-") || m.starts_with("CONJ") || m.starts_with("PREP") || m.starts_with("PRT")
}

fn is_skip_hebrew_stop(norm: &str, rule: &str) -> bool {
    if matches!(
        norm,
        "ו" | "ה" | "את" | "אשר" | "כי" | "לא" | "אל" | "ב" | "ל" | "כ" | "מ" | "מן" | "על" | "עם"
    ) {
        return true;
    }
    rule.starts_with("art")
        || rule.starts_with("conj")
        || rule.starts_with("prep")
        || rule.starts_with("particle")
        || rule.starts_with("interj")
}

fn is_pronoun_node(node: &SyntaxNode, lang: &str) -> bool {
    if lang == "heb" {
        node.rule.starts_with("pron") || node.morph.contains("Pp") || node.morph.contains("Pd")
    } else {
        let m = node.morph.to_ascii_uppercase();
        m.starts_with("P-")
            || m.starts_with("D-")
            || m.starts_with("R-")
            || m.starts_with("F-")
            || m.starts_with("C-")
            || m.starts_with("K-")
    }
}

fn node_kind_from_syntax(node: &SyntaxNode, lang: &str) -> Option<&'static str> {
    if lang == "heb" {
        if node.role == "v" || node.rule.starts_with("verb") {
            Some("process")
        } else if node.rule.starts_with("adj") || node.role == "adv" || node.rule.starts_with("adv") {
            Some("quality")
        } else if node.rule.starts_with("noun")
            || node.rule.starts_with("subs")
            || node.rule.starts_with("pron")
            || node.rule.starts_with("num")
        {
            Some("participant")
        } else {
            None
        }
    } else {
        let m = node.morph.to_ascii_uppercase();
        if m.starts_with("V-") || node.role == "v" || node.role == "vc" {
            Some("process")
        } else if m.starts_with("A-") || m.starts_with("ADV") || node.role == "adv" {
            Some("quality")
        } else if m.starts_with("N-")
            || m.starts_with("P-")
            || m.starts_with("D-")
            || m.starts_with("R-")
        {
            Some("participant")
        } else {
            None
        }
    }
}

fn index_xml_lexemes(
    node: &SyntaxNode,
    lang: &str,
    xml_map: &mut HashMap<String, ExtractedLexeme>,
) {
    if node.node_type == "w" {
        if !node.xml_id.is_empty() && !node.lemma.is_empty() && !is_pronoun_node(node, lang) {
            let norm = normalize_for_search(lang, &node.lemma);
            let skip = if lang == "heb" {
                is_skip_hebrew_stop(&norm, &node.rule)
            } else {
                is_skip_greek_stop(&norm, &node.morph)
            };
            if !skip && !norm.is_empty() {
                if let Some(kind) = node_kind_from_syntax(node, lang) {
                    xml_map.insert(
                        node.xml_id.clone(),
                        ExtractedLexeme {
                            lemma: node.lemma.clone(),
                            norm_lemma: norm,
                            gloss: clean_gloss(&node.gloss),
                            kind,
                        },
                    );
                }
            }
        }
        return;
    }
    for c in &node.children {
        index_xml_lexemes(c, lang, xml_map);
    }
}

fn resolve_xml_ref(
    ref_str: &str,
    xml_map: &HashMap<String, ExtractedLexeme>,
) -> Option<ExtractedLexeme> {
    for part in ref_str.split(|c: char| c.is_whitespace() || c == ',' || c == ';') {
        let clean = part.trim();
        if clean.is_empty() {
            continue;
        }
        if let Some(lex) = xml_map.get(clean) {
            return Some(lex.clone());
        }
        // MACULA Hebrew xml_id sometimes has an 'o' prefix or omits it in frame refs
        let alt = format!("o{clean}");
        if let Some(lex) = xml_map.get(&alt) {
            return Some(lex.clone());
        }
    }
    None
}

fn lexeme_from_word(
    w: &SyntaxNode,
    lang: &str,
    xml_map: &HashMap<String, ExtractedLexeme>,
    fallback_kind: Option<&'static str>,
) -> Option<ExtractedLexeme> {
    // If pronoun with resolved antecedent in scope, promote to the referent entity!
    if is_pronoun_node(w, lang) && !w.referent.is_empty() {
        if let Some(mut resolved) = resolve_xml_ref(&w.referent, xml_map) {
            resolved.kind = "participant";
            return Some(resolved);
        }
    }
    let norm = normalize_for_search(lang, &w.lemma);
    if norm.is_empty() {
        return None;
    }
    let skip = if lang == "heb" {
        is_skip_hebrew_stop(&norm, &w.rule)
    } else {
        is_skip_greek_stop(&norm, &w.morph)
    };
    if skip {
        return None;
    }
    let kind = node_kind_from_syntax(w, lang).or(fallback_kind)?;
    let gloss = clean_gloss(&w.gloss);
    // Skip generic unresolved pronouns unless no antecedent exists AND it's a meaningful deictic (I/you/we)
    if is_pronoun_node(w, lang) {
        let gl = gloss.to_ascii_lowercase();
        if !matches!(gl.as_str(), "i" | "me" | "we" | "us" | "you" | "myself") {
            return None;
        }
    }
    Some(ExtractedLexeme {
        lemma: w.lemma.clone(),
        norm_lemma: norm,
        gloss,
        kind,
    })
}

/// Collects direct words belonging to a constituent without descending into nested clauses (`cl`).
fn collect_constituent_words<'a>(node: &'a SyntaxNode, out: &mut Vec<&'a SyntaxNode>) {
    if node.node_type == "w" {
        out.push(node);
        return;
    }
    for c in &node.children {
        if c.node_type == "cl" {
            continue;
        }
        collect_constituent_words(c, out);
    }
}

/// Picks the semantic head lexeme of a Greek constituent (`np`, `pp`, `vp`, `ap`, `advp`, or `w`),
/// plus any preposition gloss (for `pp`) and genitive/adjective modifier lexemes!
fn analyze_greek_constituent(
    node: &SyntaxNode,
    xml_map: &HashMap<String, ExtractedLexeme>,
    preferred_kind: &'static str,
) -> (Option<ExtractedLexeme>, Option<String>, Vec<(ExtractedLexeme, &'static str)>) {
    let mut words = Vec::new();
    collect_constituent_words(node, &mut words);
    if words.is_empty() {
        return (None, None, Vec::new());
    }

    let mut prep_gloss: Option<String> = None;
    let mut head: Option<ExtractedLexeme> = None;
    let mut modifiers: Vec<(ExtractedLexeme, &'static str)> = Vec::new();

    // First pass: capture leading preposition if any
    for &w in &words {
        if w.morph.to_ascii_uppercase().starts_with("PREP") && prep_gloss.is_none() {
            let g = clean_gloss(&w.gloss);
            if !g.is_empty() {
                prep_gloss = Some(g);
            }
        }
    }

    // Second pass: prefer explicit noun/verb head over adjectives/pronouns
    for &w in &words {
        if let Some(lex) = lexeme_from_word(w, "grc", xml_map, Some(preferred_kind)) {
            if head.is_none() {
                if preferred_kind == "process" && lex.kind == "process" {
                    head = Some(lex);
                    continue;
                } else if preferred_kind == "participant"
                    && lex.kind == "participant"
                    && !is_pronoun_node(w, "grc")
                {
                    head = Some(lex);
                    continue;
                } else if preferred_kind == "quality" {
                    head = Some(lex);
                    continue;
                }
            }
            // Collect genitive noun or adjective modifiers inside NPs
            if head.is_some() {
                let m = w.morph.to_ascii_uppercase();
                if m.starts_with("A-") {
                    modifiers.push((
                        ExtractedLexeme {
                            kind: "quality",
                            ..lex
                        },
                        "Quality",
                    ));
                } else if m.starts_with("N-") && m.contains("-G") {
                    modifiers.push((
                        ExtractedLexeme {
                            kind: "participant",
                            ..lex
                        },
                        "of",
                    ));
                }
            }
        }
    }

    // Fallback head if only an adjective or deictic pronoun was present
    if head.is_none() {
        for &w in &words {
            if let Some(mut lex) = lexeme_from_word(w, "grc", xml_map, Some(preferred_kind)) {
                if preferred_kind == "participant" && lex.kind == "quality" {
                    // Substantival adjective (e.g. "the righteous", "the good") acts as participant
                    lex.kind = "participant";
                }
                head = Some(lex);
                break;
            }
        }
    }

    (head, prep_gloss, modifiers)
}

fn is_salient_operator(lang: &str, norm: &str) -> Option<&'static str> {
    if lang == "heb" {
        match norm {
            "לא" | "אל" | "אין" | "בל" | "בלתי" => Some("Polarity ¬"),
            "אם" | "לו" => Some("Condition"),
            "כי" | "למען" | "פן" => Some("Logic"),
            "אבל" | "אך" | "רק" => Some("Contrast"),
            "ב" | "ל" | "כ" | "מן" | "מ" | "על" | "עם" => Some("Prep"),
            _ => None,
        }
    } else {
        match norm {
            "ου" | "ουκ" | "ουχ" | "μη" | "ουδε" | "μηδε" | "ουτε" | "μητε" | "ουδεισ" | "μηδεισ" => {
                Some("Polarity ¬")
            }
            "ει" | "εαν" => Some("Condition"),
            "γαρ" | "οτι" | "ινα" | "ουν" => Some("Logic"),
            "αλλα" | "δε" => Some("Contrast"),
            "εν" | "εισ" | "εκ" | "δια" | "υπερ" | "προσ" | "υπο" | "κατα" => Some("Prep"),
            _ => None,
        }
    }
}

fn pos_group_label(pos: u64) -> &'static str {
    match pos {
        POS_NOUN => "noun",
        POS_VERB => "verb",
        POS_ADJ => "adj",
        POS_ADV => "adv",
        _ => "function",
    }
}

fn extract_greek_syntax_clauses(
    node: &SyntaxNode,
    xml_map: &HashMap<String, ExtractedLexeme>,
    vid: u32,
    reference: &str,
    gb: &mut GraphBuilder,
    include_function_words: bool,
) {
    // Recurse into child clauses first / as well
    let is_clause = node.node_type == "cl"
        || node.children.iter().any(|c| matches!(c.role.as_str(), "v" | "vc" | "s" | "o" | "p"));

    if is_clause {
        gb.total_clauses += 1;
        let mut clause_negated = false;
        let mut process: Option<(ExtractedLexeme, &SyntaxNode)> = None;
        let mut subjects: Vec<ExtractedLexeme> = Vec::new();
        let mut objects: Vec<ExtractedLexeme> = Vec::new();
        let mut recipients: Vec<ExtractedLexeme> = Vec::new();
        let mut predicates: Vec<ExtractedLexeme> = Vec::new();
        let mut circumstances: Vec<(ExtractedLexeme, String)> = Vec::new();
        let mut operators: Vec<(ExtractedLexeme, &'static str, bool)> = Vec::new();

        for child in &node.children {
            if child.node_type == "cl" {
                continue;
            }
            // Check negation & salient low-abstraction operators in direct words
            let mut cw = Vec::new();
            collect_constituent_words(child, &mut cw);
            for w in &cw {
                let norm = normalize_for_search("grc", &w.lemma);
                let is_neg = is_negative_lemma(&norm, &w.gloss);
                if is_neg {
                    clause_negated = true;
                }
                if include_function_words {
                    if let Some(cat) = is_salient_operator("grc", &norm) {
                        operators.push((
                            ExtractedLexeme {
                                lemma: if w.lemma.is_empty() { norm.clone() } else { w.lemma.clone() },
                                norm_lemma: norm,
                                gloss: clean_gloss(&w.gloss),
                                kind: "function",
                            },
                            cat,
                            is_neg,
                        ));
                    }
                }
            }

            match child.role.as_str() {
                "v" | "vc" => {
                    let (h, _, _) = analyze_greek_constituent(child, xml_map, "process");
                    if let Some(mut lex) = h {
                        lex.kind = "process";
                        let verb_word = cw.iter().copied().find(|w| {
                            w.morph.to_ascii_uppercase().starts_with("V-") || w.role == "v" || w.role == "vc"
                        }).unwrap_or(child);
                        process = Some((lex, verb_word));
                    }
                }
                "s" => {
                    let (h, _, mods) = analyze_greek_constituent(child, xml_map, "participant");
                    if let Some(lex) = h {
                        for (m, rel) in mods {
                            gb.add_edge(&lex, &m, rel, "mod", false, vid, reference);
                        }
                        subjects.push(lex);
                    }
                }
                "o" | "o2" => {
                    let (h, _, mods) = analyze_greek_constituent(child, xml_map, "participant");
                    if let Some(lex) = h {
                        for (m, rel) in mods {
                            gb.add_edge(&lex, &m, rel, "mod", false, vid, reference);
                        }
                        objects.push(lex);
                    }
                }
                "io" => {
                    let (h, _, mods) = analyze_greek_constituent(child, xml_map, "participant");
                    if let Some(lex) = h {
                        for (m, rel) in mods {
                            gb.add_edge(&lex, &m, rel, "mod", false, vid, reference);
                        }
                        recipients.push(lex);
                    }
                }
                "p" => {
                    let (h, prep, mods) = analyze_greek_constituent(child, xml_map, "quality");
                    if let Some(lex) = h {
                        for (m, rel) in mods {
                            gb.add_edge(&lex, &m, rel, "mod", false, vid, reference);
                        }
                        if let Some(pg) = prep {
                            circumstances.push((lex, pg));
                        } else {
                            predicates.push(lex);
                        }
                    }
                }
                "adv" => {
                    let (h, prep, mods) = analyze_greek_constituent(child, xml_map, "quality");
                    if let Some(lex) = h {
                        for (m, rel) in mods {
                            gb.add_edge(&lex, &m, rel, "mod", false, vid, reference);
                        }
                        let lbl = prep.unwrap_or_else(|| "Circumstance".to_string());
                        circumstances.push((lex, lbl));
                    }
                }
                _ => {}
            }
        }

        // Resolve implicit subject from verb's `subjref` if no explicit subject was found
        if subjects.is_empty() {
            if let Some((_, vnode)) = &process {
                if !vnode.subjref.is_empty() {
                    if let Some(mut imp_s) = resolve_xml_ref(&vnode.subjref, xml_map) {
                        imp_s.kind = "participant";
                        subjects.push(imp_s);
                    }
                }
            }
        }

        if let Some((proc_lex, _)) = process {
            let is_cop = is_copula_lemma(&proc_lex.norm_lemma);
            if is_cop && !subjects.is_empty() && !predicates.is_empty() {
                // Direct SFL Relational attribution: Subject —[is / Attribute]→ Predicate (cleaner & richer!)
                for s in &subjects {
                    for p in &predicates {
                        gb.add_edge(s, p, "is / Attribute", "p", clause_negated, vid, reference);
                    }
                }
                for (c, lbl) in &circumstances {
                    for s in &subjects {
                        gb.add_edge(s, c, lbl, "adv", clause_negated, vid, reference);
                    }
                }
            } else {
                // Verbal process clause: Participant —[Actor]→ Process —[Goal/Recipient/Circumstance]→ Participant/Quality
                for s in &subjects {
                    gb.add_edge(s, &proc_lex, "Actor", "s", clause_negated, vid, reference);
                }
                for o in &objects {
                    gb.add_edge(&proc_lex, o, "Goal", "o", clause_negated, vid, reference);
                }
                for io in &recipients {
                    gb.add_edge(&proc_lex, io, "Recipient", "io", clause_negated, vid, reference);
                }
                for p in &predicates {
                    gb.add_edge(&proc_lex, p, "Attribute", "p", clause_negated, vid, reference);
                }
                for (c, lbl) in &circumstances {
                    gb.add_edge(&proc_lex, c, lbl, "adv", clause_negated, vid, reference);
                }
            }
            if include_function_words {
                for (op_lex, cat, is_neg) in &operators {
                    gb.add_edge(op_lex, &proc_lex, cat, "op", *is_neg || clause_negated, vid, reference);
                }
            }
        } else if !subjects.is_empty() && !predicates.is_empty() {
            // Verbless Greek nominal clause (e.g., μακάριοι οἱ πτωχοί)
            for s in &subjects {
                for p in &predicates {
                    gb.add_edge(s, p, "is / Attribute", "p", clause_negated, vid, reference);
                }
            }
            if include_function_words {
                if let Some(s) = subjects.first() {
                    for (op_lex, cat, is_neg) in &operators {
                        gb.add_edge(op_lex, s, cat, "op", *is_neg || clause_negated, vid, reference);
                    }
                }
            }
        }
    }

    for child in &node.children {
        if child.node_type != "w" {
            extract_greek_syntax_clauses(child, xml_map, vid, reference, gb, include_function_words);
        }
    }
}

fn parse_hebrew_frame_args(
    frame: &str,
    xml_map: &HashMap<String, ExtractedLexeme>,
) -> Vec<(&'static str, &'static str, ExtractedLexeme)> {
    // MACULA Hebrew frames look like: "A0:010010010031; A1:010010010052 010010010072;"
    let mut out = Vec::new();
    for segment in frame.split(';') {
        let seg = segment.trim();
        let Some((arg_code, ids_str)) = seg.split_once(':') else {
            continue;
        };
        let (rel, role_code) = match arg_code.trim() {
            "A0" => ("Actor", "s"),
            "A1" => ("Goal", "o"),
            "A2" => ("Recipient", "io"),
            "AA" => ("Causer", "s"),
            _ => continue,
        };
        for raw_id in ids_str.split_whitespace() {
            if let Some(mut lex) = resolve_xml_ref(raw_id, xml_map) {
                lex.kind = "participant";
                out.push((rel, role_code, lex));
            }
        }
    }
    out
}

fn extract_hebrew_syntax_clauses(
    node: &SyntaxNode,
    xml_map: &HashMap<String, ExtractedLexeme>,
    vid: u32,
    reference: &str,
    gb: &mut GraphBuilder,
    include_function_words: bool,
) {
    // Recurse into compound VerseClauses wrapper
    if node.rule == "VerseClauses" {
        for c in &node.children {
            extract_hebrew_syntax_clauses(c, xml_map, vid, reference, gb, include_function_words);
        }
        return;
    }

    let words: Vec<&SyntaxNode> = node.children.iter().filter(|c| c.node_type == "w").collect();
    if words.is_empty() {
        return;
    }
    gb.total_clauses += 1;

    let mut clause_negated = false;
    let mut verbs: Vec<(ExtractedLexeme, &SyntaxNode)> = Vec::new();
    let mut nominals: Vec<(ExtractedLexeme, Option<String>, bool)> = Vec::new(); // (lex, prep_gloss, is_et_obj)
    let mut qualities: Vec<ExtractedLexeme> = Vec::new();
    let mut operators: Vec<(ExtractedLexeme, &'static str, bool)> = Vec::new();

    let mut pending_prep: Option<String> = None;
    let mut pending_et = false;

    for &w in &words {
        let norm = normalize_for_search("heb", &w.lemma);
        let is_neg = is_negative_lemma(&norm, &w.gloss);
        if include_function_words {
            if let Some(cat) = is_salient_operator("heb", &norm) {
                operators.push((
                    ExtractedLexeme {
                        lemma: if w.lemma.is_empty() { norm.clone() } else { w.lemma.clone() },
                        norm_lemma: norm.clone(),
                        gloss: clean_gloss(&w.gloss),
                        kind: "function",
                    },
                    cat,
                    is_neg,
                ));
            }
        }
        if is_neg {
            clause_negated = true;
            continue;
        }
        if norm == "את" && (w.strong == "H0853" || w.rule.starts_with("particle") || w.gloss.is_empty()) {
            pending_et = true;
            continue;
        }
        if w.role == "p" || w.rule.starts_with("prep") {
            let g = clean_gloss(&w.gloss);
            if !g.is_empty() {
                pending_prep = Some(g);
            }
            continue;
        }
        if let Some(lex) = lexeme_from_word(w, "heb", xml_map, None) {
            match lex.kind {
                "process" => {
                    verbs.push((lex, w));
                    pending_prep = None;
                    pending_et = false;
                }
                "quality" => {
                    qualities.push(lex);
                    pending_prep = None;
                    pending_et = false;
                }
                _ => {
                    nominals.push((lex, pending_prep.take(), pending_et));
                    pending_et = false;
                }
            }
        }
    }

    if let Some((verb_lex, vnode)) = verbs.first() {
        let mut bound_norms: HashSet<String> = HashSet::new();
        let mut has_actor = false;

        // 1. Primary: MACULA Hebrew valence frame (`A0`, `A1`, `A2`)
        if !vnode.frame.is_empty() {
            for (rel, role_code, arg_lex) in parse_hebrew_frame_args(&vnode.frame, xml_map) {
                bound_norms.insert(arg_lex.norm_lemma.clone());
                if role_code == "s" {
                    has_actor = true;
                    gb.add_edge(&arg_lex, verb_lex, rel, role_code, clause_negated, vid, reference);
                } else {
                    gb.add_edge(verb_lex, &arg_lex, rel, role_code, clause_negated, vid, reference);
                }
            }
        }
        // Implicit subject via `subjref`
        if !has_actor && !vnode.subjref.is_empty() {
            if let Some(mut imp) = resolve_xml_ref(&vnode.subjref, xml_map) {
                imp.kind = "participant";
                bound_norms.insert(imp.norm_lemma.clone());
                has_actor = true;
                gb.add_edge(&imp, verb_lex, "Actor", "s", clause_negated, vid, reference);
            }
        }

        // 2. Secondary: attach remaining nominals via prepositions, `אֵת`, or VSO heuristic
        for (nom, prep, is_et) in &nominals {
            if bound_norms.contains(&nom.norm_lemma) {
                continue;
            }
            if let Some(pg) = prep {
                gb.add_edge(verb_lex, nom, pg, "adv", clause_negated, vid, reference);
            } else if *is_et {
                gb.add_edge(verb_lex, nom, "Goal", "o", clause_negated, vid, reference);
            } else if !has_actor {
                has_actor = true;
                gb.add_edge(nom, verb_lex, "Actor", "s", clause_negated, vid, reference);
            } else {
                gb.add_edge(verb_lex, nom, "Goal", "o", clause_negated, vid, reference);
            }
        }

        for q in &qualities {
            gb.add_edge(verb_lex, q, "Quality", "adv", clause_negated, vid, reference);
        }
        if include_function_words {
            for (op_lex, cat, is_neg) in &operators {
                gb.add_edge(op_lex, verb_lex, cat, "op", *is_neg || clause_negated, vid, reference);
            }
        }
    } else if !nominals.is_empty() {
        // Verbless Hebrew nominal clause (e.g., Ps 23:1 יְהוָה רֹעִי / Gen 1:2)
        let subject = &nominals[0].0;
        for (other, prep, _) in nominals.iter().skip(1) {
            let rel = prep.as_deref().unwrap_or("is / Attribute");
            gb.add_edge(subject, other, rel, "p", clause_negated, vid, reference);
        }
        for q in &qualities {
            gb.add_edge(subject, q, "is / Quality", "p", clause_negated, vid, reference);
        }
        if include_function_words {
            for (op_lex, cat, is_neg) in &operators {
                gb.add_edge(op_lex, subject, cat, "op", *is_neg || clause_negated, vid, reference);
            }
        }
    }
}

fn extract_from_pack_tokens_fallback(
    pack: &TextPack,
    vid: u32,
    reference: &str,
    gb: &mut GraphBuilder,
    include_function_words: bool,
) {
    let Some(&vidx) = pack.verse_lookup.get(&VerseId(vid)) else {
        return;
    };
    let span = pack.data.verses[vidx as usize];
    let lang = pack.data.manifest.language.as_str();

    let mut verbs: Vec<ExtractedLexeme> = Vec::new();
    let mut participants: Vec<ExtractedLexeme> = Vec::new();
    let mut qualities: Vec<ExtractedLexeme> = Vec::new();
    let mut operators: Vec<(ExtractedLexeme, &'static str, bool)> = Vec::new();
    let mut negated = false;

    for tid in span.token_start..(span.token_start + span.token_len as u32) {
        let t = tid as usize;
        let nlid = pack.data.norm_lemma_ids[t];
        if nlid == 0 {
            continue;
        }
        let norm = pack.s(nlid);
        let lemma = pack.s(pack.data.lemma_ids[t]);
        let gloss = clean_gloss(pack.s(pack.data.gloss_ids[t]));
        let is_neg = is_negative_lemma(norm, &gloss);
        if include_function_words {
            if let Some(cat) = is_salient_operator(lang, norm) {
                operators.push((
                    ExtractedLexeme {
                        lemma: if lemma.is_empty() { norm.to_string() } else { lemma.to_string() },
                        norm_lemma: norm.to_string(),
                        gloss: gloss.clone(),
                        kind: "function",
                    },
                    cat,
                    is_neg,
                ));
            }
        }
        if is_neg {
            negated = true;
            continue;
        }
        let pos = pack.morph_bits(tid).pos();
        if is_closed_class(pos) {
            continue;
        }
        let lex = ExtractedLexeme {
            lemma: if lemma.is_empty() { norm.to_string() } else { lemma.to_string() },
            norm_lemma: norm.to_string(),
            gloss,
            kind: match pos {
                POS_VERB => "process",
                POS_ADJ | POS_ADV => "quality",
                _ => "participant",
            },
        };
        if lang == "grc" && is_skip_greek_stop(norm, "") {
            continue;
        }
        match lex.kind {
            "process" => verbs.push(lex),
            "quality" => qualities.push(lex),
            _ => participants.push(lex),
        }
    }

    gb.total_clauses += 1;
    if let Some(v) = verbs.first() {
        for (idx, p) in participants.iter().enumerate() {
            if idx == 0 {
                gb.add_edge(p, v, "Actor", "s", negated, vid, reference);
            } else {
                gb.add_edge(v, p, "Goal", "o", negated, vid, reference);
            }
        }
        for q in &qualities {
            gb.add_edge(v, q, "Quality", "adv", negated, vid, reference);
        }
        if include_function_words {
            for (op_lex, cat, is_neg) in &operators {
                gb.add_edge(op_lex, v, cat, "op", *is_neg || negated, vid, reference);
            }
        }
    } else if participants.len() >= 2 {
        for other in participants.iter().skip(1) {
            gb.add_edge(&participants[0], other, "is / Attribute", "p", negated, vid, reference);
        }
        if include_function_words {
            for (op_lex, cat, is_neg) in &operators {
                gb.add_edge(op_lex, &participants[0], cat, "op", *is_neg || negated, vid, reference);
            }
        }
    }
}

/// Extracts a Bible-wide Lemke/SFL Thematic Formation Graph over any set of verse IDs
/// (single verse, pericope, chapter, whole book, or search results) with bilingual
/// original-language lemmas + English glosses and full verse provenance.
pub fn extract_thematic_graph(
    pack: &TextPack,
    syntax: Option<&SyntaxPack>,
    verse_ids: &[u32],
    max_nodes: usize,
    include_function_words: bool,
) -> ThematicFormationGraph {
    let lang = pack.data.manifest.language.as_str();
    let max_nodes = max_nodes.clamp(8, 80);

    // 1. Collect syntax trees in scope and pre-index xml_ids so cross-clause pronoun/subjref resolution works
    let mut verse_trees: Vec<(u32, String, Option<&VerseSyntax>)> = Vec::with_capacity(verse_ids.len());
    let mut xml_map: HashMap<String, ExtractedLexeme> = HashMap::new();
    let mut used_syntax_trees = false;

    for &vid in verse_ids {
        let reference = VerseId(vid).format_short();
        let vs = syntax.and_then(|sp| sp.for_verse(vid));
        if let Some(tree) = vs {
            // Only use syntax tree if language matches (or if pack is English, we can still enrich with OT/NT syntax!)
            used_syntax_trees = true;
            index_xml_lexemes(&tree.root, &tree.language, &mut xml_map);
            verse_trees.push((vid, reference, Some(tree)));
        } else {
            verse_trees.push((vid, reference, None));
        }
    }

    let mut gb = GraphBuilder::new();
    for (vid, reference, vs) in &verse_trees {
        if let Some(tree) = vs {
            if tree.language == "heb" {
                extract_hebrew_syntax_clauses(
                    &tree.root,
                    &xml_map,
                    *vid,
                    reference,
                    &mut gb,
                    include_function_words,
                );
            } else {
                extract_greek_syntax_clauses(
                    &tree.root,
                    &xml_map,
                    *vid,
                    reference,
                    &mut gb,
                    include_function_words,
                );
            }
        } else {
            extract_from_pack_tokens_fallback(
                pack,
                *vid,
                reference,
                &mut gb,
                include_function_words,
            );
        }
    }

    // 2. Compute node degree and rank nodes so book-scale graphs stay crisp and readable
    let mut degree_map: HashMap<String, u32> = HashMap::new();
    for e in gb.edges.values() {
        *degree_map.entry(e.source.clone()).or_insert(0) += e.weight;
        *degree_map.entry(e.target.clone()).or_insert(0) += e.weight;
    }

    let mut node_list: Vec<(String, NodeAcc, u32)> = gb
        .nodes
        .into_iter()
        .map(|(id, acc)| {
            let deg = degree_map.get(&id).copied().unwrap_or(0);
            (id, acc, deg)
        })
        .filter(|(_, _, deg)| *deg > 0)
        .collect();

    node_list.sort_by(|a, b| {
        let sa = (a.1.count as f64) + (a.2 as f64) * 1.6;
        let sb = (b.1.count as f64) + (b.2 as f64) * 1.6;
        sb.total_cmp(&sa)
    });
    node_list.truncate(max_nodes);

    let kept_ids: HashSet<String> = node_list.iter().map(|(id, _, _)| id.clone()).collect();

    let mut edges: Vec<ThematicEdge> = gb
        .edges
        .into_iter()
        .filter(|(_, e)| kept_ids.contains(&e.source) && kept_ids.contains(&e.target))
        .map(|(id, e)| ThematicEdge {
            id,
            source: e.source,
            target: e.target,
            relation: e.relation,
            role_code: e.role_code,
            negated: e.negated,
            weight: e.weight,
            verses: e.verses,
        })
        .collect();
    edges.sort_by(|a, b| b.weight.cmp(&a.weight));

    // Recompute degrees after pruning and lookup a sample token_id in `pack` for quick inspection
    let mut final_deg: HashMap<String, u32> = HashMap::new();
    for e in &edges {
        *final_deg.entry(e.source.clone()).or_insert(0) += e.weight;
        *final_deg.entry(e.target.clone()).or_insert(0) += e.weight;
    }

    let mut nodes: Vec<ThematicNode> = node_list
        .into_iter()
        .filter(|(id, _, _)| final_deg.get(id).copied().unwrap_or(0) > 0)
        .map(|(id, acc, _)| {
            let best_gloss = acc
                .gloss_counts
                .into_iter()
                .max_by_key(|(_, c)| *c)
                .map(|(g, _)| g)
                .unwrap_or_default();
            let sample_token_id = pack
                .str_to_id
                .get(&acc.norm_lemma)
                .and_then(|nlid| pack.lemma_tokens.get(nlid))
                .and_then(|v| v.first().copied());
            let degree = final_deg.get(&id).copied().unwrap_or(0);
            ThematicNode {
                id,
                lemma: acc.lemma,
                norm_lemma: acc.norm_lemma,
                gloss: best_gloss,
                kind: acc.kind.to_string(),
                count: acc.count,
                degree,
                sample_token_id,
                verses: acc.verses,
            }
        })
        .collect();
    nodes.sort_by(|a, b| b.degree.cmp(&a.degree).then_with(|| b.count.cmp(&a.count)));

    // 3. Build ranked recurring Thematic Formation summaries
    let node_by_id: HashMap<&str, &ThematicNode> =
        nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let top_formations: Vec<ThematicPatternSummary> = edges
        .iter()
        .take(12)
        .filter_map(|e| {
            let src = node_by_id.get(e.source.as_str())?;
            let tgt = node_by_id.get(e.target.as_str())?;
            let neg = if e.negated { "¬ " } else { "" };
            let sample = e.verses.first()?;
            Some(ThematicPatternSummary {
                label: format!("{} —[{}{}]→ {}", src.lemma, neg, e.relation, tgt.lemma),
                gloss_summary: format!(
                    "{} —[{}{}]→ {}",
                    if src.gloss.is_empty() { &src.lemma } else { &src.gloss },
                    neg,
                    e.relation,
                    if tgt.gloss.is_empty() { &tgt.lemma } else { &tgt.gloss },
                ),
                weight: e.weight,
                negated: e.negated,
                sample_verse_id: sample.verse_id,
                sample_reference: sample.reference.clone(),
            })
        })
        .collect();

    // Detect effective graph language from syntax trees when running on English packs
    let effective_lang = verse_trees
        .iter()
        .find_map(|(_, _, vs)| vs.map(|t| t.language.clone()))
        .unwrap_or_else(|| lang.to_string());

    ThematicFormationGraph {
        version_code: pack.data.manifest.code.clone(),
        language: effective_lang,
        total_verses: verse_ids.len() as u32,
        total_clauses: gb.total_clauses,
        used_syntax_trees,
        nodes,
        edges,
        top_formations,
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Thematic Subgraph Cross-Reference & Vector-Space Similarity Search
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubgraphSimilarTerm {
    pub norm_lemma: String,
    pub lemma: String,
    pub relation: String, // "similar" | "hypernym" | "hyponym"
    pub similarity: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubgraphQueryNode {
    pub norm_lemma: String,
    pub lemma: String,
    pub gloss: String,
    pub kind: String,
    pub is_function_word: bool,
    #[serde(default)]
    pub similar_terms: Vec<SubgraphSimilarTerm>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubgraphQueryEdge {
    pub source_norm: String,
    pub target_norm: String,
    pub relation: String,
    pub role_code: String,
    pub negated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubgraphQuery {
    pub version_code: String,
    pub nodes: Vec<SubgraphQueryNode>,
    #[serde(default)]
    pub edges: Vec<SubgraphQueryEdge>,
    #[serde(default)]
    pub anchor_verse_ids: Vec<u32>,
    #[serde(default = "default_true")]
    pub include_similar: bool,
    #[serde(default = "default_max_results")]
    pub max_results: usize,
}

fn default_true() -> bool {
    true
}
fn default_max_results() -> usize {
    60
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubgraphSlotMatch {
    pub query_norm: String,
    pub query_lemma: String,
    pub matched_norm: String,
    pub matched_lemma: String,
    pub matched_gloss: String,
    pub match_kind: String, // "exact" | "similar" | "hypernym" | "hyponym"
    pub similarity: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OperatorToken {
    pub norm_lemma: String,
    pub lemma: String,
    pub gloss: String,
    pub category: String,
    pub is_negation: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubgraphMatchHit {
    pub verse_id: u32,
    pub reference: String,
    pub snippet: String,
    pub match_tier: String, // "exact" | "similar" | "partial"
    pub similarity_score: f32,
    pub matched_slots: Vec<SubgraphSlotMatch>,
    pub query_negated: bool,
    pub verse_negated: bool,
    pub polarity_flipped: bool,
    pub added_operators: Vec<OperatorToken>,
    pub missing_operators: Vec<OperatorToken>,
    pub syntactic_edge_matches: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubgraphExpandedSlot {
    pub query_norm: String,
    pub query_lemma: String,
    pub substitutes: Vec<SubgraphSimilarTerm>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubgraphSearchResult {
    pub version_code: String,
    pub language: String,
    pub exact_count: u32,
    pub similar_count: u32,
    pub negated_flip_count: u32,
    pub expanded_terms: Vec<SubgraphExpandedSlot>,
    pub hits: Vec<SubgraphMatchHit>,
}

fn scan_verse_lemmas_and_ops(
    pack: &TextPack,
    vid: u32,
) -> (HashMap<String, (String, String)>, HashMap<String, OperatorToken>, bool) {
    let mut lemmas: HashMap<String, (String, String)> = HashMap::new();
    let mut ops: HashMap<String, OperatorToken> = HashMap::new();
    let mut negated = false;
    let lang = pack.data.manifest.language.as_str();

    let Some(&vidx) = pack.verse_lookup.get(&VerseId(vid)) else {
        return (lemmas, ops, negated);
    };
    let span = pack.data.verses[vidx as usize];
    for tid in span.token_start..(span.token_start + span.token_len as u32) {
        let t = tid as usize;
        let nlid = pack.data.norm_lemma_ids[t];
        if nlid == 0 {
            continue;
        }
        let norm = pack.s(nlid).to_string();
        let lemma_raw = pack.s(pack.data.lemma_ids[t]);
        let lemma = if lemma_raw.is_empty() {
            norm.clone()
        } else {
            lemma_raw.to_string()
        };
        let gloss = clean_gloss(pack.s(pack.data.gloss_ids[t]));
        lemmas.entry(norm.clone()).or_insert_with(|| (lemma.clone(), gloss.clone()));

        let is_neg = is_negative_lemma(&norm, &gloss);
        if is_neg {
            negated = true;
        }
        if let Some(cat) = is_salient_operator(lang, &norm) {
            ops.entry(norm.clone()).or_insert_with(|| OperatorToken {
                norm_lemma: norm,
                lemma,
                gloss,
                category: cat.to_string(),
                is_negation: is_neg,
            });
        }
    }
    (lemmas, ops, negated)
}

fn collect_clause_lemma_sets(node: &SyntaxNode, lang: &str, out: &mut Vec<HashSet<String>>) {
    let is_clause = node.node_type == "cl"
        || node.rule == "VerseClauses"
        || node.children.iter().any(|c| matches!(c.role.as_str(), "v" | "vc" | "s" | "o" | "p"));

    if is_clause && node.rule != "VerseClauses" {
        let mut cw = Vec::new();
        collect_constituent_words(node, &mut cw);
        let mut set = HashSet::new();
        for w in cw {
            if !w.lemma.is_empty() {
                let norm = normalize_for_search(lang, &w.lemma);
                if !norm.is_empty() {
                    set.insert(norm);
                }
            }
        }
        if !set.is_empty() {
            out.push(set);
        }
    }

    for c in &node.children {
        if c.node_type != "w" {
            collect_clause_lemma_sets(c, lang, out);
        }
    }
}

pub fn search_thematic_subgraph(
    pack: &TextPack,
    syntax: Option<&SyntaxPack>,
    query: &SubgraphQuery,
) -> SubgraphSearchResult {
    let lang = pack.data.manifest.language.as_str();
    let max_results = query.max_results.clamp(10, 120);

    if query.nodes.is_empty() {
        return SubgraphSearchResult {
            version_code: pack.data.manifest.code.clone(),
            language: lang.to_string(),
            exact_count: 0,
            similar_count: 0,
            negated_flip_count: 0,
            expanded_terms: Vec::new(),
            hits: Vec::new(),
        };
    }

    struct SlotIndex {
        query_norm: String,
        query_lemma: String,
        exact_bm: RoaringBitmap,
        expanded_bm: RoaringBitmap,
        substitutes: Vec<SubgraphSimilarTerm>,
    }

    let mut slots: Vec<SlotIndex> = Vec::with_capacity(query.nodes.len());
    let mut expanded_terms: Vec<SubgraphExpandedSlot> = Vec::with_capacity(query.nodes.len());

    for qn in &query.nodes {
        let norm_clean = {
            let n = normalize_for_search(lang, &qn.norm_lemma);
            if n.is_empty() {
                qn.norm_lemma.clone()
            } else {
                n
            }
        };
        let exact_bm = pack
            .str_to_id
            .get(&norm_clean)
            .and_then(|nlid| pack.lemma_verses.get(nlid))
            .cloned()
            .unwrap_or_default();

        let mut subs_map: HashMap<String, SubgraphSimilarTerm> = HashMap::new();
        if query.include_similar && !qn.is_function_word {
            for s in &qn.similar_terms {
                let sn = normalize_for_search(lang, &s.norm_lemma);
                if sn.is_empty() || sn == norm_clean {
                    continue;
                }
                let entry = subs_map.entry(sn.clone()).or_insert_with(|| SubgraphSimilarTerm {
                    norm_lemma: sn,
                    lemma: s.lemma.clone(),
                    relation: s.relation.clone(),
                    similarity: s.similarity,
                });
                if s.similarity > entry.similarity {
                    entry.similarity = s.similarity;
                }
            }

            // Enrich with built-in corpus distributional vector-space neighbors (Hebrew WLC + Greek)
            if let Some(sample_tid) = pack
                .str_to_id
                .get(&norm_clean)
                .and_then(|nlid| pack.lemma_tokens.get(nlid))
                .and_then(|tids| tids.first().copied())
            {
                if let Some(dn) = compute_distributional_neighbors(pack, sample_tid, 12) {
                    for nb in dn.neighbors.into_iter().take(8) {
                        if nb.cosine < 0.28 || nb.norm_lemma == norm_clean {
                            continue;
                        }
                        let entry = subs_map
                            .entry(nb.norm_lemma.clone())
                            .or_insert_with(|| SubgraphSimilarTerm {
                                norm_lemma: nb.norm_lemma,
                                lemma: nb.lemma,
                                relation: "similar".to_string(),
                                similarity: nb.cosine,
                            });
                        if nb.cosine > entry.similarity {
                            entry.similarity = nb.cosine;
                        }
                    }
                    for h in dn.hypernyms.into_iter().take(4) {
                        if h.cosine < 0.22 || h.norm_lemma == norm_clean {
                            continue;
                        }
                        subs_map.entry(h.norm_lemma.clone()).or_insert_with(|| SubgraphSimilarTerm {
                            norm_lemma: h.norm_lemma,
                            lemma: h.lemma,
                            relation: "hypernym".to_string(),
                            similarity: h.cosine,
                        });
                    }
                    for h in dn.hyponyms.into_iter().take(4) {
                        if h.cosine < 0.22 || h.norm_lemma == norm_clean {
                            continue;
                        }
                        subs_map.entry(h.norm_lemma.clone()).or_insert_with(|| SubgraphSimilarTerm {
                            norm_lemma: h.norm_lemma,
                            lemma: h.lemma,
                            relation: "hyponym".to_string(),
                            similarity: h.cosine,
                        });
                    }
                }
            }
        }

        let mut substitutes: Vec<SubgraphSimilarTerm> = subs_map.into_values().collect();
        substitutes.sort_by(|a, b| b.similarity.total_cmp(&a.similarity));
        substitutes.truncate(12);

        let mut expanded_bm = exact_bm.clone();
        for sub in &substitutes {
            if let Some(nlid) = pack.str_to_id.get(&sub.norm_lemma) {
                if let Some(bm) = pack.lemma_verses.get(nlid) {
                    expanded_bm |= bm;
                }
            }
        }

        expanded_terms.push(SubgraphExpandedSlot {
            query_norm: norm_clean.clone(),
            query_lemma: qn.lemma.clone(),
            substitutes: substitutes.clone(),
        });
        slots.push(SlotIndex {
            query_norm: norm_clean,
            query_lemma: qn.lemma.clone(),
            exact_bm,
            expanded_bm,
            substitutes,
        });
    }

    // Intersect exact bitmaps & expanded bitmaps via RoaringBitmap
    let mut exact_bm = slots[0].exact_bm.clone();
    let mut expanded_bm = slots[0].expanded_bm.clone();
    for s in slots.iter().skip(1) {
        exact_bm &= &s.exact_bm;
        expanded_bm &= &s.expanded_bm;
    }

    // If k >= 3 and full intersection is sparse (< 12 verses), include (k-1)-of-k partial overlaps
    let mut partial_bm = RoaringBitmap::new();
    if slots.len() >= 3 && expanded_bm.len() < 12 {
        for skip_idx in 0..slots.len() {
            let mut sub_bm: Option<RoaringBitmap> = None;
            for (i, s) in slots.iter().enumerate() {
                if i == skip_idx {
                    continue;
                }
                sub_bm = Some(match sub_bm {
                    None => s.expanded_bm.clone(),
                    Some(acc) => acc & &s.expanded_bm,
                });
            }
            if let Some(bm) = sub_bm {
                partial_bm |= bm;
            }
        }
        partial_bm -= &expanded_bm;
    }

    // Extract anchor operator baseline for polarity & operator diffing
    let mut anchor_ops: HashMap<String, OperatorToken> = HashMap::new();
    for &avid in query.anchor_verse_ids.iter().take(12) {
        let (_, ops, _) = scan_verse_lemmas_and_ops(pack, avid);
        for (k, v) in ops {
            anchor_ops.entry(k).or_insert(v);
        }
    }
    let query_negated = query.edges.iter().any(|e| e.negated)
        || query
            .nodes
            .iter()
            .any(|n| n.is_function_word && is_negative_lemma(&n.norm_lemma, &n.gloss));

    // Collect bounded candidate pool (exact first, then expanded similar, then partial)
    let mut candidate_vids: Vec<u32> = Vec::new();
    let mut seen_vids: HashSet<u32> = HashSet::new();
    for vid in exact_bm.iter().take(260) {
        if seen_vids.insert(vid) {
            candidate_vids.push(vid);
        }
    }
    for vid in expanded_bm.iter() {
        if candidate_vids.len() >= 480 {
            break;
        }
        if seen_vids.insert(vid) {
            candidate_vids.push(vid);
        }
    }
    for vid in partial_bm.iter() {
        if candidate_vids.len() >= 560 {
            break;
        }
        if seen_vids.insert(vid) {
            candidate_vids.push(vid);
        }
    }

    let mut hits: Vec<SubgraphMatchHit> = Vec::with_capacity(candidate_vids.len());
    let k = slots.len();

    for vid in candidate_vids {
        let (v_lemmas, v_ops, verse_negated) = scan_verse_lemmas_and_ops(pack, vid);
        let mut matched_slots: Vec<SubgraphSlotMatch> = Vec::with_capacity(k);
        let mut matched_map: HashMap<&str, String> = HashMap::with_capacity(k);
        let mut exact_slots = 0usize;
        let mut sim_sum = 0.0f32;

        for slot in &slots {
            if let Some((m_lemma, m_gloss)) = v_lemmas.get(&slot.query_norm) {
                exact_slots += 1;
                sim_sum += 1.0;
                matched_map.insert(slot.query_norm.as_str(), slot.query_norm.clone());
                matched_slots.push(SubgraphSlotMatch {
                    query_norm: slot.query_norm.clone(),
                    query_lemma: slot.query_lemma.clone(),
                    matched_norm: slot.query_norm.clone(),
                    matched_lemma: m_lemma.clone(),
                    matched_gloss: m_gloss.clone(),
                    match_kind: "exact".to_string(),
                    similarity: 1.0,
                });
            } else {
                let mut best: Option<(&SubgraphSimilarTerm, &String, &String)> = None;
                for sub in &slot.substitutes {
                    if let Some((ml, mg)) = v_lemmas.get(&sub.norm_lemma) {
                        best = Some((sub, ml, mg));
                        break;
                    }
                }
                if let Some((sub, ml, mg)) = best {
                    sim_sum += sub.similarity;
                    matched_map.insert(slot.query_norm.as_str(), sub.norm_lemma.clone());
                    matched_slots.push(SubgraphSlotMatch {
                        query_norm: slot.query_norm.clone(),
                        query_lemma: slot.query_lemma.clone(),
                        matched_norm: sub.norm_lemma.clone(),
                        matched_lemma: ml.clone(),
                        matched_gloss: mg.clone(),
                        match_kind: sub.relation.clone(),
                        similarity: sub.similarity,
                    });
                }
            }
        }

        if matched_slots.is_empty() {
            continue;
        }
        if k >= 3 && matched_slots.len() + 1 < k {
            continue;
        }
        if k < 3 && matched_slots.len() < k {
            continue;
        }

        let match_tier = if exact_slots == k {
            "exact"
        } else if matched_slots.len() == k {
            "similar"
        } else {
            "partial"
        };

        let mut added_operators: Vec<OperatorToken> = v_ops
            .iter()
            .filter(|(op_norm, _)| !anchor_ops.contains_key(*op_norm))
            .map(|(_, tok)| tok.clone())
            .collect();
        added_operators.sort_by(|a, b| b.is_negation.cmp(&a.is_negation).then_with(|| a.norm_lemma.cmp(&b.norm_lemma)));

        let mut missing_operators: Vec<OperatorToken> = anchor_ops
            .iter()
            .filter(|(op_norm, _)| !v_ops.contains_key(*op_norm))
            .map(|(_, tok)| tok.clone())
            .collect();
        missing_operators.sort_by(|a, b| b.is_negation.cmp(&a.is_negation).then_with(|| a.norm_lemma.cmp(&b.norm_lemma)));

        // Count query edges whose endpoints co-occur inside the same syntax clause
        let mut syntactic_edge_matches = 0u32;
        if !query.edges.is_empty() {
            if let Some(vs) = syntax.and_then(|sp| sp.for_verse(vid)) {
                let mut clauses = Vec::new();
                collect_clause_lemma_sets(&vs.root, &vs.language, &mut clauses);
                for qe in &query.edges {
                    let s_norm = normalize_for_search(lang, &qe.source_norm);
                    let t_norm = normalize_for_search(lang, &qe.target_norm);
                    let ms = matched_map.get(s_norm.as_str()).map(|s| s.as_str());
                    let mt = matched_map.get(t_norm.as_str()).map(|s| s.as_str());
                    if let (Some(a), Some(b)) = (ms, mt) {
                        if clauses.iter().any(|c| c.contains(a) && c.contains(b)) {
                            syntactic_edge_matches += 1;
                        }
                    }
                }
            }
        }

        let polarity_flipped = verse_negated != query_negated;
        let similarity_score = (sim_sum / (k as f32)).clamp(0.0, 1.0);
        let snippet = pack.verse_text(VerseId(vid)).unwrap_or_default();

        hits.push(SubgraphMatchHit {
            verse_id: vid,
            reference: VerseId(vid).format_short(),
            snippet,
            match_tier: match_tier.to_string(),
            similarity_score,
            matched_slots,
            query_negated,
            verse_negated,
            polarity_flipped,
            added_operators,
            missing_operators,
            syntactic_edge_matches,
        });
    }

    hits.sort_by(|a, b| {
        let tier_rank = |t: &str| match t {
            "exact" => 0u8,
            "similar" => 1u8,
            _ => 2u8,
        };
        tier_rank(&a.match_tier)
            .cmp(&tier_rank(&b.match_tier))
            .then_with(|| b.matched_slots.len().cmp(&a.matched_slots.len()))
            .then_with(|| b.syntactic_edge_matches.cmp(&a.syntactic_edge_matches))
            .then_with(|| b.similarity_score.total_cmp(&a.similarity_score))
            .then_with(|| a.verse_id.cmp(&b.verse_id))
    });

    let exact_count = hits.iter().filter(|h| h.match_tier == "exact").count() as u32;
    let similar_count = hits.iter().filter(|h| h.match_tier != "exact").count() as u32;
    let negated_flip_count = hits.iter().filter(|h| h.polarity_flipped).count() as u32;
    hits.truncate(max_results);

    SubgraphSearchResult {
        version_code: pack.data.manifest.code.clone(),
        language: lang.to_string(),
        exact_count,
        similar_count,
        negated_flip_count,
        expanded_terms,
        hits,
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Semantic Neighborhood Hierarchy Graph (POS-Tagged & Abstraction-Ordered)
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SemanticNeighborhoodNode {
    pub id: String,
    pub lemma: String,
    pub norm_lemma: String,
    pub gloss: String,
    pub pos: String,
    pub pos_group: String, // "noun" | "verb" | "adj" | "adv" | "function"
    pub freq: u32,
    pub abstraction_index: f32,
    pub similarity_to_seed: f32,
    pub hop: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SemanticNeighborhoodEdge {
    pub source: String,
    pub target: String,
    pub similarity: f32,
    pub directed: bool,
    pub relation: String, // "hypernym" (parent -> concrete child) | "peer"
    pub shared_contexts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SemanticNeighborhoodGraph {
    pub version_code: String,
    pub language: String,
    pub seed_norm: String,
    pub seed_lemma: String,
    pub nodes: Vec<SemanticNeighborhoodNode>,
    pub edges: Vec<SemanticNeighborhoodEdge>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LemmaMetaInfo {
    pub lemma: String,
    pub norm_lemma: String,
    pub gloss: String,
    pub pos: String,
    pub pos_group: String,
    pub freq: u32,
}

pub fn lookup_lemma_meta_batch(
    pack: &TextPack,
    norm_lemmas: &[String],
) -> HashMap<String, LemmaMetaInfo> {
    let lang = pack.data.manifest.language.as_str();
    let mut out = HashMap::new();
    for raw in norm_lemmas {
        let norm = normalize_for_search(lang, raw);
        let key = if norm.is_empty() { raw.clone() } else { norm };
        let Some(&nlid) = pack.str_to_id.get(&key) else {
            continue;
        };
        let freq = pack.lemma_tokens.get(&nlid).map(|v| v.len() as u32).unwrap_or(0);
        let (lemma, gloss, pos) = lemma_canonical_meta(pack, nlid);
        out.insert(
            raw.clone(),
            LemmaMetaInfo {
                lemma,
                norm_lemma: key,
                gloss,
                pos: pos_label(pos).to_string(),
                pos_group: pos_group_label(pos).to_string(),
                freq,
            },
        );
    }
    out
}

pub fn compute_semantic_neighborhood(
    pack: &TextPack,
    norm_lemma_input: &str,
    limit: usize,
) -> Option<SemanticNeighborhoodGraph> {
    let lang = pack.data.manifest.language.as_str();
    let norm_key = {
        let n = normalize_for_search(lang, norm_lemma_input);
        if n.is_empty() {
            norm_lemma_input.trim().to_string()
        } else {
            n
        }
    };
    let &seed_nlid = pack.str_to_id.get(&norm_key)?;
    let seed_tids = pack.lemma_tokens.get(&seed_nlid)?;
    let seed_tid = *seed_tids.first()?;

    let limit = limit.clamp(8, 36);
    let seed_dn = compute_distributional_neighbors(pack, seed_tid, limit)?;

    // Gather unique node norm_lemmas: seed + top neighbors + hypernyms + hyponyms
    let mut chosen_norms: Vec<(String, f32, u8)> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    seen.insert(seed_dn.norm_lemma.clone());
    chosen_norms.push((seed_dn.norm_lemma.clone(), 1.0, 0));

    for nb in seed_dn
        .hypernyms
        .iter()
        .chain(seed_dn.hyponyms.iter())
        .chain(seed_dn.neighbors.iter())
    {
        if chosen_norms.len() >= limit {
            break;
        }
        if seen.insert(nb.norm_lemma.clone()) {
            chosen_norms.push((nb.norm_lemma.clone(), nb.cosine, 1));
        }
    }

    let total_tokens = pack.data.surface_ids.len() as f64;
    struct VecNode {
        node: SemanticNeighborhoodNode,
        vec: HashMap<ContextFeat, f64>,
        norm: f64,
        sum: f64,
    }

    let mut vec_nodes: Vec<VecNode> = Vec::with_capacity(chosen_norms.len());
    for (nl, sim_seed, hop) in chosen_norms {
        let Some(&nlid) = pack.str_to_id.get(&nl) else {
            continue;
        };
        let Some(tids) = pack.lemma_tokens.get(&nlid) else {
            continue;
        };
        let freq = tids.len() as u32;
        let (lemma, gloss, pos) = lemma_canonical_meta(pack, nlid);
        let (raw_ctx, total_w) = collect_lemma_context(pack, tids, 550);
        if raw_ctx.is_empty() {
            continue;
        }
        let mut entropy = 0.0f64;
        if total_w > 0.0 {
            for &w in raw_ctx.values() {
                let p = w / total_w;
                if p > 0.0 {
                    entropy -= p * p.log2();
                }
            }
        }
        let (vec, norm, sum) = to_ppmi_vec(&raw_ctx, freq as f64, total_tokens, pack);
        if norm <= 1e-9 {
            continue;
        }
        let freq_gen = (freq as f64 + 1.0).log2();
        let ent_gen = entropy.min(11.0);
        let generality = (0.50 * (freq_gen / 11.0).clamp(0.0, 1.0)
            + 0.40 * (ent_gen / 9.5).clamp(0.0, 1.0)
            + 0.10 * (sim_seed as f64).clamp(0.0, 1.0))
        .clamp(0.0, 1.0);
        let abstraction_index = if hop == 0 {
            seed_dn.abstraction_index
        } else {
            (1.0 + (1.0 - generality) * 9.0) as f32
        };

        vec_nodes.push(VecNode {
            node: SemanticNeighborhoodNode {
                id: nl.clone(),
                lemma,
                norm_lemma: nl,
                gloss,
                pos: pos_label(pos).to_string(),
                pos_group: pos_group_label(pos).to_string(),
                freq,
                abstraction_index,
                similarity_to_seed: sim_seed,
                hop,
            },
            vec,
            norm,
            sum,
        });
    }

    let mut edges: Vec<SemanticNeighborhoodEdge> = Vec::new();
    for i in 0..vec_nodes.len() {
        for j in (i + 1)..vec_nodes.len() {
            let a = &vec_nodes[i];
            let b = &vec_nodes[j];
            let mut dot = 0.0f64;
            let mut min_ov = 0.0f64;
            let mut shared: Vec<(ContextFeat, f64)> = Vec::new();
            for (&feat, &wa) in &a.vec {
                if let Some(&wb) = b.vec.get(&feat) {
                    dot += wa * wb;
                    min_ov += wa.min(wb);
                    if !matches!(feat, ContextFeat::Gram(_)) {
                        shared.push((feat, wa * wb));
                    }
                }
            }
            let cosine = (dot / (a.norm * b.norm)).clamp(0.0, 1.0) as f32;
            let touches_seed = i == 0 || j == 0;
            if cosine < 0.16 && !(touches_seed && cosine >= 0.08) {
                continue;
            }

            let inc_a_in_b = if a.sum > 1e-9 { min_ov / a.sum } else { 0.0 };
            let inc_b_in_a = if b.sum > 1e-9 { min_ov / b.sum } else { 0.0 };

            shared.sort_by(|x, y| y.1.total_cmp(&x.1));
            let mut shared_contexts = Vec::new();
            let mut seen_lbl = HashSet::new();
            for (f, _) in shared {
                if let Some(lbl) = format_shared_context(pack, f) {
                    if seen_lbl.insert(lbl.clone()) {
                        shared_contexts.push(lbl);
                        if shared_contexts.len() >= 3 {
                            break;
                        }
                    }
                }
            }

            let wa = a.node.abstraction_index;
            let wb = b.node.abstraction_index;
            let (source, target, directed, relation) =
                if wa + 0.45 <= wb && (inc_b_in_a + 0.01 >= inc_a_in_b || a.node.freq >= b.node.freq) {
                    (a.node.id.clone(), b.node.id.clone(), true, "hypernym".to_string())
                } else if wb + 0.45 <= wa && (inc_a_in_b + 0.01 >= inc_b_in_a || b.node.freq >= a.node.freq) {
                    (b.node.id.clone(), a.node.id.clone(), true, "hypernym".to_string())
                } else {
                    (a.node.id.clone(), b.node.id.clone(), false, "peer".to_string())
                };

            edges.push(SemanticNeighborhoodEdge {
                source,
                target,
                similarity: cosine,
                directed,
                relation,
                shared_contexts,
            });
        }
    }

    edges.sort_by(|a, b| b.similarity.total_cmp(&a.similarity));

    Some(SemanticNeighborhoodGraph {
        version_code: pack.data.manifest.code.clone(),
        language: lang.to_string(),
        seed_norm: seed_dn.norm_lemma,
        seed_lemma: seed_dn.lemma,
        nodes: vec_nodes.into_iter().map(|v| v.node).collect(),
        edges,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::morph::{MorphBits, SHIFT_POS};
    use crate::pack::{PackKind, PackManifest, TextPackData, VerseSpan};

    fn make_mock_greek_pack() -> TextPack {
        let mut strings = vec![String::new()];
        let mut intern = |s: &str| -> u32 {
            if let Some(pos) = strings.iter().position(|x| x == s) {
                pos as u32
            } else {
                strings.push(s.to_string());
                (strings.len() - 1) as u32
            }
        };

        // 4 synthetic verses where βλέπω ("see") and θεωρέω ("behold") share identical slots
        // around θεός ("God") and φῶς ("light"), and ὁράω ("see") covers all of them + more!
        let sentences: Vec<Vec<(&str, &str, &str, u64)>> = vec![
            vec![("θεός", "θεοσ", "God", POS_NOUN), ("βλέπει", "βλεπω", "see", POS_VERB), ("φῶς", "φωσ", "light", POS_NOUN)],
            vec![("θεός", "θεοσ", "God", POS_NOUN), ("θεωρεῖ", "θεωρεω", "behold", POS_VERB), ("φῶς", "φωσ", "light", POS_NOUN)],
            vec![("θεός", "θεοσ", "God", POS_NOUN), ("ὁρᾷ", "οραω", "see", POS_VERB), ("φῶς", "φωσ", "light", POS_NOUN)],
            vec![("ἄνθρωπος", "ανθρωποσ", "human", POS_NOUN), ("ὁρᾷ", "οραω", "see", POS_VERB), ("δόξαν", "δοξα", "glory", POS_NOUN)],
            vec![("θεός", "θεοσ", "God", POS_NOUN), ("ὁρᾷ", "οραω", "see", POS_VERB), ("κόσμον", "κοσμοσ", "world", POS_NOUN)],
            vec![("ἄνθρωπος", "ανθρωποσ", "human", POS_NOUN), ("βλέπει", "βλεπω", "see", POS_VERB), ("φῶς", "φωσ", "light", POS_NOUN)],
            vec![("ἄνθρωπος", "ανθρωποσ", "human", POS_NOUN), ("θεωρεῖ", "θεωρεω", "behold", POS_VERB), ("φῶς", "φωσ", "light", POS_NOUN)],
        ];

        let mut verses = Vec::new();
        let mut surface_ids = Vec::new();
        let mut norm_ids = Vec::new();
        let mut lemma_ids = Vec::new();
        let mut norm_lemma_ids = Vec::new();
        let mut after_ids = Vec::new();
        let mut gloss_ids = Vec::new();
        let mut morph_code_ids = Vec::new();
        let mut morph_bits = Vec::new();
        let mut strong_ids = Vec::new();
        let mut domain_ids = Vec::new();
        let mut syntax_role_ids = Vec::new();
        let mut token_verse_idx = Vec::new();

        let sp = intern(" ");
        for (vi, sent) in sentences.iter().enumerate() {
            let start = surface_ids.len() as u32;
            for &(surf, norm_lem, gloss, pos) in sent {
                surface_ids.push(intern(surf));
                norm_ids.push(intern(norm_lem));
                lemma_ids.push(intern(norm_lem));
                norm_lemma_ids.push(intern(norm_lem));
                after_ids.push(sp);
                gloss_ids.push(intern(gloss));
                morph_code_ids.push(0);
                morph_bits.push(MorphBits(pos << SHIFT_POS).0);
                strong_ids.push(0);
                domain_ids.push(0);
                syntax_role_ids.push(0);
                token_verse_idx.push(vi as u32);
            }
            verses.push(VerseSpan {
                verse_id: VerseId::new(43, 1, (vi + 1) as u16),
                token_start: start,
                token_len: sent.len() as u16,
            });
        }

        let data = TextPackData {
            manifest: PackManifest {
                id: "mock".into(),
                code: "MOCK".into(),
                title: "Mock".into(),
                kind: PackKind::BibleText,
                language: "grc".into(),
                is_rtl: false,
                has_morphology: true,
                license: "MIT".into(),
                attribution: "".into(),
                source_url: "".into(),
            },
            strings,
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
        };
        TextPack::from_data(data)
    }

    #[test]
    fn test_distributional_neighbors_finds_paradigmatic_substitutes() {
        let pack = make_mock_greek_pack();
        // Token 1 is βλέπω
        let res = compute_distributional_neighbors(&pack, 1, 10).expect("should compute neighbors");
        assert_eq!(res.norm_lemma, "βλεπω");
        let top_norms: Vec<&str> = res.neighbors.iter().map(|n| n.norm_lemma.as_str()).collect();
        assert!(top_norms.contains(&"θεωρεω"), "expected θεωρεω in {top_norms:?}");
        assert!(top_norms.contains(&"οραω"), "expected οραω in {top_norms:?}");
        assert!(res.abstraction_index >= 1.0 && res.abstraction_index <= 10.0);
    }

    #[test]
    fn test_thematic_graph_fallback_and_greek_syntax() {
        let pack = make_mock_greek_pack();
        let vids: Vec<u32> = (1..=5).map(|v| VerseId::new(43, 1, v).raw()).collect();
        let g = extract_thematic_graph(&pack, None, &vids, 20, false);
        assert!(!g.used_syntax_trees);
        assert!(g.nodes.iter().any(|n| n.norm_lemma == "θεοσ" && n.kind == "participant"));
        assert!(g.nodes.iter().any(|n| n.norm_lemma == "οραω" && n.kind == "process"));
        assert!(g.edges.iter().any(|e| e.relation == "Actor" || e.relation == "Goal"));
    }

    #[test]
    fn test_subgraph_search_finds_similar_and_negated_flips() {
        let mut pack_data = make_mock_greek_pack().data;
        // Append an 8th verse negating the claim: θεός οὐ ὁρᾷ φῶς
        let mut strings = pack_data.strings.clone();
        let mut intern = |s: &str| -> u32 {
            if let Some(pos) = strings.iter().position(|x| x == s) {
                pos as u32
            } else {
                strings.push(s.to_string());
                (strings.len() - 1) as u32
            }
        };
        let sp = intern(" ");
        let start = pack_data.surface_ids.len() as u32;
        let neg_sent = [
            ("θεός", "θεοσ", "God", POS_NOUN),
            ("οὐ", "ου", "not", POS_PART),
            ("ὁρᾷ", "οραω", "see", POS_VERB),
            ("φῶς", "φωσ", "light", POS_NOUN),
        ];
        for (surf, nl, gl, pos) in neg_sent {
            pack_data.surface_ids.push(intern(surf));
            pack_data.norm_ids.push(intern(nl));
            pack_data.lemma_ids.push(intern(nl));
            pack_data.norm_lemma_ids.push(intern(nl));
            pack_data.after_ids.push(sp);
            pack_data.gloss_ids.push(intern(gl));
            pack_data.morph_code_ids.push(0);
            pack_data.morph_bits.push(MorphBits(pos << SHIFT_POS).0);
            pack_data.strong_ids.push(0);
            pack_data.domain_ids.push(0);
            pack_data.syntax_role_ids.push(0);
            pack_data.token_verse_idx.push(7);
        }
        pack_data.strings = strings;
        pack_data.verses.push(VerseSpan {
            verse_id: VerseId::new(43, 1, 8),
            token_start: start,
            token_len: 4,
        });
        let pack = TextPack::from_data(pack_data);

        // Verify include_function_words surfaces "ου"
        let vids: Vec<u32> = (1..=8).map(|v| VerseId::new(43, 1, v).raw()).collect();
        let fg = extract_thematic_graph(&pack, None, &vids, 25, true);
        assert!(fg.nodes.iter().any(|n| n.kind == "function" && n.norm_lemma == "ου"));

        // Subgraph query: θεος + βλεπω + φωσ (with similar substitutes & negation diff)
        let res = search_thematic_subgraph(
            &pack,
            None,
            &SubgraphQuery {
                version_code: "MOCK".into(),
                nodes: vec![
                    SubgraphQueryNode {
                        norm_lemma: "θεοσ".into(),
                        lemma: "θεός".into(),
                        gloss: "God".into(),
                        kind: "participant".into(),
                        is_function_word: false,
                        similar_terms: vec![],
                    },
                    SubgraphQueryNode {
                        norm_lemma: "βλεπω".into(),
                        lemma: "βλέπω".into(),
                        gloss: "see".into(),
                        kind: "process".into(),
                        is_function_word: false,
                        similar_terms: vec![SubgraphSimilarTerm {
                            norm_lemma: "θεωρεω".into(),
                            lemma: "θεωρέω".into(),
                            relation: "similar".into(),
                            similarity: 0.9,
                        }],
                    },
                    SubgraphQueryNode {
                        norm_lemma: "φωσ".into(),
                        lemma: "φῶς".into(),
                        gloss: "light".into(),
                        kind: "participant".into(),
                        is_function_word: false,
                        similar_terms: vec![],
                    },
                ],
                edges: vec![],
                anchor_verse_ids: vec![VerseId::new(43, 1, 1).raw()],
                include_similar: true,
                max_results: 20,
            },
        );
        assert!(res.exact_count >= 1);
        assert!(res.similar_count >= 1);
        assert!(res.negated_flip_count >= 1);
        let flipped_hit = res.hits.iter().find(|h| h.verse_id == VerseId::new(43, 1, 8).raw()).expect("negated hit");
        assert!(flipped_hit.polarity_flipped);
        assert!(flipped_hit.added_operators.iter().any(|op| op.is_negation));
    }

    #[test]
    fn test_semantic_neighborhood_builds_pos_hierarchy() {
        let pack = make_mock_greek_pack();
        let nh = compute_semantic_neighborhood(&pack, "βλεπω", 12).expect("neighborhood");
        assert_eq!(nh.seed_norm, "βλεπω");
        assert!(nh.nodes.iter().any(|n| n.norm_lemma == "θεωρεω" && n.pos_group == "verb"));
        assert!(nh.nodes.iter().any(|n| n.norm_lemma == "οραω"));
        assert!(!nh.edges.is_empty());
    }

    #[test]
    fn test_itf_analysis_computes_mean_slots_multi_corpus_and_polarity() {
        fn build_pack(code: &str, verses_spec: Vec<(u8, u16, u16, Vec<(&str, &str, &str, u64)>)>) -> TextPack {
            let mut strings = vec![String::new()];
            let mut intern = |s: &str| -> u32 {
                if let Some(pos) = strings.iter().position(|x| x == s) {
                    pos as u32
                } else {
                    strings.push(s.to_string());
                    (strings.len() - 1) as u32
                }
            };
            let sp = intern(" ");
            let mut verses = Vec::new();
            let mut surface_ids = Vec::new();
            let mut norm_ids = Vec::new();
            let mut lemma_ids = Vec::new();
            let mut norm_lemma_ids = Vec::new();
            let mut after_ids = Vec::new();
            let mut gloss_ids = Vec::new();
            let mut morph_code_ids = Vec::new();
            let mut morph_bits = Vec::new();
            let mut strong_ids = Vec::new();
            let mut domain_ids = Vec::new();
            let mut syntax_role_ids = Vec::new();
            let mut token_verse_idx = Vec::new();

            for (vi, (book, ch, vs, toks)) in verses_spec.into_iter().enumerate() {
                let start = surface_ids.len() as u32;
                let tlen = toks.len() as u16;
                for (surf, nl, gloss, pos) in toks {
                    surface_ids.push(intern(surf));
                    norm_ids.push(intern(nl));
                    lemma_ids.push(intern(nl));
                    norm_lemma_ids.push(intern(nl));
                    after_ids.push(sp);
                    gloss_ids.push(intern(gloss));
                    morph_code_ids.push(0);
                    morph_bits.push(MorphBits(pos << SHIFT_POS).0);
                    strong_ids.push(0);
                    domain_ids.push(0);
                    syntax_role_ids.push(0);
                    token_verse_idx.push(vi as u32);
                }
                verses.push(VerseSpan {
                    verse_id: VerseId::new(book, ch, vs),
                    token_start: start,
                    token_len: tlen,
                });
            }

            TextPack::from_data(TextPackData {
                manifest: PackManifest {
                    id: code.to_lowercase(),
                    code: code.to_string(),
                    title: code.to_string(),
                    kind: PackKind::BibleText,
                    language: "grc".into(),
                    is_rtl: false,
                    has_morphology: true,
                    license: "MIT".into(),
                    attribution: "".into(),
                    source_url: "".into(),
                },
                strings,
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

        let lxx = build_pack(
            "LXX",
            vec![
                (19, 27, 1, vec![("θεός", "θεοσ", "God", POS_NOUN), ("βλέπει", "βλεπω", "see", POS_VERB), ("φῶς", "φωσ", "light", POS_NOUN)]),
                (23, 60, 1, vec![("θεός", "θεοσ", "God", POS_NOUN), ("ὁρᾷ", "οραω", "see", POS_VERB), ("φῶς", "φωσ", "light", POS_NOUN)]),
            ],
        );
        let nt = build_pack(
            "N1904",
            vec![
                (43, 1, 5, vec![("θεός", "θεοσ", "God", POS_NOUN), ("βλέπει", "βλεπω", "see", POS_VERB), ("φῶς", "φωσ", "light", POS_NOUN)]),
                (43, 3, 19, vec![("θεός", "θεοσ", "God", POS_NOUN), ("οὐ", "ου", "not", POS_PART), ("θεωρεῖ", "θεωρεω", "behold", POS_VERB), ("φῶς", "φωσ", "light", POS_NOUN)]),
            ],
        );

        let query = ItfQuery {
            version_code: "N1904".into(),
            corpus_codes: vec!["LXX".into(), "N1904".into()],
            ancient_corpus_codes: vec![],
            nodes: vec![
                SubgraphQueryNode {
                    norm_lemma: "θεοσ".into(),
                    lemma: "θεός".into(),
                    gloss: "God".into(),
                    kind: "participant".into(),
                    is_function_word: false,
                    similar_terms: vec![],
                },
                SubgraphQueryNode {
                    norm_lemma: "βλεπω".into(),
                    lemma: "βλέπω".into(),
                    gloss: "see".into(),
                    kind: "process".into(),
                    is_function_word: false,
                    similar_terms: vec![
                        SubgraphSimilarTerm {
                            norm_lemma: "θεωρεω".into(),
                            lemma: "θεωρέω".into(),
                            relation: "similar".into(),
                            similarity: 0.88,
                        },
                        SubgraphSimilarTerm {
                            norm_lemma: "οραω".into(),
                            lemma: "ὁράω".into(),
                            relation: "hypernym".into(),
                            similarity: 0.76,
                        },
                    ],
                },
                SubgraphQueryNode {
                    norm_lemma: "φωσ".into(),
                    lemma: "φῶς".into(),
                    gloss: "light".into(),
                    kind: "participant".into(),
                    is_function_word: false,
                    similar_terms: vec![],
                },
            ],
            edges: vec![
                SubgraphQueryEdge {
                    source_norm: "θεοσ".into(),
                    target_norm: "βλεπω".into(),
                    relation: "Actor".into(),
                    role_code: "s".into(),
                    negated: false,
                },
                SubgraphQueryEdge {
                    source_norm: "βλεπω".into(),
                    target_norm: "φωσ".into(),
                    relation: "Goal".into(),
                    role_code: "o".into(),
                    negated: false,
                },
            ],
            anchor_verse_ids: vec![VerseId::new(43, 1, 5).raw()],
            include_similar: true,
            max_witnesses: 40,
        };

        let analysis = compute_itf_analysis(&[&lxx, &nt], &[], None, &query);
        assert_eq!(analysis.total_witnesses, 4);
        assert_eq!(analysis.corpus_breakdown.len(), 2);
        assert!(analysis.corpus_breakdown.iter().any(|c| c.corpus_code == "LXX" && c.count == 2));
        assert!(analysis.corpus_breakdown.iter().any(|c| c.corpus_code == "N1904" && c.count == 2));

        assert_eq!(analysis.mean_slots.len(), 3);
        // Fixed slots (θεοσ, φωσ) have stability 1.0, variable slot (βλεπω/θεωρεω/οραω) < 1.0
        assert!((analysis.mean_slots[0].stability - 1.0).abs() < 1e-4);
        assert!(analysis.mean_slots[1].stability < 0.99);
        assert_eq!(analysis.mean_slots[1].variants.len(), 3);
        assert!((analysis.mean_slots[2].coverage - 1.0).abs() < 1e-4);

        // Negated flip detected & token-window fallback edge matching succeeds without SyntaxPack
        assert_eq!(analysis.polarity_flip_count, 1);
        assert!(analysis.heteroglossia_index > 0.2);
        assert_eq!(analysis.mean_edges.len(), 2);
        assert!(analysis.mean_edges[0].stability > 0.99);
        assert_eq!(analysis.mean_edges[0].negated_count, 1);
    }

    #[test]
    fn test_itf_analysis_sweeps_ancient_same_and_cross_lingual_corpora() {
        use crate::pack::{CorpusPackData, CorpusPassageSpan, StringInterner};

        fn build_ancient(
            code: &str,
            lang: &str,
            epoch: &str,
            passages_spec: Vec<(&str, &str, &str, u8, i16, i16, &str, Vec<(&str, &str, &str, i16, &str)>)>,
        ) -> CorpusPack {
            let mut intern = StringInterner::default();
            let mut passages = Vec::new();
            let mut surface_ids = Vec::new();
            let mut lemma_ids = Vec::new();
            let mut norm_lemma_ids = Vec::new();
            let mut gloss_ids = Vec::new();
            let mut morph_code_ids = Vec::new();
            let mut head_deltas = Vec::new();
            let mut deprel_ids = Vec::new();
            let mut token_passage_idx = Vec::new();

            for (pidx, (reference, work, stratum, stratum_order, dmin, dmax, genre, toks)) in
                passages_spec.into_iter().enumerate()
            {
                let start = surface_ids.len() as u32;
                let tlen = toks.len() as u16;
                for (surf, lem, gl, hd, dep) in toks {
                    surface_ids.push(intern.intern(surf));
                    lemma_ids.push(intern.intern(lem));
                    let nl = normalize_for_search(lang, lem);
                    norm_lemma_ids.push(intern.intern(&nl));
                    gloss_ids.push(intern.intern(gl));
                    morph_code_ids.push(0);
                    head_deltas.push(hd);
                    deprel_ids.push(intern.intern(dep));
                    token_passage_idx.push(pidx as u32);
                }
                passages.push(CorpusPassageSpan {
                    passage_id: pidx as u32,
                    ref_id: intern.intern(reference),
                    work_id: intern.intern(work),
                    stratum_id: intern.intern(stratum),
                    stratum_order,
                    date_min: dmin,
                    date_max: dmax,
                    genre_id: intern.intern(genre),
                    token_start: start,
                    token_len: tlen,
                });
            }

            CorpusPack::from_data(CorpusPackData {
                manifest: PackManifest {
                    id: code.to_lowercase(),
                    code: code.to_string(),
                    title: code.to_string(),
                    kind: PackKind::AncientCorpus,
                    language: lang.to_string(),
                    is_rtl: lang == "heb",
                    has_morphology: true,
                    license: "CC BY 4.0".into(),
                    attribution: "".into(),
                    source_url: "".into(),
                },
                epoch: epoch.to_string(),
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
            })
        }

        // Same-language Greek papyrus with dependency head_deltas (θεός -> ὁράω <- φῶς)
        let papyri = build_ancient(
            "PAPYRI-GRC",
            "grc",
            "Second Temple & Papyri",
            vec![(
                "P.Oxy.1.1",
                "Oxyrhynchus Petition",
                "Documentary Papyri",
                5,
                100,
                150,
                "Petition",
                vec![
                    ("θεός", "θεός", "God", 1, "SBJ"),
                    ("ὁρᾷ", "ὁράω", "see", 0, "PRED"),
                    ("φῶς", "φῶς", "light", -1, "OBJ"),
                ],
            )],
        );

        // Cross-lingual Hebrew/Qumran passage bridged via gloss keywords ("God", "light")
        let dss = build_ancient(
            "DSS-QUMRAN",
            "heb",
            "Second Temple & Papyri",
            vec![(
                "1QS 3:13",
                "Rule of the Community",
                "Dead Sea Scrolls (Qumran)",
                4,
                -150,
                -50,
                "Sectarian Rule",
                vec![
                    ("אל", "אל", "God", 0, ""),
                    ("וראה", "ראה", "see", 0, ""),
                    ("אור", "אור", "light", 0, ""),
                ],
            )],
        );

        let query = ItfQuery {
            version_code: "N1904".into(),
            corpus_codes: vec![],
            ancient_corpus_codes: vec!["PAPYRI-GRC".into(), "DSS-QUMRAN".into()],
            nodes: vec![
                SubgraphQueryNode {
                    norm_lemma: "θεοσ".into(),
                    lemma: "θεός".into(),
                    gloss: "God".into(),
                    kind: "participant".into(),
                    is_function_word: false,
                    similar_terms: vec![],
                },
                SubgraphQueryNode {
                    norm_lemma: "οραω".into(),
                    lemma: "ὁράω".into(),
                    gloss: "see".into(),
                    kind: "process".into(),
                    is_function_word: false,
                    similar_terms: vec![],
                },
                SubgraphQueryNode {
                    norm_lemma: "φωσ".into(),
                    lemma: "φῶς".into(),
                    gloss: "light".into(),
                    kind: "participant".into(),
                    is_function_word: false,
                    similar_terms: vec![],
                },
            ],
            edges: vec![
                SubgraphQueryEdge {
                    source_norm: "θεοσ".into(),
                    target_norm: "οραω".into(),
                    relation: "Actor".into(),
                    role_code: "s".into(),
                    negated: false,
                },
                SubgraphQueryEdge {
                    source_norm: "οραω".into(),
                    target_norm: "φωσ".into(),
                    relation: "Goal".into(),
                    role_code: "o".into(),
                    negated: false,
                },
            ],
            anchor_verse_ids: vec![],
            include_similar: true,
            max_witnesses: 40,
        };

        let analysis = compute_itf_analysis(&[], &[&papyri, &dss], None, &query);
        assert_eq!(analysis.total_witnesses, 2);
        let pap = analysis
            .witnesses
            .iter()
            .find(|w| w.corpus_code == "PAPYRI-GRC")
            .expect("papyrus witness");
        assert!(pap.is_extra_biblical);
        assert_eq!(pap.syntactic_edge_matches, 2);
        assert_eq!(pap.date_label, "AD 100–150");

        let qum = analysis
            .witnesses
            .iter()
            .find(|w| w.corpus_code == "DSS-QUMRAN")
            .expect("qumran witness");
        assert!(qum.is_extra_biblical);
        assert_eq!(qum.slots[0].match_kind, "cross_lingual");
        assert_eq!(qum.date_label, "150–50 BC");
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Intertextual Thematic Formations (ITF) — Mean Prototype + Multiple Realizations
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItfQuery {
    pub version_code: String,
    #[serde(default)]
    pub corpus_codes: Vec<String>,
    #[serde(default)]
    pub ancient_corpus_codes: Vec<String>,
    pub nodes: Vec<SubgraphQueryNode>,
    #[serde(default)]
    pub edges: Vec<SubgraphQueryEdge>,
    #[serde(default)]
    pub anchor_verse_ids: Vec<u32>,
    #[serde(default = "default_true")]
    pub include_similar: bool,
    #[serde(default = "default_itf_max")]
    pub max_witnesses: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AncientPassageView {
    pub corpus_code: String,
    pub corpus_label: String,
    pub license: String,
    pub attribution: String,
    pub source_url: String,
    pub language: String,
    pub is_rtl: bool,
    pub epoch: String,
    pub reference: String,
    pub work_title: String,
    pub stratum: String,
    pub genre: String,
    pub date_label: String,
    pub text: String,
    pub tokens: Vec<CorpusTokenView>,
}

fn default_itf_max() -> usize {
    80
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItfSlotVariant {
    pub norm_lemma: String,
    pub lemma: String,
    pub gloss: String,
    pub count: u32,
    pub share: f32,
    pub match_kind: String,
    pub avg_similarity: f32,
    pub corpora: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItfMeanSlot {
    pub slot_index: usize,
    pub query_norm: String,
    pub query_lemma: String,
    pub query_gloss: String,
    pub kind: String,
    pub centroid_norm: String,
    pub centroid_lemma: String,
    pub centroid_gloss: String,
    pub coverage: f32,
    pub stability: f32,
    pub entropy_bits: f32,
    pub unique_variants: u32,
    pub variants: Vec<ItfSlotVariant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItfMeanEdge {
    pub source_slot: usize,
    pub target_slot: usize,
    pub relation: String,
    pub role_code: String,
    pub seed_negated: bool,
    pub stability: f32,
    pub affirmed_count: u32,
    pub negated_count: u32,
    pub polarity_flip_rate: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItfWitnessSlot {
    pub slot_index: usize,
    pub query_norm: String,
    pub query_lemma: String,
    pub matched_norm: String,
    pub matched_lemma: String,
    pub matched_surface: String,
    pub matched_gloss: String,
    pub match_kind: String,
    pub similarity: f32,
    pub present: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItfWitness {
    pub corpus_code: String,
    pub corpus_label: String,
    pub stratum: String,
    pub stratum_order: u8,
    pub verse_id: u32,
    pub reference: String,
    pub snippet: String,
    pub match_tier: String,
    pub similarity_score: f32,
    pub slots: Vec<ItfWitnessSlot>,
    pub query_negated: bool,
    pub verse_negated: bool,
    pub polarity_flipped: bool,
    pub added_operators: Vec<OperatorToken>,
    pub missing_operators: Vec<OperatorToken>,
    pub syntactic_edge_matches: u32,
    pub total_query_edges: u32,
    #[serde(default)]
    pub is_extra_biblical: bool,
    #[serde(default)]
    pub epoch: String,
    #[serde(default)]
    pub work_title: String,
    #[serde(default)]
    pub genre: String,
    #[serde(default)]
    pub date_label: String,
    #[serde(default)]
    pub language: String,
    #[serde(default)]
    pub passage_id: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItfCorpusCount {
    pub corpus_code: String,
    pub corpus_label: String,
    pub count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItfStratumCount {
    pub stratum: String,
    pub stratum_order: u8,
    pub corpus_code: String,
    pub count: u32,
    pub flipped_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ItfAnalysis {
    pub anchor_version: String,
    pub language: String,
    pub corpora_searched: Vec<String>,
    pub total_witnesses: u32,
    pub exact_count: u32,
    pub similar_count: u32,
    pub partial_count: u32,
    pub polarity_flip_count: u32,
    pub mean_lexical_stability: f32,
    pub heteroglossia_index: f32,
    pub intertextual_spread: u32,
    pub mean_slots: Vec<ItfMeanSlot>,
    pub mean_edges: Vec<ItfMeanEdge>,
    pub corpus_breakdown: Vec<ItfCorpusCount>,
    pub stratum_breakdown: Vec<ItfStratumCount>,
    pub witnesses: Vec<ItfWitness>,
}

fn corpus_display_label(code: &str) -> &'static str {
    match code.to_ascii_uppercase().as_str() {
        "LXX" => "Septuagint (LXX)",
        "N1904" => "Greek NT (N1904)",
        "SRGNT" => "Greek NT (SRGNT)",
        "WLC" => "Hebrew Bible (WLC)",
        "ANE-SEMITIC" => "Pre-Biblical ANE",
        "CLASSICAL-GRC" => "Classical Greek",
        "GLAUX-2T" => "Second Temple Greek",
        "PAPYRI-GRC" => "Greek Documentary Papyri",
        "DSS-QUMRAN" => "Dead Sea Scrolls",
        "EPIGRAPHY-IIP" => "Levantine Epigraphy (IIP)",
        "PATRISTIC-GRC" => "Apostolic Fathers & Patristics",
        "SYRIAC" => "Classical Syriac",
        "COPTIC" => "Coptic Scriptorium",
        "RABBINIC" => "Mishnah & Targums",
        _ => "Original Corpus",
    }
}

pub fn format_date_range(date_min: i16, date_max: i16) -> String {
    if date_min == 0 && date_max == 0 {
        return String::new();
    }
    let fmt_year = |y: i16| -> String {
        if y < 0 {
            format!("{} BC", -y)
        } else {
            format!("AD {}", y)
        }
    };
    if date_min == date_max {
        fmt_year(date_min)
    } else if date_min < 0 && date_max < 0 {
        format!("{}–{} BC", -date_min, -date_max)
    } else if date_min > 0 && date_max > 0 {
        format!("AD {}–{}", date_min, date_max)
    } else {
        format!("{}–{}", fmt_year(date_min), fmt_year(date_max))
    }
}

fn classify_stratum(corpus_code: &str, book_id: u8) -> (&'static str, u8) {
    match corpus_code.to_ascii_uppercase().as_str() {
        "LXX" => match book_id {
            1..=5 => ("LXX · Torah", 2),
            6..=17 => ("LXX · History", 2),
            18..=22 => ("LXX · Wisdom & Psalms", 3),
            23..=39 => ("LXX · Prophets", 3),
            _ => ("LXX · Other", 3),
        },
        "WLC" => match book_id {
            1..=5 => ("Torah", 2),
            6..=12 => ("Former Prophets", 3),
            23..=39 => ("Latter Prophets", 3),
            13..=22 => ("Writings", 3),
            _ => ("Hebrew Bible", 3),
        },
        "N1904" | "SRGNT" => match book_id {
            40..=44 => ("Gospels & Acts", 6),
            45..=57 => ("Pauline", 7),
            58..=66 => ("General & Rev", 8),
            _ => ("Greek NT", 7),
        },
        _ => ("Corpus", 8),
    }
}

fn scan_ancient_passage_lemmas_and_ops(
    ap: &CorpusPack,
    pidx: usize,
) -> (
    HashMap<String, (String, String, String, Vec<u32>)>,
    Vec<(String, String, String, String, u32)>,
    HashMap<String, OperatorToken>,
    bool,
) {
    let mut lemmas: HashMap<String, (String, String, String, Vec<u32>)> = HashMap::new();
    let mut cross_tokens: Vec<(String, String, String, String, u32)> = Vec::new();
    let mut ops: HashMap<String, OperatorToken> = HashMap::new();
    let mut negated = false;
    let lang = ap.data.manifest.language.as_str();

    let Some(span) = ap.data.passages.get(pidx) else {
        return (lemmas, cross_tokens, ops, negated);
    };
    let end = (span.token_start as usize + span.token_len as usize).min(ap.data.surface_ids.len());
    for (offset, tid) in ((span.token_start as usize)..end).enumerate() {
        let nlid = ap.data.norm_lemma_ids[tid];
        let norm = if nlid != 0 {
            ap.s(nlid).to_string()
        } else {
            String::new()
        };
        let lemma_raw = ap.s(ap.data.lemma_ids[tid]);
        let lemma = if lemma_raw.is_empty() {
            norm.clone()
        } else {
            lemma_raw.to_string()
        };
        let surface_raw = ap.s(ap.data.surface_ids[tid]);
        let surface = if surface_raw.is_empty() {
            lemma.clone()
        } else {
            surface_raw.to_string()
        };
        let gloss = clean_gloss(ap.s(ap.data.gloss_ids[tid]));

        if !norm.is_empty() {
            let entry = lemmas
                .entry(norm.clone())
                .or_insert_with(|| (lemma.clone(), surface.clone(), gloss.clone(), Vec::new()));
            entry.3.push(offset as u32);
            if entry.2.is_empty() && !gloss.is_empty() {
                entry.2 = gloss.clone();
            }
        }
        if !gloss.is_empty() {
            cross_tokens.push((norm.clone(), lemma.clone(), surface, gloss.clone(), offset as u32));
        }

        let is_neg = is_negative_lemma(&norm, &gloss)
            || matches!(norm.as_str(), "ܠܐ" | "ⲛ" | "ⲙⲡⲉ" | "ⲁⲛ");
        if is_neg {
            negated = true;
        }
        if !norm.is_empty() {
            if let Some(cat) = is_salient_operator(lang, &norm) {
                ops.entry(norm.clone()).or_insert_with(|| OperatorToken {
                    norm_lemma: norm,
                    lemma,
                    gloss,
                    category: cat.to_string(),
                    is_negation: is_neg,
                });
            }
        }
    }
    (lemmas, cross_tokens, ops, negated)
}

fn scan_verse_lemmas_surfaces_and_ops(
    pack: &TextPack,
    vid: u32,
) -> (
    HashMap<String, (String, String, String, Vec<u32>)>,
    HashMap<String, OperatorToken>,
    bool,
) {
    let mut lemmas: HashMap<String, (String, String, String, Vec<u32>)> = HashMap::new();
    let mut ops: HashMap<String, OperatorToken> = HashMap::new();
    let mut negated = false;
    let lang = pack.data.manifest.language.as_str();

    let Some(&vidx) = pack.verse_lookup.get(&VerseId(vid)) else {
        return (lemmas, ops, negated);
    };
    let span = pack.data.verses[vidx as usize];
    for (offset, tid) in (span.token_start..(span.token_start + span.token_len as u32)).enumerate()
    {
        let t = tid as usize;
        let nlid = pack.data.norm_lemma_ids[t];
        if nlid == 0 {
            continue;
        }
        let norm = pack.s(nlid).to_string();
        let lemma_raw = pack.s(pack.data.lemma_ids[t]);
        let lemma = if lemma_raw.is_empty() {
            norm.clone()
        } else {
            lemma_raw.to_string()
        };
        let surface_raw = pack.s(pack.data.surface_ids[t]);
        let surface = if surface_raw.is_empty() {
            lemma.clone()
        } else {
            surface_raw.to_string()
        };
        let gloss = clean_gloss(pack.s(pack.data.gloss_ids[t]));
        let entry = lemmas
            .entry(norm.clone())
            .or_insert_with(|| (lemma.clone(), surface, gloss.clone(), Vec::new()));
        entry.3.push(offset as u32);
        if entry.2.is_empty() && !gloss.is_empty() {
            entry.2 = gloss.clone();
        }

        let is_neg = is_negative_lemma(&norm, &gloss);
        if is_neg {
            negated = true;
        }
        if let Some(cat) = is_salient_operator(lang, &norm) {
            ops.entry(norm.clone()).or_insert_with(|| OperatorToken {
                norm_lemma: norm,
                lemma,
                gloss,
                category: cat.to_string(),
                is_negation: is_neg,
            });
        }
    }
    (lemmas, ops, negated)
}

pub fn compute_itf_analysis(
    packs: &[&TextPack],
    ancient_packs: &[&CorpusPack],
    syntax: Option<&SyntaxPack>,
    query: &ItfQuery,
) -> ItfAnalysis {
    let max_witnesses = query.max_witnesses.clamp(12, 180);
    let anchor_version = if query.version_code.is_empty() {
        packs
            .first()
            .map(|p| p.data.manifest.code.clone())
            .unwrap_or_default()
    } else {
        query.version_code.to_ascii_uppercase()
    };
    let language = packs
        .first()
        .map(|p| p.data.manifest.language.clone())
        .unwrap_or_else(|| "grc".to_string());
    let mut corpora_searched: Vec<String> = packs
        .iter()
        .map(|p| p.data.manifest.code.clone())
        .collect();
    for ap in ancient_packs {
        corpora_searched.push(ap.data.manifest.code.clone());
    }

    if query.nodes.is_empty() || (packs.is_empty() && ancient_packs.is_empty()) {
        return ItfAnalysis {
            anchor_version,
            language,
            corpora_searched,
            total_witnesses: 0,
            exact_count: 0,
            similar_count: 0,
            partial_count: 0,
            polarity_flip_count: 0,
            mean_lexical_stability: 0.0,
            heteroglossia_index: 0.0,
            intertextual_spread: 0,
            mean_slots: Vec::new(),
            mean_edges: Vec::new(),
            corpus_breakdown: Vec::new(),
            stratum_breakdown: Vec::new(),
            witnesses: Vec::new(),
        };
    }

    // Resolve edges against query node indices (or synthesize SFL-oriented edges when none passed)
    let mut norm_to_slot: HashMap<String, usize> = HashMap::new();
    let mut clean_query_norms: Vec<String> = Vec::with_capacity(query.nodes.len());
    for (idx, qn) in query.nodes.iter().enumerate() {
        let norm_clean = {
            let n = normalize_for_search(&language, &qn.norm_lemma);
            if n.is_empty() {
                qn.norm_lemma.clone()
            } else {
                n
            }
        };
        norm_to_slot.entry(norm_clean.clone()).or_insert(idx);
        clean_query_norms.push(norm_clean);
    }

    struct ResolvedEdge {
        source_slot: usize,
        target_slot: usize,
        relation: String,
        role_code: String,
        seed_negated: bool,
    }

    let mut resolved_edges: Vec<ResolvedEdge> = Vec::new();
    for qe in &query.edges {
        let sn = normalize_for_search(&language, &qe.source_norm);
        let tn = normalize_for_search(&language, &qe.target_norm);
        if let (Some(&s_idx), Some(&t_idx)) = (norm_to_slot.get(&sn), norm_to_slot.get(&tn)) {
            if s_idx != t_idx {
                resolved_edges.push(ResolvedEdge {
                    source_slot: s_idx,
                    target_slot: t_idx,
                    relation: qe.relation.clone(),
                    role_code: qe.role_code.clone(),
                    seed_negated: qe.negated,
                });
            }
        }
    }
    if resolved_edges.is_empty() && query.nodes.len() >= 2 {
        let pivot = query
            .nodes
            .iter()
            .position(|n| n.kind == "process")
            .unwrap_or(0);
        for (idx, nd) in query.nodes.iter().enumerate() {
            if idx == pivot {
                continue;
            }
            if idx < pivot && nd.kind == "participant" {
                resolved_edges.push(ResolvedEdge {
                    source_slot: idx,
                    target_slot: pivot,
                    relation: "Participant".to_string(),
                    role_code: "s".to_string(),
                    seed_negated: false,
                });
            } else {
                resolved_edges.push(ResolvedEdge {
                    source_slot: pivot,
                    target_slot: idx,
                    relation: if nd.kind == "quality" {
                        "Circumstance".to_string()
                    } else {
                        "Complement".to_string()
                    },
                    role_code: "o".to_string(),
                    seed_negated: false,
                });
            }
        }
    }

    // Anchor operators from anchor_verse_ids (scan across all packs that own the anchor verse)
    let mut anchor_ops: HashMap<String, OperatorToken> = HashMap::new();
    for &avid in query.anchor_verse_ids.iter().take(12) {
        for pack in packs {
            if pack.verse_lookup.contains_key(&VerseId(avid)) {
                let (_, ops, _) = scan_verse_lemmas_surfaces_and_ops(pack, avid);
                for (k, v) in ops {
                    anchor_ops.entry(k).or_insert(v);
                }
                break;
            }
        }
    }
    let query_negated = query.edges.iter().any(|e| e.negated)
        || query
            .nodes
            .iter()
            .any(|n| n.is_function_word && is_negative_lemma(&n.norm_lemma, &n.gloss));

    let k = query.nodes.len();
    let per_pack_cap = max_witnesses;
    let mut per_pack_witnesses: Vec<Vec<(ItfWitness, Vec<(usize, usize)>)>> =
        Vec::with_capacity(packs.len());

    for &pack in packs {
        let pack_lang = pack.data.manifest.language.as_str();
        let corpus_code = pack.data.manifest.code.clone();
        let corpus_label = corpus_display_label(&corpus_code).to_string();

        struct PackSlotIndex {
            query_norm: String,
            query_lemma: String,
            exact_bm: RoaringBitmap,
            expanded_bm: RoaringBitmap,
            substitutes: Vec<SubgraphSimilarTerm>,
        }

        let mut slots: Vec<PackSlotIndex> = Vec::with_capacity(k);
        for qn in &query.nodes {
            let norm_clean = {
                let n = normalize_for_search(pack_lang, &qn.norm_lemma);
                if n.is_empty() {
                    qn.norm_lemma.clone()
                } else {
                    n
                }
            };
            let exact_bm = pack
                .str_to_id
                .get(&norm_clean)
                .and_then(|nlid| pack.lemma_verses.get(nlid))
                .cloned()
                .unwrap_or_default();

            let mut subs_map: HashMap<String, SubgraphSimilarTerm> = HashMap::new();
            if query.include_similar && !qn.is_function_word {
                for s in &qn.similar_terms {
                    let sn = normalize_for_search(pack_lang, &s.norm_lemma);
                    if sn.is_empty() || sn == norm_clean {
                        continue;
                    }
                    let entry = subs_map.entry(sn.clone()).or_insert_with(|| SubgraphSimilarTerm {
                        norm_lemma: sn,
                        lemma: s.lemma.clone(),
                        relation: s.relation.clone(),
                        similarity: s.similarity,
                    });
                    if s.similarity > entry.similarity {
                        entry.similarity = s.similarity;
                    }
                }

                if let Some(sample_tid) = pack
                    .str_to_id
                    .get(&norm_clean)
                    .and_then(|nlid| pack.lemma_tokens.get(nlid))
                    .and_then(|tids| tids.first().copied())
                {
                    if let Some(dn) = compute_distributional_neighbors(pack, sample_tid, 12) {
                        for nb in dn.neighbors.into_iter().take(8) {
                            if nb.cosine < 0.28 || nb.norm_lemma == norm_clean {
                                continue;
                            }
                            let entry = subs_map.entry(nb.norm_lemma.clone()).or_insert_with(|| {
                                SubgraphSimilarTerm {
                                    norm_lemma: nb.norm_lemma,
                                    lemma: nb.lemma,
                                    relation: "similar".to_string(),
                                    similarity: nb.cosine,
                                }
                            });
                            if nb.cosine > entry.similarity {
                                entry.similarity = nb.cosine;
                            }
                        }
                        for h in dn.hypernyms.into_iter().take(4) {
                            if h.cosine < 0.22 || h.norm_lemma == norm_clean {
                                continue;
                            }
                            subs_map.entry(h.norm_lemma.clone()).or_insert_with(|| {
                                SubgraphSimilarTerm {
                                    norm_lemma: h.norm_lemma,
                                    lemma: h.lemma,
                                    relation: "hypernym".to_string(),
                                    similarity: h.cosine,
                                }
                            });
                        }
                        for h in dn.hyponyms.into_iter().take(4) {
                            if h.cosine < 0.22 || h.norm_lemma == norm_clean {
                                continue;
                            }
                            subs_map.entry(h.norm_lemma.clone()).or_insert_with(|| {
                                SubgraphSimilarTerm {
                                    norm_lemma: h.norm_lemma,
                                    lemma: h.lemma,
                                    relation: "hyponym".to_string(),
                                    similarity: h.cosine,
                                }
                            });
                        }
                    }
                }
            }

            let mut substitutes: Vec<SubgraphSimilarTerm> = subs_map.into_values().collect();
            substitutes.sort_by(|a, b| b.similarity.total_cmp(&a.similarity));
            substitutes.truncate(12);

            let mut expanded_bm = exact_bm.clone();
            for sub in &substitutes {
                if let Some(nlid) = pack.str_to_id.get(&sub.norm_lemma) {
                    if let Some(bm) = pack.lemma_verses.get(nlid) {
                        expanded_bm |= bm;
                    }
                }
            }

            slots.push(PackSlotIndex {
                query_norm: norm_clean,
                query_lemma: qn.lemma.clone(),
                exact_bm,
                expanded_bm,
                substitutes,
            });
        }

        let mut exact_bm = slots[0].exact_bm.clone();
        let mut expanded_bm = slots[0].expanded_bm.clone();
        for s in slots.iter().skip(1) {
            exact_bm &= &s.exact_bm;
            expanded_bm &= &s.expanded_bm;
        }

        let mut partial_bm = RoaringBitmap::new();
        if slots.len() >= 3 && expanded_bm.len() < 16 {
            for skip_idx in 0..slots.len() {
                let mut sub_bm: Option<RoaringBitmap> = None;
                for (i, s) in slots.iter().enumerate() {
                    if i == skip_idx {
                        continue;
                    }
                    sub_bm = Some(match sub_bm {
                        None => s.expanded_bm.clone(),
                        Some(acc) => acc & &s.expanded_bm,
                    });
                }
                if let Some(bm) = sub_bm {
                    partial_bm |= bm;
                }
            }
            partial_bm -= &expanded_bm;
        }

        let mut candidate_vids: Vec<u32> = Vec::new();
        let mut seen_vids: HashSet<u32> = HashSet::new();
        for vid in exact_bm.iter().take(180) {
            if seen_vids.insert(vid) {
                candidate_vids.push(vid);
            }
        }
        for vid in expanded_bm.iter() {
            if candidate_vids.len() >= 320 {
                break;
            }
            if seen_vids.insert(vid) {
                candidate_vids.push(vid);
            }
        }
        for vid in partial_bm.iter() {
            if candidate_vids.len() >= 380 {
                break;
            }
            if seen_vids.insert(vid) {
                candidate_vids.push(vid);
            }
        }

        let mut pack_hits: Vec<(ItfWitness, Vec<(usize, usize)>)> = Vec::new();
        for vid in candidate_vids {
            let (v_lemmas, v_ops, verse_negated) = scan_verse_lemmas_surfaces_and_ops(pack, vid);
            let mut witness_slots: Vec<ItfWitnessSlot> = Vec::with_capacity(k);
            let mut matched_offsets: Vec<Option<Vec<u32>>> = vec![None; k];
            let mut matched_norms: Vec<Option<String>> = vec![None; k];
            let mut present_count = 0usize;
            let mut exact_slots = 0usize;
            let mut sim_sum = 0.0f32;

            for (slot_idx, slot) in slots.iter().enumerate() {
                if let Some((ml, ms, mg, offs)) = v_lemmas.get(&slot.query_norm) {
                    present_count += 1;
                    exact_slots += 1;
                    sim_sum += 1.0;
                    matched_offsets[slot_idx] = Some(offs.clone());
                    matched_norms[slot_idx] = Some(slot.query_norm.clone());
                    witness_slots.push(ItfWitnessSlot {
                        slot_index: slot_idx,
                        query_norm: slot.query_norm.clone(),
                        query_lemma: slot.query_lemma.clone(),
                        matched_norm: slot.query_norm.clone(),
                        matched_lemma: ml.clone(),
                        matched_surface: ms.clone(),
                        matched_gloss: mg.clone(),
                        match_kind: "exact".to_string(),
                        similarity: 1.0,
                        present: true,
                    });
                } else {
                    let mut best: Option<(&SubgraphSimilarTerm, &String, &String, &String, &Vec<u32>)> =
                        None;
                    for sub in &slot.substitutes {
                        if let Some((ml, ms, mg, offs)) = v_lemmas.get(&sub.norm_lemma) {
                            best = Some((sub, ml, ms, mg, offs));
                            break;
                        }
                    }
                    if let Some((sub, ml, ms, mg, offs)) = best {
                        present_count += 1;
                        sim_sum += sub.similarity;
                        matched_offsets[slot_idx] = Some(offs.clone());
                        matched_norms[slot_idx] = Some(sub.norm_lemma.clone());
                        witness_slots.push(ItfWitnessSlot {
                            slot_index: slot_idx,
                            query_norm: slot.query_norm.clone(),
                            query_lemma: slot.query_lemma.clone(),
                            matched_norm: sub.norm_lemma.clone(),
                            matched_lemma: ml.clone(),
                            matched_surface: ms.clone(),
                            matched_gloss: mg.clone(),
                            match_kind: sub.relation.clone(),
                            similarity: sub.similarity,
                            present: true,
                        });
                    } else {
                        witness_slots.push(ItfWitnessSlot {
                            slot_index: slot_idx,
                            query_norm: slot.query_norm.clone(),
                            query_lemma: slot.query_lemma.clone(),
                            matched_norm: String::new(),
                            matched_lemma: String::new(),
                            matched_surface: String::new(),
                            matched_gloss: String::new(),
                            match_kind: "missing".to_string(),
                            similarity: 0.0,
                            present: false,
                        });
                    }
                }
            }

            if present_count == 0 {
                continue;
            }
            if k >= 3 && present_count + 1 < k {
                continue;
            }
            if k < 3 && present_count < k {
                continue;
            }

            let match_tier = if exact_slots == k {
                "exact"
            } else if present_count == k {
                "similar"
            } else {
                "partial"
            };

            let mut added_operators: Vec<OperatorToken> = v_ops
                .iter()
                .filter(|(op_norm, _)| !anchor_ops.contains_key(*op_norm))
                .map(|(_, tok)| tok.clone())
                .collect();
            added_operators.sort_by(|a, b| {
                b.is_negation
                    .cmp(&a.is_negation)
                    .then_with(|| a.norm_lemma.cmp(&b.norm_lemma))
            });

            let mut missing_operators: Vec<OperatorToken> = anchor_ops
                .iter()
                .filter(|(op_norm, _)| !v_ops.contains_key(*op_norm))
                .map(|(_, tok)| tok.clone())
                .collect();
            missing_operators.sort_by(|a, b| {
                b.is_negation
                    .cmp(&a.is_negation)
                    .then_with(|| a.norm_lemma.cmp(&b.norm_lemma))
            });

            // Edge verification: SyntaxPack clause co-occurrence when language matches,
            // with token-window (<= 7 tokens) fallback for corpora without SyntaxPack trees (e.g. LXX).
            let matching_tree = syntax
                .and_then(|sp| sp.for_verse(vid))
                .filter(|vs| vs.language == pack_lang);
            let mut clauses: Vec<HashSet<String>> = Vec::new();
            if let Some(vs) = matching_tree {
                collect_clause_lemma_sets(&vs.root, &vs.language, &mut clauses);
            }

            let mut matched_edge_indices: Vec<(usize, usize)> = Vec::new();
            let mut syntactic_edge_matches = 0u32;
            for (e_idx, re) in resolved_edges.iter().enumerate() {
                let s_norm = matched_norms[re.source_slot].as_deref();
                let t_norm = matched_norms[re.target_slot].as_deref();
                if let (Some(a), Some(b)) = (s_norm, t_norm) {
                    let verified = if !clauses.is_empty() {
                        clauses.iter().any(|c| c.contains(a) && c.contains(b))
                    } else if let (Some(oa), Some(ob)) = (
                        matched_offsets[re.source_slot].as_ref(),
                        matched_offsets[re.target_slot].as_ref(),
                    ) {
                        oa.iter()
                            .any(|&x| ob.iter().any(|&y| x.abs_diff(y) <= 7))
                    } else {
                        false
                    };
                    if verified {
                        syntactic_edge_matches += 1;
                    }
                    matched_edge_indices.push((e_idx, if verified { 1 } else { 0 }));
                }
            }

            let polarity_flipped = verse_negated != query_negated;
            let similarity_score = (sim_sum / (k as f32)).clamp(0.0, 1.0);
            let snippet = pack.verse_text(VerseId(vid)).unwrap_or_default();
            let book_id = VerseId(vid).book();
            let (stratum, stratum_order) = classify_stratum(&corpus_code, book_id);

            pack_hits.push((
                ItfWitness {
                    corpus_code: corpus_code.clone(),
                    corpus_label: corpus_label.clone(),
                    stratum: stratum.to_string(),
                    stratum_order,
                    verse_id: vid,
                    reference: VerseId(vid).format_short(),
                    snippet,
                    match_tier: match_tier.to_string(),
                    similarity_score,
                    slots: witness_slots,
                    query_negated,
                    verse_negated,
                    polarity_flipped,
                    added_operators,
                    missing_operators,
                    syntactic_edge_matches,
                    total_query_edges: resolved_edges.len() as u32,
                    is_extra_biblical: false,
                    epoch: "Biblical".to_string(),
                    work_title: String::new(),
                    genre: String::new(),
                    date_label: String::new(),
                    language: pack_lang.to_string(),
                    passage_id: None,
                },
                matched_edge_indices,
            ));
        }

        pack_hits.sort_by(|(a, _), (b, _)| {
            let tier_rank = |t: &str| match t {
                "exact" => 0u8,
                "similar" => 1u8,
                _ => 2u8,
            };
            let a_present = a.slots.iter().filter(|s| s.present).count();
            let b_present = b.slots.iter().filter(|s| s.present).count();
            tier_rank(&a.match_tier)
                .cmp(&tier_rank(&b.match_tier))
                .then_with(|| b_present.cmp(&a_present))
                .then_with(|| b.syntactic_edge_matches.cmp(&a.syntactic_edge_matches))
                .then_with(|| b.similarity_score.total_cmp(&a.similarity_score))
                .then_with(|| a.verse_id.cmp(&b.verse_id))
        });
        pack_hits.truncate(per_pack_cap);
        per_pack_witnesses.push(pack_hits);
    }

    // Sweep extra-biblical AncientCorpus packs (same-language lemmas/deps + cross-lingual gloss bridge)
    for &ap in ancient_packs {
        let pack_lang = ap.data.manifest.language.as_str();
        let corpus_code = ap.data.manifest.code.clone();
        let corpus_label = if ap.data.manifest.title.is_empty() {
            corpus_display_label(&corpus_code).to_string()
        } else {
            ap.data.manifest.title.clone()
        };
        let same_language = pack_lang == language
            || (language == "heb" && (pack_lang == "heb" || pack_lang == "arc"))
            || (language == "grc" && pack_lang == "grc");

        struct AncientSlotIndex {
            query_norm: String,
            query_lemma: String,
            gloss_kws: Vec<String>,
            exact_bm: RoaringBitmap,
            expanded_bm: RoaringBitmap,
            substitutes: Vec<SubgraphSimilarTerm>,
        }

        let mut slots: Vec<AncientSlotIndex> = Vec::with_capacity(k);
        for qn in &query.nodes {
            let norm_clean = {
                let n = normalize_for_search(pack_lang, &qn.norm_lemma);
                if n.is_empty() {
                    qn.norm_lemma.clone()
                } else {
                    n
                }
            };
            let gloss_kws = extract_gloss_keywords(&qn.gloss);

            if same_language {
                let exact_bm = ap
                    .str_to_id
                    .get(&norm_clean)
                    .and_then(|nlid| ap.lemma_passages.get(nlid))
                    .cloned()
                    .unwrap_or_default();

                let mut subs_map: HashMap<String, SubgraphSimilarTerm> = HashMap::new();
                if query.include_similar && !qn.is_function_word {
                    for s in &qn.similar_terms {
                        let sn = normalize_for_search(pack_lang, &s.norm_lemma);
                        if sn.is_empty() || sn == norm_clean {
                            continue;
                        }
                        let entry = subs_map.entry(sn.clone()).or_insert_with(|| SubgraphSimilarTerm {
                            norm_lemma: sn,
                            lemma: s.lemma.clone(),
                            relation: s.relation.clone(),
                            similarity: s.similarity,
                        });
                        if s.similarity > entry.similarity {
                            entry.similarity = s.similarity;
                        }
                    }
                    // Also enrich from the first loaded TextPack distributional model if available
                    if let Some(ref_pack) = packs.first() {
                        if let Some(sample_tid) = ref_pack
                            .str_to_id
                            .get(&norm_clean)
                            .and_then(|nlid| ref_pack.lemma_tokens.get(nlid))
                            .and_then(|tids| tids.first().copied())
                        {
                            if let Some(dn) = compute_distributional_neighbors(ref_pack, sample_tid, 10) {
                                for nb in dn.neighbors.into_iter().take(6) {
                                    if nb.cosine < 0.28 || nb.norm_lemma == norm_clean {
                                        continue;
                                    }
                                    subs_map.entry(nb.norm_lemma.clone()).or_insert_with(|| {
                                        SubgraphSimilarTerm {
                                            norm_lemma: nb.norm_lemma,
                                            lemma: nb.lemma,
                                            relation: "similar".to_string(),
                                            similarity: nb.cosine,
                                        }
                                    });
                                }
                            }
                        }
                    }
                }

                let mut substitutes: Vec<SubgraphSimilarTerm> = subs_map.into_values().collect();
                substitutes.sort_by(|a, b| b.similarity.total_cmp(&a.similarity));
                substitutes.truncate(12);

                let mut expanded_bm = exact_bm.clone();
                for sub in &substitutes {
                    if let Some(nlid) = ap.str_to_id.get(&sub.norm_lemma) {
                        if let Some(bm) = ap.lemma_passages.get(nlid) {
                            expanded_bm |= bm;
                        }
                    }
                }
                slots.push(AncientSlotIndex {
                    query_norm: norm_clean,
                    query_lemma: qn.lemma.clone(),
                    gloss_kws,
                    exact_bm,
                    expanded_bm,
                    substitutes,
                });
            } else {
                // Cross-lingual mode via English gloss keyword inverted index
                let mut expanded_bm = RoaringBitmap::new();
                for kw in &gloss_kws {
                    if let Some(bm) = ap.gloss_passages.get(kw) {
                        expanded_bm |= bm;
                    }
                }
                slots.push(AncientSlotIndex {
                    query_norm: norm_clean,
                    query_lemma: qn.lemma.clone(),
                    gloss_kws,
                    exact_bm: RoaringBitmap::new(),
                    expanded_bm,
                    substitutes: Vec::new(),
                });
            }
        }

        let mut exact_bm = slots[0].exact_bm.clone();
        let mut expanded_bm = slots[0].expanded_bm.clone();
        for s in slots.iter().skip(1) {
            exact_bm &= &s.exact_bm;
            expanded_bm &= &s.expanded_bm;
        }

        let mut partial_bm = RoaringBitmap::new();
        if slots.len() >= 3 && expanded_bm.len() < 16 {
            for skip_idx in 0..slots.len() {
                let mut sub_bm: Option<RoaringBitmap> = None;
                for (i, s) in slots.iter().enumerate() {
                    if i == skip_idx {
                        continue;
                    }
                    sub_bm = Some(match sub_bm {
                        None => s.expanded_bm.clone(),
                        Some(acc) => acc & &s.expanded_bm,
                    });
                }
                if let Some(bm) = sub_bm {
                    partial_bm |= bm;
                }
            }
            partial_bm -= &expanded_bm;
        }

        let mut candidate_pidxs: Vec<u32> = Vec::new();
        let mut seen_pidxs: HashSet<u32> = HashSet::new();
        for pidx in exact_bm.iter().take(180) {
            if seen_pidxs.insert(pidx) {
                candidate_pidxs.push(pidx);
            }
        }
        for pidx in expanded_bm.iter() {
            if candidate_pidxs.len() >= 300 {
                break;
            }
            if seen_pidxs.insert(pidx) {
                candidate_pidxs.push(pidx);
            }
        }
        for pidx in partial_bm.iter() {
            if candidate_pidxs.len() >= 360 {
                break;
            }
            if seen_pidxs.insert(pidx) {
                candidate_pidxs.push(pidx);
            }
        }

        let mut pack_hits: Vec<(ItfWitness, Vec<(usize, usize)>)> = Vec::new();
        for pidx_u32 in candidate_pidxs {
            let pidx = pidx_u32 as usize;
            let Some(span) = ap.data.passages.get(pidx) else {
                continue;
            };
            let (p_lemmas, cross_toks, p_ops, verse_negated) =
                scan_ancient_passage_lemmas_and_ops(ap, pidx);

            let mut witness_slots: Vec<ItfWitnessSlot> = Vec::with_capacity(k);
            let mut matched_offsets: Vec<Option<Vec<u32>>> = vec![None; k];
            let mut present_count = 0usize;
            let mut exact_slots = 0usize;
            let mut sim_sum = 0.0f32;

            for (slot_idx, slot) in slots.iter().enumerate() {
                if same_language {
                    if let Some((ml, ms, mg, offs)) = p_lemmas.get(&slot.query_norm) {
                        present_count += 1;
                        exact_slots += 1;
                        sim_sum += 1.0;
                        matched_offsets[slot_idx] = Some(offs.clone());
                        witness_slots.push(ItfWitnessSlot {
                            slot_index: slot_idx,
                            query_norm: slot.query_norm.clone(),
                            query_lemma: slot.query_lemma.clone(),
                            matched_norm: slot.query_norm.clone(),
                            matched_lemma: ml.clone(),
                            matched_surface: ms.clone(),
                            matched_gloss: mg.clone(),
                            match_kind: "exact".to_string(),
                            similarity: 1.0,
                            present: true,
                        });
                    } else {
                        let mut best: Option<(&SubgraphSimilarTerm, &String, &String, &String, &Vec<u32>)> =
                            None;
                        for sub in &slot.substitutes {
                            if let Some((ml, ms, mg, offs)) = p_lemmas.get(&sub.norm_lemma) {
                                best = Some((sub, ml, ms, mg, offs));
                                break;
                            }
                        }
                        if let Some((sub, ml, ms, mg, offs)) = best {
                            present_count += 1;
                            sim_sum += sub.similarity;
                            matched_offsets[slot_idx] = Some(offs.clone());
                            witness_slots.push(ItfWitnessSlot {
                                slot_index: slot_idx,
                                query_norm: slot.query_norm.clone(),
                                query_lemma: slot.query_lemma.clone(),
                                matched_norm: sub.norm_lemma.clone(),
                                matched_lemma: ml.clone(),
                                matched_surface: ms.clone(),
                                matched_gloss: mg.clone(),
                                match_kind: sub.relation.clone(),
                                similarity: sub.similarity,
                                present: true,
                            });
                        } else {
                            witness_slots.push(ItfWitnessSlot {
                                slot_index: slot_idx,
                                query_norm: slot.query_norm.clone(),
                                query_lemma: slot.query_lemma.clone(),
                                matched_norm: String::new(),
                                matched_lemma: String::new(),
                                matched_surface: String::new(),
                                matched_gloss: String::new(),
                                match_kind: "missing".to_string(),
                                similarity: 0.0,
                                present: false,
                            });
                        }
                    }
                } else {
                    // Cross-lingual gloss keyword match
                    let mut best_cross: Option<(&str, &str, &str, &str, u32)> = None;
                    for (cn, cl, cs, cg, coff) in &cross_toks {
                        let tok_kws = extract_gloss_keywords(cg);
                        if slot.gloss_kws.iter().any(|k1| tok_kws.iter().any(|k2| k1 == k2)) {
                            best_cross = Some((cn, cl, cs, cg, *coff));
                            break;
                        }
                    }
                    if let Some((cn, cl, cs, cg, coff)) = best_cross {
                        present_count += 1;
                        sim_sum += 0.72;
                        matched_offsets[slot_idx] = Some(vec![coff]);
                        witness_slots.push(ItfWitnessSlot {
                            slot_index: slot_idx,
                            query_norm: slot.query_norm.clone(),
                            query_lemma: slot.query_lemma.clone(),
                            matched_norm: if cn.is_empty() { cl.to_string() } else { cn.to_string() },
                            matched_lemma: cl.to_string(),
                            matched_surface: cs.to_string(),
                            matched_gloss: cg.to_string(),
                            match_kind: "cross_lingual".to_string(),
                            similarity: 0.72,
                            present: true,
                        });
                    } else {
                        witness_slots.push(ItfWitnessSlot {
                            slot_index: slot_idx,
                            query_norm: slot.query_norm.clone(),
                            query_lemma: slot.query_lemma.clone(),
                            matched_norm: String::new(),
                            matched_lemma: String::new(),
                            matched_surface: String::new(),
                            matched_gloss: String::new(),
                            match_kind: "missing".to_string(),
                            similarity: 0.0,
                            present: false,
                        });
                    }
                }
            }

            if present_count == 0 {
                continue;
            }
            if k >= 3 && present_count + 1 < k {
                continue;
            }
            if k < 3 && present_count < k {
                continue;
            }
            if !same_language && present_count < 2.min(k) {
                continue;
            }

            let match_tier = if exact_slots == k {
                "exact"
            } else if present_count == k {
                "similar"
            } else {
                "partial"
            };

            let mut added_operators: Vec<OperatorToken> = p_ops
                .iter()
                .filter(|(op_norm, _)| !anchor_ops.contains_key(*op_norm))
                .map(|(_, tok)| tok.clone())
                .collect();
            added_operators.sort_by(|a, b| {
                b.is_negation
                    .cmp(&a.is_negation)
                    .then_with(|| a.norm_lemma.cmp(&b.norm_lemma))
            });

            let mut missing_operators: Vec<OperatorToken> = anchor_ops
                .iter()
                .filter(|(op_norm, _)| !p_ops.contains_key(*op_norm))
                .map(|(_, tok)| tok.clone())
                .collect();
            missing_operators.sort_by(|a, b| {
                b.is_negation
                    .cmp(&a.is_negation)
                    .then_with(|| a.norm_lemma.cmp(&b.norm_lemma))
            });

            // Edge verification using dependency head_deltas or <= 7-token proximity window
            let mut matched_edge_indices: Vec<(usize, usize)> = Vec::new();
            let mut syntactic_edge_matches = 0u32;
            for (e_idx, re) in resolved_edges.iter().enumerate() {
                if let (Some(oa), Some(ob)) = (
                    matched_offsets[re.source_slot].as_ref(),
                    matched_offsets[re.target_slot].as_ref(),
                ) {
                    let verified = oa.iter().any(|&x| {
                        let tid_x = span.token_start as usize + x as usize;
                        let hd_x = ap.data.head_deltas.get(tid_x).copied().unwrap_or(0);
                        ob.iter().any(|&y| {
                            let tid_y = span.token_start as usize + y as usize;
                            let hd_y = ap.data.head_deltas.get(tid_y).copied().unwrap_or(0);
                            let dep_linked = (hd_x != 0 && (x as i32 + hd_x as i32) == y as i32)
                                || (hd_y != 0 && (y as i32 + hd_y as i32) == x as i32)
                                || (hd_x != 0
                                    && hd_y != 0
                                    && (x as i32 + hd_x as i32) == (y as i32 + hd_y as i32));
                            dep_linked || x.abs_diff(y) <= 7
                        })
                    });
                    if verified {
                        syntactic_edge_matches += 1;
                    }
                    matched_edge_indices.push((e_idx, if verified { 1 } else { 0 }));
                }
            }

            let polarity_flipped = verse_negated != query_negated;
            let similarity_score = (sim_sum / (k as f32)).clamp(0.0, 1.0);
            let snippet = ap.passage_text(pidx);
            let stratum = ap.s(span.stratum_id);
            let work_title = ap.s(span.work_id);
            let genre = ap.s(span.genre_id);
            let reference = ap.s(span.ref_id);

            pack_hits.push((
                ItfWitness {
                    corpus_code: corpus_code.clone(),
                    corpus_label: corpus_label.clone(),
                    stratum: if stratum.is_empty() {
                        corpus_code.clone()
                    } else {
                        stratum.to_string()
                    },
                    stratum_order: span.stratum_order,
                    verse_id: 0,
                    reference: reference.to_string(),
                    snippet,
                    match_tier: match_tier.to_string(),
                    similarity_score,
                    slots: witness_slots,
                    query_negated,
                    verse_negated,
                    polarity_flipped,
                    added_operators,
                    missing_operators,
                    syntactic_edge_matches,
                    total_query_edges: resolved_edges.len() as u32,
                    is_extra_biblical: true,
                    epoch: ap.data.epoch.clone(),
                    work_title: work_title.to_string(),
                    genre: genre.to_string(),
                    date_label: format_date_range(span.date_min, span.date_max),
                    language: pack_lang.to_string(),
                    passage_id: Some(span.passage_id),
                },
                matched_edge_indices,
            ));
        }

        pack_hits.sort_by(|(a, _), (b, _)| {
            let tier_rank = |t: &str| match t {
                "exact" => 0u8,
                "similar" => 1u8,
                _ => 2u8,
            };
            let a_present = a.slots.iter().filter(|s| s.present).count();
            let b_present = b.slots.iter().filter(|s| s.present).count();
            tier_rank(&a.match_tier)
                .cmp(&tier_rank(&b.match_tier))
                .then_with(|| b_present.cmp(&a_present))
                .then_with(|| b.syntactic_edge_matches.cmp(&a.syntactic_edge_matches))
                .then_with(|| b.similarity_score.total_cmp(&a.similarity_score))
                .then_with(|| a.passage_id.cmp(&b.passage_id))
        });
        pack_hits.truncate(per_pack_cap);
        per_pack_witnesses.push(pack_hits);
    }

    // Balanced multi-corpus retention so neither corpus crowds out the other
    let non_empty_packs = per_pack_witnesses.iter().filter(|v| !v.is_empty()).count();
    let mut retained: Vec<(ItfWitness, Vec<(usize, usize)>)> = Vec::new();
    if non_empty_packs > 0 {
        let base_quota = (max_witnesses / non_empty_packs).max(1);
        let mut taken_per_pack = vec![0usize; per_pack_witnesses.len()];

        for (pi, list) in per_pack_witnesses.iter().enumerate() {
            let take = list.len().min(base_quota);
            for item in list.iter().take(take) {
                retained.push(item.clone());
            }
            taken_per_pack[pi] = take;
        }

        // Fill any remaining witness budget round-robin across packs that still have items
        while retained.len() < max_witnesses {
            let mut progressed = false;
            for (pi, list) in per_pack_witnesses.iter().enumerate() {
                if retained.len() >= max_witnesses {
                    break;
                }
                let idx = taken_per_pack[pi];
                if idx < list.len() {
                    retained.push(list[idx].clone());
                    taken_per_pack[pi] = idx + 1;
                    progressed = true;
                }
            }
            if !progressed {
                break;
            }
        }
    }

    // Order retained witnesses canonically by stratum_order, then match tier, then verse_id
    retained.sort_by(|(a, _), (b, _)| {
        let tier_rank = |t: &str| match t {
            "exact" => 0u8,
            "similar" => 1u8,
            _ => 2u8,
        };
        a.stratum_order
            .cmp(&b.stratum_order)
            .then_with(|| tier_rank(&a.match_tier).cmp(&tier_rank(&b.match_tier)))
            .then_with(|| b.similarity_score.total_cmp(&a.similarity_score))
            .then_with(|| a.verse_id.cmp(&b.verse_id))
    });

    let total_witnesses = retained.len() as u32;
    let witnesses: Vec<ItfWitness> = retained.iter().map(|(w, _)| w.clone()).collect();

    // Aggregate Mean Slots
    let mut mean_slots: Vec<ItfMeanSlot> = Vec::with_capacity(k);
    let mut stability_sum = 0.0f32;
    for (slot_idx, qn) in query.nodes.iter().enumerate() {
        struct VarAcc {
            lemma: String,
            gloss: String,
            count: u32,
            sim_sum: f32,
            best_kind: String,
            corpora: HashSet<String>,
        }
        let mut var_map: HashMap<String, VarAcc> = HashMap::new();
        let mut present_count = 0u32;

        for w in &witnesses {
            if let Some(ws) = w.slots.get(slot_idx) {
                if !ws.present {
                    continue;
                }
                present_count += 1;
                let entry = var_map
                    .entry(ws.matched_norm.clone())
                    .or_insert_with(|| VarAcc {
                        lemma: ws.matched_lemma.clone(),
                        gloss: ws.matched_gloss.clone(),
                        count: 0,
                        sim_sum: 0.0,
                        best_kind: ws.match_kind.clone(),
                        corpora: HashSet::new(),
                    });
                entry.count += 1;
                entry.sim_sum += ws.similarity;
                if entry.gloss.is_empty() && !ws.matched_gloss.is_empty() {
                    entry.gloss = ws.matched_gloss.clone();
                }
                if ws.match_kind == "exact" {
                    entry.best_kind = "exact".to_string();
                }
                entry.corpora.insert(w.corpus_code.clone());
            }
        }

        let denom = present_count.max(1) as f32;
        let mut variants: Vec<ItfSlotVariant> = var_map
            .into_iter()
            .map(|(norm_lemma, acc)| {
                let mut corpora: Vec<String> = acc.corpora.into_iter().collect();
                corpora.sort();
                ItfSlotVariant {
                    norm_lemma,
                    lemma: acc.lemma,
                    gloss: acc.gloss,
                    count: acc.count,
                    share: (acc.count as f32) / denom,
                    match_kind: acc.best_kind,
                    avg_similarity: acc.sim_sum / (acc.count.max(1) as f32),
                    corpora,
                }
            })
            .collect();

        variants.sort_by(|a, b| {
            b.count
                .cmp(&a.count)
                .then_with(|| b.avg_similarity.total_cmp(&a.avg_similarity))
                .then_with(|| a.norm_lemma.cmp(&b.norm_lemma))
        });

        let unique_variants = variants.len() as u32;
        let mut entropy_bits = 0.0f32;
        if present_count > 0 && unique_variants > 1 {
            for v in &variants {
                if v.share > 0.0 {
                    entropy_bits -= v.share * v.share.log2();
                }
            }
        }
        let stability = if unique_variants <= 1 {
            if present_count == 0 {
                0.0
            } else {
                1.0
            }
        } else {
            let max_h = (unique_variants as f32).log2().max(1e-5);
            (1.0 - (entropy_bits / max_h)).clamp(0.0, 1.0)
        };
        let coverage = if total_witnesses > 0 {
            (present_count as f32) / (total_witnesses as f32)
        } else {
            0.0
        };
        stability_sum += stability;

        let (centroid_norm, centroid_lemma, centroid_gloss) = variants
            .first()
            .map(|v| (v.norm_lemma.clone(), v.lemma.clone(), v.gloss.clone()))
            .unwrap_or_else(|| {
                (
                    clean_query_norms[slot_idx].clone(),
                    qn.lemma.clone(),
                    qn.gloss.clone(),
                )
            });

        mean_slots.push(ItfMeanSlot {
            slot_index: slot_idx,
            query_norm: clean_query_norms[slot_idx].clone(),
            query_lemma: qn.lemma.clone(),
            query_gloss: qn.gloss.clone(),
            kind: qn.kind.clone(),
            centroid_norm,
            centroid_lemma,
            centroid_gloss,
            coverage,
            stability,
            entropy_bits,
            unique_variants,
            variants,
        });
    }

    // Aggregate Mean Edges
    let mut mean_edges: Vec<ItfMeanEdge> = Vec::with_capacity(resolved_edges.len());
    for (e_idx, re) in resolved_edges.iter().enumerate() {
        let mut matched_w = 0u32;
        let mut affirmed_count = 0u32;
        let mut negated_count = 0u32;

        for (w, edge_matches) in &retained {
            if edge_matches.iter().any(|&(ei, _)| ei == e_idx) {
                matched_w += 1;
                if w.verse_negated != re.seed_negated || w.polarity_flipped {
                    negated_count += 1;
                } else {
                    affirmed_count += 1;
                }
            }
        }

        let stability = if total_witnesses > 0 {
            (matched_w as f32) / (total_witnesses as f32)
        } else {
            0.0
        };
        let polarity_flip_rate = if matched_w > 0 {
            (negated_count as f32) / (matched_w as f32)
        } else {
            0.0
        };

        mean_edges.push(ItfMeanEdge {
            source_slot: re.source_slot,
            target_slot: re.target_slot,
            relation: re.relation.clone(),
            role_code: re.role_code.clone(),
            seed_negated: re.seed_negated,
            stability,
            affirmed_count,
            negated_count,
            polarity_flip_rate,
        });
    }

    // Corpus & Stratum breakdowns
    let mut corpus_counts: HashMap<String, (String, u32)> = HashMap::new();
    let mut stratum_counts: HashMap<(u8, String, String), (u32, u32)> = HashMap::new();
    let mut exact_count = 0u32;
    let mut similar_count = 0u32;
    let mut partial_count = 0u32;
    let mut polarity_flip_count = 0u32;

    for w in &witnesses {
        match w.match_tier.as_str() {
            "exact" => exact_count += 1,
            "similar" => similar_count += 1,
            _ => partial_count += 1,
        }
        if w.polarity_flipped {
            polarity_flip_count += 1;
        }
        let ce = corpus_counts
            .entry(w.corpus_code.clone())
            .or_insert_with(|| (w.corpus_label.clone(), 0));
        ce.1 += 1;

        let se = stratum_counts
            .entry((w.stratum_order, w.stratum.clone(), w.corpus_code.clone()))
            .or_insert((0, 0));
        se.0 += 1;
        if w.polarity_flipped {
            se.1 += 1;
        }
    }

    let mut corpus_breakdown: Vec<ItfCorpusCount> = corpus_counts
        .into_iter()
        .map(|(corpus_code, (corpus_label, count))| ItfCorpusCount {
            corpus_code,
            corpus_label,
            count,
        })
        .collect();
    corpus_breakdown.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.corpus_code.cmp(&b.corpus_code)));

    let mut stratum_breakdown: Vec<ItfStratumCount> = stratum_counts
        .into_iter()
        .map(|((stratum_order, stratum, corpus_code), (count, flipped_count))| ItfStratumCount {
            stratum,
            stratum_order,
            corpus_code,
            count,
            flipped_count,
        })
        .collect();
    stratum_breakdown.sort_by(|a, b| {
        a.stratum_order
            .cmp(&b.stratum_order)
            .then_with(|| a.stratum.cmp(&b.stratum))
    });

    let mean_lexical_stability = if mean_slots.is_empty() {
        0.0
    } else {
        stability_sum / (mean_slots.len() as f32)
    };
    let heteroglossia_index = if total_witnesses > 0 {
        (polarity_flip_count as f32) / (total_witnesses as f32)
    } else {
        0.0
    };
    let intertextual_spread = stratum_breakdown.len() as u32;

    ItfAnalysis {
        anchor_version,
        language,
        corpora_searched,
        total_witnesses,
        exact_count,
        similar_count,
        partial_count,
        polarity_flip_count,
        mean_lexical_stability,
        heteroglossia_index,
        intertextual_spread,
        mean_slots,
        mean_edges,
        corpus_breakdown,
        stratum_breakdown,
        witnesses,
    }
}
