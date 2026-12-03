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
