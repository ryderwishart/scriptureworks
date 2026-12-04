use std::collections::HashMap;
use serde::{Deserialize, Serialize};

use crate::canon::book_name;
use crate::pack::{LexiconEntry, LexiconPack, TextPack};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UseOccurrence {
    pub verse_id: u32,
    pub reference: String,
    pub surface: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FormStat {
    pub surface: String,
    pub morph_code: String,
    pub morph_human: String,
    pub count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LexiconResult {
    pub lexicon_code: String,
    pub lexicon_title: String,
    pub entries: Vec<LexiconEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenAnalysis {
    pub pack_code: String,
    pub token_id: u32,
    pub verse_id: u32,
    pub reference: String,
    pub book_name: String,
    pub surface: String,
    pub lemma: String,
    pub norm_lemma: String,
    pub strong: String,
    pub morph_code: String,
    pub morph_human: String,
    pub gloss: String,
    pub domain: String,
    pub syntax_role: String,
    // BW9 "Use" tab stats
    pub book_lemma_count: u32,
    pub corpus_lemma_count: u32,
    pub book_form_count: u32,
    pub corpus_form_count: u32,
    pub book_occurrences: Vec<UseOccurrence>,
    pub corpus_occurrences: Vec<UseOccurrence>,
    pub exact_form_occurrences: Vec<UseOccurrence>,
    // BW9 "Forms" tab
    pub forms: Vec<FormStat>,
    // BW9 "Stats" tab (book_id -> count)
    pub book_distribution: Vec<(u8, u32)>,
    // BW9 "Word" tab
    pub lexicons: Vec<LexiconResult>,
}

pub fn inspect_token(
    pack: &TextPack,
    token_id: u32,
    lexicons: &[&LexiconPack],
    max_occurrences: usize,
) -> Option<TokenAnalysis> {
    let tid = token_id as usize;
    if tid >= pack.data.surface_ids.len() {
        return None;
    }

    let vidx = pack.data.token_verse_idx[tid] as usize;
    let vid = pack.data.verses[vidx].verse_id;
    let cur_book = vid.book();

    let surface = pack.s(pack.data.surface_ids[tid]).to_string();
    let norm_id = pack.data.norm_ids[tid];
    let lemma = pack.s(pack.data.lemma_ids[tid]).to_string();
    let norm_lemma_id = pack.data.norm_lemma_ids[tid];
    let norm_lemma = pack.s(norm_lemma_id).to_string();
    let strong = pack.s(pack.data.strong_ids[tid]).to_string();
    let morph_code = pack.s(pack.data.morph_code_ids[tid]).to_string();
    let morph_human = pack.morph_bits(token_id).format_human();
    let gloss = pack.s(pack.data.gloss_ids[tid]).to_string();
    let domain = pack.s(pack.data.domain_ids[tid]).to_string();
    let syntax_role = pack.s(pack.data.syntax_role_ids[tid]).to_string();

    // Determine primary lookup group (lemma for morph texts, surface for plain English texts)
    let lemma_toks: &[u32] = if norm_lemma_id != 0 {
        pack.lemma_tokens.get(&norm_lemma_id).map(|v| v.as_slice()).unwrap_or(&[])
    } else {
        pack.norm_tokens.get(&norm_id).map(|v| v.as_slice()).unwrap_or(&[])
    };
    let form_toks: &[u32] = pack.norm_tokens.get(&norm_id).map(|v| v.as_slice()).unwrap_or(&[]);

    let corpus_lemma_count = lemma_toks.len() as u32;
    let corpus_form_count = form_toks.len() as u32;

    let mut book_lemma_count: u32 = 0;
    let mut book_form_count: u32 = 0;
    let mut book_occurrences = Vec::new();
    let mut corpus_occurrences = Vec::new();
    let mut exact_form_occurrences = Vec::new();
    let mut book_dist: HashMap<u8, u32> = HashMap::new();
    let is_heb = matches!(pack.data.manifest.language.as_str(), "heb" | "hbo" | "arc" | "hebrew");
    let mut form_counts: HashMap<(String, u32), (u32, u64)> = HashMap::new();

    for &t in lemma_toks {
        let tvidx = pack.data.token_verse_idx[t as usize] as usize;
        let tvid = pack.data.verses[tvidx].verse_id;
        *book_dist.entry(tvid.book()).or_default() += 1;

        let s_id = pack.data.surface_ids[t as usize];
        let mc_id = pack.data.morph_code_ids[t as usize];
        let raw_surf = pack.s(s_id);
        let display_surf = if is_heb {
            crate::normalize::strip_hebrew_cantillation(raw_surf)
        } else {
            raw_surf.to_string()
        };
        let entry = form_counts
            .entry((display_surf, mc_id))
            .or_insert((0, pack.data.morph_bits[t as usize]));
        entry.0 += 1;

        if tvid.book() == cur_book {
            book_lemma_count += 1;
            if book_occurrences.len() < max_occurrences {
                book_occurrences.push(UseOccurrence {
                    verse_id: tvid.raw(),
                    reference: tvid.format_short(),
                    surface: pack.s(s_id).to_string(),
                    snippet: pack.verse_text(tvid).unwrap_or_default(),
                });
            }
        }
        if corpus_occurrences.len() < max_occurrences {
            corpus_occurrences.push(UseOccurrence {
                verse_id: tvid.raw(),
                reference: tvid.format_short(),
                surface: pack.s(s_id).to_string(),
                snippet: pack.verse_text(tvid).unwrap_or_default(),
            });
        }
    }

    for &t in form_toks {
        let tvidx = pack.data.token_verse_idx[t as usize] as usize;
        let tvid = pack.data.verses[tvidx].verse_id;
        if tvid.book() == cur_book {
            book_form_count += 1;
        }
        if exact_form_occurrences.len() < max_occurrences {
            exact_form_occurrences.push(UseOccurrence {
                verse_id: tvid.raw(),
                reference: tvid.format_short(),
                surface: pack.s(pack.data.surface_ids[t as usize]).to_string(),
                snippet: pack.verse_text(tvid).unwrap_or_default(),
            });
        }
    }

    let mut forms: Vec<FormStat> = form_counts
        .into_iter()
        .map(|((surf, mc_id), (count, mbits))| FormStat {
            surface: surf,
            morph_code: pack.s(mc_id).to_string(),
            morph_human: crate::morph::MorphBits(mbits).format_human(),
            count,
        })
        .collect();
    forms.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.surface.cmp(&b.surface)));
    forms.truncate(60);

    let mut book_distribution: Vec<(u8, u32)> = book_dist.into_iter().collect();
    book_distribution.sort_by_key(|&(b, _)| b);

    // Lexicon lookups
    let mut lex_results = Vec::new();
    for lex in lexicons {
        let entries: Vec<LexiconEntry> = lex.lookup(&norm_lemma, &strong).into_iter().cloned().collect();
        if !entries.is_empty() {
            lex_results.push(LexiconResult {
                lexicon_code: lex.data.manifest.code.clone(),
                lexicon_title: lex.data.manifest.title.clone(),
                entries,
            });
        }
    }

    Some(TokenAnalysis {
        pack_code: pack.data.manifest.code.clone(),
        token_id,
        verse_id: vid.raw(),
        reference: vid.format_short(),
        book_name: book_name(cur_book).unwrap_or("Unknown").to_string(),
        surface,
        lemma,
        norm_lemma,
        strong,
        morph_code,
        morph_human,
        gloss,
        domain,
        syntax_role,
        book_lemma_count,
        corpus_lemma_count,
        book_form_count,
        corpus_form_count,
        book_occurrences,
        corpus_occurrences,
        exact_form_occurrences,
        forms,
        book_distribution,
        lexicons: lex_results,
    })
}

/// Word-level diff span for BW9's Instant Difference Highlighting.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiffSpan {
    pub text: String,
    pub changed: bool,
}

// =============================================================================
// Corpus-Driven SFL & Monosemic Lexical Profile (Barr / Porter / Wishart)
// Empirical, synchronic, bottom-up alternative to TDNT's root-fallacy entries
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegisterStat {
    pub register: String,
    pub count: u32,
    pub total_tokens: u32,
    pub per_10k: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollocateStat {
    pub lemma: String,
    pub norm_lemma: String,
    pub gloss: String,
    pub co_count: u32,
    pub corpus_count: u32,
    pub pmi: f32,
    pub position_bias: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemChoiceStat {
    pub label: String,
    pub count: u32,
    pub pct: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrammarSystemProfile {
    pub system_name: String,
    pub choices: Vec<SystemChoiceStat>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlossModulationStat {
    pub gloss: String,
    pub count: u32,
    pub pct: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LexicalFieldMember {
    pub lemma: String,
    pub norm_lemma: String,
    pub gloss: String,
    pub corpus_count: u32,
    pub is_current: bool,
    pub markedness: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CorpusLexicalProfile {
    pub pack_code: String,
    pub language: String,
    pub lemma: String,
    pub norm_lemma: String,
    pub strong: String,
    pub corpus_count: u32,
    pub corpus_total_tokens: u32,
    pub per_10k: f32,
    pub freq_rank: u32,
    pub unique_lemmas: u32,
    pub markedness_tier: String,
    pub semantic_domain: String,
    pub registers: Vec<RegisterStat>,
    pub collocates: Vec<CollocateStat>,
    pub grammar_systems: Vec<GrammarSystemProfile>,
    pub gloss_modulations: Vec<GlossModulationStat>,
    pub lexical_field: Vec<LexicalFieldMember>,
}

fn nt_register(book: u8) -> &'static str {
    match book {
        40..=42 => "Synoptic Gospels",
        43 => "Johannine Gospel",
        44 => "Acts (Narrative)",
        45..=57 => "Pauline Epistles",
        58..=65 => "General Epistles",
        66 => "Revelation (Apocalyptic)",
        _ => "Other",
    }
}

fn ot_register(book: u8) -> &'static str {
    match book {
        1..=5 => "Torah (Pentateuch)",
        6..=17 => "Historical Narrative",
        18..=22 => "Wisdom & Poetry",
        23..=27 => "Major Prophets",
        28..=39 => "Minor Prophets",
        _ => "Other",
    }
}

fn is_stop_pos(pos: u64) -> bool {
    use crate::morph::*;
    matches!(pos, POS_DET | POS_CONJ | POS_PREP | POS_PART | POS_PRON | POS_SUFFIX)
}

fn round2(v: f32) -> f32 {
    (v * 100.0).round() / 100.0
}

fn round1(v: f32) -> f32 {
    (v * 10.0).round() / 10.0
}

fn build_system(name: &str, counts: Vec<(&str, u32)>) -> Option<GrammarSystemProfile> {
    let total: u32 = counts.iter().map(|(_, c)| *c).sum();
    if total == 0 {
        return None;
    }
    let mut items: Vec<SystemChoiceStat> = counts
        .into_iter()
        .filter(|(_, c)| *c > 0)
        .map(|(label, count)| SystemChoiceStat {
            label: label.to_string(),
            count,
            pct: round1((count as f32 / total as f32) * 100.0),
        })
        .collect();
    items.sort_by(|a, b| b.count.cmp(&a.count));
    Some(GrammarSystemProfile {
        system_name: name.to_string(),
        choices: items,
    })
}

/// Computes an empirical, bottom-up SFL + Monosemic Lexical Profile directly from the loaded corpus.
pub fn compute_lexical_profile(
    pack: &TextPack,
    token_id: u32,
    lexicons: &[&LexiconPack],
) -> Option<CorpusLexicalProfile> {
    use crate::morph::*;
    let tid = token_id as usize;
    if tid >= pack.data.surface_ids.len() {
        return None;
    }

    let lemma = pack.s(pack.data.lemma_ids[tid]).to_string();
    let norm_lemma_id = pack.data.norm_lemma_ids[tid];
    let norm_lemma = pack.s(norm_lemma_id).to_string();
    let strong = pack.s(pack.data.strong_ids[tid]).to_string();
    let domain = pack.s(pack.data.domain_ids[tid]).to_string();
    let lang = pack.data.manifest.language.clone();
    let is_heb = matches!(lang.as_str(), "heb" | "hbo" | "arc" | "hebrew");
    let is_ot = is_heb || pack.data.manifest.code.eq_ignore_ascii_case("LXX");

    let lemma_toks: &[u32] = if norm_lemma_id != 0 {
        pack.lemma_tokens.get(&norm_lemma_id).map(|v| v.as_slice()).unwrap_or(&[])
    } else {
        pack.norm_tokens
            .get(&pack.data.norm_ids[tid])
            .map(|v| v.as_slice())
            .unwrap_or(&[])
    };

    let corpus_count = lemma_toks.len() as u32;
    let corpus_total_tokens = pack.data.surface_ids.len().max(1) as u32;
    let per_10k = round2((corpus_count as f32 / corpus_total_tokens as f32) * 10_000.0);

    // Frequency rank & Givón distributional markedness
    let unique_lemmas = pack.lemma_tokens.len().max(1) as u32;
    let mut higher_count: u32 = 0;
    for v in pack.lemma_tokens.values() {
        if (v.len() as u32) > corpus_count {
            higher_count += 1;
        }
    }
    let freq_rank = higher_count + 1;
    let markedness_tier = if corpus_count <= 1 {
        "Hapax Legomenon (Highly Marked)".to_string()
    } else if corpus_count <= 5 {
        "Rare / Marked Hyponym (≤5×)".to_string()
    } else if freq_rank <= 150 {
        "Unmarked / High-Frequency Core".to_string()
    } else if freq_rank <= 600 {
        "Mid-Frequency General Lexeme".to_string()
    } else {
        "Specialized / Domain-Marked Lexeme".to_string()
    };

    // 1. Register / Sub-Corpus Density (Porter & Wishart Register Variation)
    let reg_order: &[&str] = if is_ot {
        &[
            "Torah (Pentateuch)",
            "Historical Narrative",
            "Wisdom & Poetry",
            "Major Prophets",
            "Minor Prophets",
        ]
    } else {
        &[
            "Synoptic Gospels",
            "Johannine Gospel",
            "Acts (Narrative)",
            "Pauline Epistles",
            "General Epistles",
            "Revelation (Apocalyptic)",
        ]
    };

    let mut reg_totals: HashMap<&str, u32> = HashMap::new();
    for span in &pack.data.verses {
        let reg = if is_ot {
            ot_register(span.verse_id.book())
        } else {
            nt_register(span.verse_id.book())
        };
        *reg_totals.entry(reg).or_default() += span.token_len as u32;
    }

    let mut reg_hits: HashMap<&str, u32> = HashMap::new();
    // 2. Lexicogrammatical System Counters (SFL / Porter Verbal Aspect / Binyan / Case / Syntax)
    let mut aspect_perfective: u32 = 0;
    let mut aspect_imperfective: u32 = 0;
    let mut aspect_stative: u32 = 0;
    let mut aspect_future: u32 = 0;

    let mut voice_act: u32 = 0;
    let mut voice_mid: u32 = 0;
    let mut voice_pass: u32 = 0;
    let mut voice_midpass: u32 = 0;

    let mut mood_ind: u32 = 0;
    let mut mood_ptcp: u32 = 0;
    let mut mood_inf: u32 = 0;
    let mut mood_subj: u32 = 0;
    let mut mood_impv: u32 = 0;
    let mut mood_opt: u32 = 0;

    let mut case_nom: u32 = 0;
    let mut case_gen: u32 = 0;
    let mut case_dat: u32 = 0;
    let mut case_acc: u32 = 0;
    let mut case_voc: u32 = 0;

    let mut stem_counts: HashMap<&str, u32> = HashMap::new();
    let mut heb_conj_counts: HashMap<&str, u32> = HashMap::new();
    let mut syntax_counts: HashMap<String, u32> = HashMap::new();
    let mut gloss_counts: HashMap<String, u32> = HashMap::new();

    // 3. Co-text Collocation Window (±4 tokens inside same verse)
    // Cap collocation scan for ultra-high-frequency function words to keep runtime < 1ms
    let coll_step = if lemma_toks.len() > 1600 {
        lemma_toks.len() / 1600
    } else {
        1
    };
    let mut colloc_map: HashMap<u32, (u32, u32, u32)> = HashMap::new(); // norm_lemma_id -> (total, before, after)
    let mut scanned_for_colloc: u32 = 0;

    for (idx, &t) in lemma_toks.iter().enumerate() {
        let tu = t as usize;
        let tvidx = pack.data.token_verse_idx[tu] as usize;
        let span = pack.data.verses[tvidx];
        let reg = if is_ot {
            ot_register(span.verse_id.book())
        } else {
            nt_register(span.verse_id.book())
        };
        *reg_hits.entry(reg).or_default() += 1;

        let mb = pack.morph_bits(t);
        let tense = (mb.0 & MASK_TENSE) >> SHIFT_TENSE;
        let voice = (mb.0 & MASK_VOICE) >> SHIFT_VOICE;
        let mood = (mb.0 & MASK_MOOD) >> SHIFT_MOOD;
        let case_v = (mb.0 & MASK_CASE) >> SHIFT_CASE;

        if !is_heb {
            match tense {
                TENSE_AOR => aspect_perfective += 1,
                TENSE_PRES | TENSE_IMPF => aspect_imperfective += 1,
                TENSE_PERF | TENSE_PLUP => aspect_stative += 1,
                TENSE_FUT => aspect_future += 1,
                _ => {}
            }
            match voice {
                VOICE_ACT => voice_act += 1,
                VOICE_MID => voice_mid += 1,
                VOICE_PASS => voice_pass += 1,
                VOICE_MIDPASS => voice_midpass += 1,
                _ => {}
            }
            match mood {
                MOOD_IND => mood_ind += 1,
                MOOD_PTCP => mood_ptcp += 1,
                MOOD_INF => mood_inf += 1,
                MOOD_SUBJ => mood_subj += 1,
                MOOD_IMPV => mood_impv += 1,
                MOOD_OPT => mood_opt += 1,
                _ => {}
            }
            match case_v {
                CASE_NOM => case_nom += 1,
                CASE_GEN => case_gen += 1,
                CASE_DAT => case_dat += 1,
                CASE_ACC => case_acc += 1,
                CASE_VOC => case_voc += 1,
                _ => {}
            }
        } else {
            let stem_name = match voice {
                STEM_QAL => Some("Qal"),
                STEM_NIPHAL => Some("Niphal"),
                STEM_PIEL => Some("Piel"),
                STEM_PUAL => Some("Pual"),
                STEM_HIPHIL => Some("Hiphil"),
                STEM_HOPHAL => Some("Hophal"),
                STEM_HITHPAEL => Some("Hithpael"),
                STEM_POLEL => Some("Polel"),
                STEM_PEAL => Some("Peal (Aram.)"),
                STEM_PAEL => Some("Pael (Aram.)"),
                STEM_HAPHEL => Some("Haphel (Aram.)"),
                STEM_ITHPEEL => Some("Ithpeel (Aram.)"),
                _ => None,
            };
            if let Some(sn) = stem_name {
                *stem_counts.entry(sn).or_default() += 1;
            }
            let conj_name = match tense {
                TENSE_QATAL => Some("Qatal (Perfect)"),
                TENSE_YIQTOL => Some("Yiqtol (Imperfect)"),
                TENSE_WAYYIQTOL => Some("Wayyiqtol (Narrative)"),
                TENSE_WEQATAL => Some("Weqatal"),
                TENSE_HEB_IMPV => Some("Imperative"),
                TENSE_INF_ABS => Some("Infinitive Absolute"),
                TENSE_INF_CONST => Some("Infinitive Construct"),
                TENSE_HEB_PTCP => Some("Participle (Active)"),
                TENSE_HEB_PTCP_PASS => Some("Participle (Passive)"),
                _ => None,
            };
            if let Some(cn) = conj_name {
                *heb_conj_counts.entry(cn).or_default() += 1;
            }
        }

        let syn = pack.s(pack.data.syntax_role_ids[tu]).trim();
        if !syn.is_empty() {
            *syntax_counts.entry(syn.to_string()).or_default() += 1;
        }
        let gl = pack.s(pack.data.gloss_ids[tu]).trim();
        if !gl.is_empty() {
            *gloss_counts.entry(gl.to_string()).or_default() += 1;
        }

        // Collocation ±4 token window
        if idx % coll_step == 0 {
            scanned_for_colloc += 1;
            let v_start = span.token_start;
            let v_end = span.token_start + span.token_len as u32;
            let win_start = t.saturating_sub(4).max(v_start);
            let win_end = (t + 5).min(v_end);
            for nt in win_start..win_end {
                if nt == t {
                    continue;
                }
                let ntu = nt as usize;
                let n_nlid = pack.data.norm_lemma_ids[ntu];
                if n_nlid == 0 || n_nlid == norm_lemma_id {
                    continue;
                }
                let npos = pack.morph_bits(nt).pos();
                if is_stop_pos(npos) {
                    continue;
                }
                let entry = colloc_map.entry(n_nlid).or_insert((0, 0, 0));
                entry.0 += 1;
                if nt < t {
                    entry.1 += 1;
                } else {
                    entry.2 += 1;
                }
            }
        }
    }

    let registers: Vec<RegisterStat> = reg_order
        .iter()
        .filter_map(|&r| {
            let tot = *reg_totals.get(r).unwrap_or(&0);
            if tot == 0 {
                return None;
            }
            let cnt = *reg_hits.get(r).unwrap_or(&0);
            Some(RegisterStat {
                register: r.to_string(),
                count: cnt,
                total_tokens: tot,
                per_10k: round2((cnt as f32 / tot as f32) * 10_000.0),
            })
        })
        .collect();

    // Score collocates via PMI = log2( P(x,y) / (P(x)*P(y)) ) with min co-count >= 2 (or >=1 for rare lemmas)
    let min_co = if scanned_for_colloc >= 6 { 2 } else { 1 };
    let n_total = corpus_total_tokens as f32;
    let p_target = (scanned_for_colloc.max(1) as f32) / n_total;
    let mut collocates: Vec<CollocateStat> = colloc_map
        .into_iter()
        .filter(|(_, (co, _, _))| *co >= min_co)
        .filter_map(|(n_nlid, (co, before, after))| {
            let tok_list = pack.lemma_tokens.get(&n_nlid)?;
            let c_freq = tok_list.len() as u32;
            if c_freq == 0 {
                return None;
            }
            let sample_tok = tok_list[0] as usize;
            let c_lemma = pack.s(pack.data.lemma_ids[sample_tok]).to_string();
            let c_norm = pack.s(n_nlid).to_string();
            let c_gloss = pack.s(pack.data.gloss_ids[sample_tok]).to_string();
            // Window size ~ 8 positions per occurrence
            let p_joint = (co as f32) / (n_total * 8.0);
            let p_other = (c_freq as f32) / n_total;
            let pmi = (p_joint / (p_target * p_other).max(1e-12)).log2();
            let position_bias = if before > after.saturating_mul(2) {
                "before".to_string()
            } else if after > before.saturating_mul(2) {
                "after".to_string()
            } else {
                "balanced".to_string()
            };
            Some(CollocateStat {
                lemma: c_lemma,
                norm_lemma: c_norm,
                gloss: c_gloss,
                co_count: co,
                corpus_count: c_freq,
                pmi: round2(pmi),
                position_bias,
            })
        })
        .collect();
    // Rank by PMI * ln(co_count + 1) (salience-weighted PMI — classic corpus lexicography!)
    collocates.sort_by(|a, b| {
        let sa = a.pmi * ((a.co_count as f32) + 1.0).ln();
        let sb = b.pmi * ((b.co_count as f32) + 1.0).ln();
        sb.partial_cmp(&sa).unwrap_or(std::cmp::Ordering::Equal)
    });
    collocates.truncate(14);

    // Build Grammar Systems
    let mut grammar_systems = Vec::new();
    if !is_heb {
        if let Some(sys) = build_system(
            "Verbal Aspect (Porter SFL)",
            vec![
                ("Perfective (Aorist)", aspect_perfective),
                ("Imperfective (Pres / Impf)", aspect_imperfective),
                ("Stative (Perf / Plup)", aspect_stative),
                ("Expectation (Future)", aspect_future),
            ],
        ) {
            grammar_systems.push(sys);
        }
        if let Some(sys) = build_system(
            "Voice / Causality",
            vec![
                ("Active", voice_act),
                ("Middle", voice_mid),
                ("Passive", voice_pass),
                ("Middle / Passive", voice_midpass),
            ],
        ) {
            grammar_systems.push(sys);
        }
        if let Some(sys) = build_system(
            "Mood / Attitude",
            vec![
                ("Indicative (Assertion)", mood_ind),
                ("Participle", mood_ptcp),
                ("Infinitive", mood_inf),
                ("Subjunctive (Projection)", mood_subj),
                ("Imperative (Direction)", mood_impv),
                ("Optative", mood_opt),
            ],
        ) {
            grammar_systems.push(sys);
        }
        if let Some(sys) = build_system(
            "Nominal Case System",
            vec![
                ("Nominative", case_nom),
                ("Genitive (Restriction)", case_gen),
                ("Dative (Relation)", case_dat),
                ("Accusative (Orientation)", case_acc),
                ("Vocative", case_voc),
            ],
        ) {
            grammar_systems.push(sys);
        }
    } else {
        let stems_vec: Vec<(&str, u32)> = stem_counts.into_iter().collect();
        if let Some(sys) = build_system("Hebrew Binyan (Verbal Stem)", stems_vec) {
            grammar_systems.push(sys);
        }
        let conj_vec: Vec<(&str, u32)> = heb_conj_counts.into_iter().collect();
        if let Some(sys) = build_system("Hebrew Verbal Conjugation", conj_vec) {
            grammar_systems.push(sys);
        }
    }
    if !syntax_counts.is_empty() {
        let total_syn: u32 = syntax_counts.values().sum();
        let mut choices: Vec<SystemChoiceStat> = syntax_counts
            .into_iter()
            .map(|(label, count)| SystemChoiceStat {
                label,
                count,
                pct: round1((count as f32 / total_syn.max(1) as f32) * 100.0),
            })
            .collect();
        choices.sort_by(|a, b| b.count.cmp(&a.count));
        choices.truncate(8);
        grammar_systems.push(GrammarSystemProfile {
            system_name: "Syntactic Function (MACULA Clause Role)".to_string(),
            choices,
        });
    }

    // 4. Contextual Gloss Modulation Spectrum (Monosemy vs. Pragmatic Modulation)
    let total_glosses: u32 = gloss_counts.values().sum();
    let mut gloss_modulations: Vec<GlossModulationStat> = gloss_counts
        .into_iter()
        .map(|(gloss, count)| GlossModulationStat {
            gloss,
            count,
            pct: round1((count as f32 / total_glosses.max(1) as f32) * 100.0),
        })
        .collect();
    gloss_modulations.sort_by(|a, b| b.count.cmp(&a.count));
    gloss_modulations.truncate(16);

    // 5. Intralinguistic Lexical Field (Ruhl / Givón / Wishart — Frequency-Ordered Hierarchy!)
    let mut resolved_domain = domain.clone();
    let mut field_members: Vec<LexicalFieldMember> = Vec::new();
    let mut seen_norm: std::collections::HashSet<String> = std::collections::HashSet::new();

    // Prefer UBS semantic dictionaries for domain membership
    for lex in lexicons {
        if !lex.data.manifest.code.starts_with("UBS") {
            continue;
        }
        let my_entries = lex.lookup(&norm_lemma, &strong);
        if resolved_domain.is_empty() {
            if let Some(d) = my_entries
                .iter()
                .flat_map(|e| e.senses.iter())
                .map(|s| s.domain.as_str())
                .find(|d| !d.is_empty())
            {
                resolved_domain = d.to_string();
            }
        }
        // Gather co-domain entries from UBS
        let domain_keys: Vec<String> = my_entries
            .iter()
            .flat_map(|e| e.senses.iter())
            .map(|s| s.domain.clone())
            .filter(|d| !d.is_empty())
            .collect();
        let target_key = domain_keys.first().cloned().or_else(|| {
            if !resolved_domain.is_empty() {
                lex.by_domain
                    .keys()
                    .find(|k| k.contains(&resolved_domain) || resolved_domain.contains(k.as_str()))
                    .cloned()
            } else {
                None
            }
        });
        if let Some(dk) = target_key {
            if resolved_domain.is_empty() || resolved_domain.len() < dk.len() {
                resolved_domain = dk.clone();
            }
            if let Some(idxs) = lex.by_domain.get(&dk) {
                for &ei in idxs {
                    let entry = &lex.data.entries[ei];
                    if !seen_norm.insert(entry.norm_headword.clone()) {
                        continue;
                    }
                    // Look up exact corpus frequency in current TextPack!
                    let c_count = pack
                        .lemma_tokens
                        .iter()
                        .find(|(&lid, _)| pack.s(lid) == entry.norm_headword)
                        .map(|(_, v)| v.len() as u32)
                        .unwrap_or(0);
                    if c_count == 0 && entry.norm_headword != norm_lemma {
                        continue;
                    }
                    field_members.push(LexicalFieldMember {
                        lemma: entry.headword.clone(),
                        norm_lemma: entry.norm_headword.clone(),
                        gloss: entry.summary.clone(),
                        corpus_count: c_count,
                        is_current: entry.norm_headword == norm_lemma,
                        markedness: String::new(),
                    });
                }
            }
        }
    }

    field_members.sort_by(|a, b| b.corpus_count.cmp(&a.corpus_count));
    field_members.truncate(18);
    let max_field_freq = field_members.first().map(|m| m.corpus_count).unwrap_or(1).max(1);
    for (i, m) in field_members.iter_mut().enumerate() {
        let ratio = m.corpus_count as f32 / max_field_freq as f32;
        m.markedness = if i == 0 || ratio >= 0.45 {
            "Superordinate / Unmarked".to_string()
        } else if ratio >= 0.12 {
            "Mid-Tier".to_string()
        } else {
            "Marked Hyponym".to_string()
        };
    }

    Some(CorpusLexicalProfile {
        pack_code: pack.data.manifest.code.clone(),
        language: lang,
        lemma,
        norm_lemma,
        strong,
        corpus_count,
        corpus_total_tokens,
        per_10k,
        freq_rank,
        unique_lemmas,
        markedness_tier,
        semantic_domain: resolved_domain,
        registers,
        collocates,
        grammar_systems,
        gloss_modulations,
        lexical_field: field_members,
    })
}

/// Computes an ultrafast LCS word-level diff between `base` and `target` verse text.
/// Returns spans of `target` marking which words differ from `base`.
pub fn diff_verse_words(base: &str, target: &str) -> Vec<DiffSpan> {
    let a: Vec<&str> = base.split_whitespace().collect();
    let b: Vec<&str> = target.split_whitespace().collect();
    let a_norm: Vec<String> = a.iter().map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()).collect();
    let b_norm: Vec<String> = b.iter().map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()).collect();

    let n = a_norm.len();
    let m = b_norm.len();
    let mut dp = vec![vec![0u16; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            if a_norm[i] == b_norm[j] {
                dp[i][j] = dp[i + 1][j + 1] + 1;
            } else {
                dp[i][j] = dp[i + 1][j].max(dp[i][j + 1]);
            }
        }
    }

    let mut matched_b = vec![false; m];
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if a_norm[i] == b_norm[j] {
            matched_b[j] = true;
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }

    let mut spans: Vec<DiffSpan> = Vec::with_capacity(m);
    for (idx, word) in b.iter().enumerate() {
        let changed = !matched_b[idx];
        if let Some(last) = spans.last_mut() {
            if last.changed == changed {
                last.text.push(' ');
                last.text.push_str(word);
                continue;
            }
        }
        spans.push(DiffSpan {
            text: (*word).to_string(),
            changed,
        });
    }
    spans
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_diff_verse_words() {
        let spans = diff_verse_words(
            "For God so loved the world that He gave His one and only Son",
            "For God so loved the world, that he gave his only begotten Son",
        );
        assert!(spans.iter().any(|s| s.changed && s.text.contains("begotten")));
        assert!(spans.iter().any(|s| !s.changed && s.text.contains("For God so loved")));
    }
}
