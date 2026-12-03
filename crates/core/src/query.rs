use std::collections::HashMap;
use roaring::RoaringBitmap;
use serde::{Deserialize, Serialize};

use crate::canon::{parse_book, parse_reference, VerseId};
use crate::morph::compile_morph_pattern;
use crate::normalize::{normalize_for_search, phonetic_to_greek, phonetic_to_hebrew, wildcard_match};
use crate::pack::TextPack;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum CommandAction {
    Navigate { verse_id: VerseId },
    SwitchVersion { code: String },
    DisplayAdd { code: String },
    DisplayRemove { code: String },
    DisplayClear,
    SetLimit { range_label: String, books: Vec<u8> },
    ClearLimit,
    Search(SearchQuery),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum QueryMode {
    And,
    Or,
    Phrase,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TermSpec {
    pub raw: String,
    pub negated: bool,
    pub word_pattern: Option<String>,
    pub morph_pattern: Option<String>,
    pub is_aramaic_morph: bool,
    pub strong_code: Option<String>,
    pub exact_surface: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SearchQuery {
    pub raw: String,
    pub mode: QueryMode,
    pub terms: Vec<TermSpec>,
    pub verse_proximity: Option<u16>,
    pub word_proximity: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub verse_id: u32,
    pub reference: String,
    pub matched_token_ids: Vec<u32>,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub query: String,
    pub version_code: String,
    pub total_verses: u32,
    pub total_hits: u32,
    pub hits: Vec<SearchHit>,
    pub book_counts: Vec<(u8, u32)>,
}

/// Parses BibleWorks 9 Command Line input into a structured `CommandAction`.
pub fn parse_command_line(input: &str, known_versions: &[String]) -> Result<CommandAction, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err("Empty command".into());
    }

    // 1. Search operators: '.', '/', '\''
    let first = trimmed.chars().next().unwrap();
    if matches!(first, '.' | '/' | '\'') {
        let mode = match first {
            '.' => QueryMode::And,
            '/' => QueryMode::Or,
            '\'' => QueryMode::Phrase,
            _ => unreachable!(),
        };
        let rest = trimmed[first.len_utf8()..].trim();
        return Ok(CommandAction::Search(parse_search_body(trimmed, mode, rest)?));
    }

    // 2. Display commands: `dc`, `d <ver>`, `d -<ver>`
    let lower = trimmed.to_ascii_lowercase();
    if lower == "dc" || lower == "d c" {
        return Ok(CommandAction::DisplayClear);
    }
    if let Some(arg) = lower.strip_prefix("d ") {
        let arg = arg.trim();
        if let Some(rem) = arg.strip_prefix('-') {
            return Ok(CommandAction::DisplayRemove { code: rem.trim().to_ascii_uppercase() });
        } else if !arg.is_empty() {
            return Ok(CommandAction::DisplayAdd { code: arg.to_ascii_uppercase() });
        }
    }

    // 3. Search limits: `l`, `l rom`, `l mat-jhn`, `l ot`, `l nt`
    if lower == "l" {
        return Ok(CommandAction::ClearLimit);
    }
    if let Some(arg) = lower.strip_prefix("l ") {
        let arg = arg.trim();
        let books = parse_book_range(arg)?;
        return Ok(CommandAction::SetLimit {
            range_label: arg.to_ascii_uppercase(),
            books,
        });
    }

    // 4. Version code switch (exact match against loaded versions)
    if known_versions.iter().any(|v| v.eq_ignore_ascii_case(trimmed)) {
        return Ok(CommandAction::SwitchVersion {
            code: trimmed.to_ascii_uppercase(),
        });
    }

    // 5. Verse reference navigation
    if let Some(vid) = parse_reference(trimmed) {
        return Ok(CommandAction::Navigate { verse_id: vid });
    }

    // 6. Fallback: treat bare input as an AND search (ergonomic modern fallback!)
    Ok(CommandAction::Search(parse_search_body(trimmed, QueryMode::And, trimmed)?))
}

fn parse_book_range(spec: &str) -> Result<Vec<u8>, String> {
    let s = spec.trim().to_ascii_lowercase();
    if s == "ot" {
        return Ok((1..=39).collect());
    }
    if s == "nt" {
        return Ok((40..=66).collect());
    }
    if s == "gospels" {
        return Ok((40..=43).collect());
    }
    if s == "paul" {
        return Ok((45..=57).collect());
    }
    if s == "pentateuch" || s == "torah" {
        return Ok((1..=5).collect());
    }
    let mut books = Vec::new();
    for part in s.split(',') {
        let part = part.trim();
        if let Some((a, b)) = part.split_once('-') {
            let start = parse_book(a.trim()).ok_or_else(|| format!("Unknown book: {a}"))?;
            let end = parse_book(b.trim()).ok_or_else(|| format!("Unknown book: {b}"))?;
            if start <= end {
                books.extend(start..=end);
            } else {
                books.extend(end..=start);
            }
        } else if !part.is_empty() {
            let b = parse_book(part).ok_or_else(|| format!("Unknown book: {part}"))?;
            books.push(b);
        }
    }
    if books.is_empty() {
        return Err(format!("Invalid limit range: {spec}"));
    }
    books.sort_unstable();
    books.dedup();
    Ok(books)
}

fn parse_search_body(raw: &str, mode: QueryMode, body: &str) -> Result<SearchQuery, String> {
    if body.is_empty() {
        return Err("Search query cannot be empty".into());
    }

    // Check trailing verse proximity `;N` or word proximity `~N`
    let mut main_body = body;
    let mut verse_proximity = None;
    let mut word_proximity = None;

    if let Some((left, right)) = main_body.rsplit_once(';') {
        if let Ok(n) = right.trim().parse::<u16>() {
            verse_proximity = Some(n);
            main_body = left.trim();
        }
    }
    if let Some((left, right)) = main_body.rsplit_once('~') {
        if let Ok(n) = right.trim().parse::<u16>() {
            word_proximity = Some(n);
            main_body = left.trim();
        }
    }

    let mut terms = Vec::new();
    for tok in main_body.split_whitespace() {
        let mut t = tok;
        let mut negated = false;
        if let Some(stripped) = t.strip_prefix('!') {
            negated = true;
            t = stripped;
        }
        let mut exact_surface = false;
        if let Some(stripped) = t.strip_prefix('=') {
            exact_surface = true;
            t = stripped;
        }

        // Check Strong's code like G26, H430, g0026
        let strong_code = if (t.starts_with('G') || t.starts_with('g') || t.starts_with('H') || t.starts_with('h'))
            && t.len() >= 2
            && t[1..].chars().all(|c| c.is_ascii_digit())
        {
            let prefix = t.chars().next().unwrap().to_ascii_uppercase();
            let num: u32 = t[1..].parse().unwrap_or(0);
            Some(format!("{prefix}{num}"))
        } else {
            None
        };

        if let Some(sc) = strong_code {
            terms.push(TermSpec {
                raw: tok.to_string(),
                negated,
                word_pattern: None,
                morph_pattern: None,
                is_aramaic_morph: false,
                strong_code: Some(sc),
                exact_surface,
            });
            continue;
        }

        // Check `@` (Greek/Hebrew morph) or `%` (Aramaic morph)
        let (word_part, morph_part, is_aramaic) = if let Some((w, m)) = t.split_once('@') {
            (w, Some(m.to_string()), false)
        } else if let Some((w, m)) = t.split_once('%') {
            (w, Some(m.to_string()), true)
        } else {
            (t, None, false)
        };

        let word_pattern = if word_part.is_empty() || word_part == "*" {
            None
        } else {
            Some(word_part.to_string())
        };

        terms.push(TermSpec {
            raw: tok.to_string(),
            negated,
            word_pattern,
            morph_pattern: morph_part,
            is_aramaic_morph: is_aramaic,
            strong_code: None,
            exact_surface,
        });
    }

    if terms.is_empty() {
        return Err("No valid search terms".into());
    }

    Ok(SearchQuery {
        raw: raw.to_string(),
        mode,
        terms,
        verse_proximity,
        word_proximity,
    })
}

/// Evaluates a single term against a `TextPack`, returning matching verses and matching token IDs per verse.
fn eval_term(pack: &TextPack, term: &TermSpec, limit_mask: Option<&RoaringBitmap>) -> (RoaringBitmap, HashMap<u32, Vec<u32>>) {
    let lang = pack.data.manifest.language.as_str();
    let is_greek = matches!(lang, "grc" | "el" | "greek");
    let is_hebrew = matches!(lang, "heb" | "hbo" | "arc" | "hebrew");

    let morph_filter = term
        .morph_pattern
        .as_deref()
        .map(|mp| compile_morph_pattern(mp, is_hebrew, term.is_aramaic_morph));

    // Step 1: Candidate tokens from Strong's, word/lemma pattern, or full scan (morphology-only)
    let mut verse_map: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut verses = RoaringBitmap::new();

    if let Some(ref sc) = term.strong_code {
        if let Some(&sid) = pack.str_to_id.get(sc) {
            if let Some(toks) = pack.strong_tokens.get(&sid) {
                for &tid in toks {
                    let vraw = pack.data.verses[pack.data.token_verse_idx[tid as usize] as usize].verse_id.raw();
                    if let Some(lm) = limit_mask {
                        if !lm.contains(vraw) { continue; }
                    }
                    if let Some((mask, exp)) = morph_filter {
                        if !pack.morph_bits(tid).matches(mask, exp) { continue; }
                    }
                    verses.insert(vraw);
                    verse_map.entry(vraw).or_default().push(tid);
                }
            }
        }
        return (verses, verse_map);
    }

    if let Some(ref wp) = term.word_pattern {
        // Apply phonetic mapping if user typed ASCII into a Greek or Hebrew pack
        let is_ascii_input = wp.chars().all(|c| c.is_ascii());
        let transformed = if is_ascii_input && is_greek {
            phonetic_to_greek(wp)
        } else if is_ascii_input && is_hebrew {
            phonetic_to_hebrew(wp)
        } else {
            wp.clone()
        };

        let has_wildcard = transformed.contains('*') || transformed.contains('?') || transformed.contains('[');
        // Normalize non-wildcard characters
        let norm_pat = if has_wildcard {
            transformed
                .chars()
                .map(|c| {
                    if matches!(c, '*' | '?' | '[' | ']') {
                        c.to_string()
                    } else {
                        normalize_for_search(lang, &c.to_string())
                    }
                })
                .collect::<String>()
        } else {
            normalize_for_search(lang, &transformed)
        };

        let use_lemma_index = pack.data.manifest.has_morphology && !term.exact_surface;
        let token_index = if use_lemma_index {
            &pack.lemma_tokens
        } else {
            &pack.norm_tokens
        };

        let mut matched_str_ids: Vec<u32> = Vec::new();
        if !has_wildcard {
            if let Some(&id) = pack.str_to_id.get(&norm_pat) {
                if token_index.contains_key(&id) {
                    matched_str_ids.push(id);
                }
            }
            // Fallback to surface form if lemma search had no hit (e.g. user typed an inflected Greek form!)
            if matched_str_ids.is_empty() && use_lemma_index {
                if let Some(&id) = pack.str_to_id.get(&norm_pat) {
                    if let Some(toks) = pack.norm_tokens.get(&id) {
                        for &tid in toks {
                            let vraw = pack.data.verses[pack.data.token_verse_idx[tid as usize] as usize].verse_id.raw();
                            if let Some(lm) = limit_mask {
                                if !lm.contains(vraw) { continue; }
                            }
                            if let Some((mask, exp)) = morph_filter {
                                if !pack.morph_bits(tid).matches(mask, exp) { continue; }
                            }
                            verses.insert(vraw);
                            verse_map.entry(vraw).or_default().push(tid);
                        }
                        return (verses, verse_map);
                    }
                }
            }
        } else {
            for (&sid, _) in token_index.iter() {
                if wildcard_match(&norm_pat, pack.s(sid)) {
                    matched_str_ids.push(sid);
                }
            }
        }

        for sid in matched_str_ids {
            if let Some(toks) = token_index.get(&sid) {
                for &tid in toks {
                    let vraw = pack.data.verses[pack.data.token_verse_idx[tid as usize] as usize].verse_id.raw();
                    if let Some(lm) = limit_mask {
                        if !lm.contains(vraw) { continue; }
                    }
                    if let Some((mask, exp)) = morph_filter {
                        if !pack.morph_bits(tid).matches(mask, exp) { continue; }
                    }
                    verses.insert(vraw);
                    verse_map.entry(vraw).or_default().push(tid);
                }
            }
        }
        return (verses, verse_map);
    }

    // Pure morphology scan (e.g. `*@vpa*`) — scanning u64 array of 138K-305K tokens takes < 0.8 ms!
    if let Some((mask, exp)) = morph_filter {
        for (tid, &mbits) in pack.data.morph_bits.iter().enumerate() {
            if (mbits & mask) == exp {
                let vraw = pack.data.verses[pack.data.token_verse_idx[tid] as usize].verse_id.raw();
                if let Some(lm) = limit_mask {
                    if !lm.contains(vraw) { continue; }
                }
                verses.insert(vraw);
                verse_map.entry(vraw).or_default().push(tid as u32);
            }
        }
    }

    (verses, verse_map)
}

/// Executes a parsed `SearchQuery` against a `TextPack`.
pub fn execute_search(
    pack: &TextPack,
    query: &SearchQuery,
    limit_books: Option<&[u8]>,
    max_results: usize,
) -> SearchResult {
    let limit_bitmap: Option<RoaringBitmap> = limit_books.map(|books| {
        let mut bm = RoaringBitmap::new();
        for &b in books {
            if let Some(bbm) = pack.book_verses.get(&b) {
                bm |= bbm;
            }
        }
        bm
    });

    let mut pos_results: Vec<(RoaringBitmap, HashMap<u32, Vec<u32>>)> = Vec::new();
    let mut neg_verses = RoaringBitmap::new();

    for term in &query.terms {
        let (bm, map) = eval_term(pack, term, limit_bitmap.as_ref());
        if term.negated {
            neg_verses |= bm;
        } else {
            pos_results.push((bm, map));
        }
    }

    let mut matched_verses = RoaringBitmap::new();
    let mut final_token_map: HashMap<u32, Vec<u32>> = HashMap::new();

    if !pos_results.is_empty() {
        match query.mode {
            QueryMode::Or => {
                for (bm, map) in pos_results {
                    matched_verses |= bm;
                    for (v, toks) in map {
                        final_token_map.entry(v).or_default().extend(toks);
                    }
                }
            }
            QueryMode::And => {
                if let Some(vprox) = query.verse_proximity {
                    // Verse-window proximity: check if all positive terms occur within `vprox` consecutive verses in the same book
                    let anchor_verses = &pos_results[0].0;
                    for vraw in anchor_verses.iter() {
                        let vid = VerseId(vraw);
                        if let Some(&anchor_idx) = pack.verse_lookup.get(&vid) {
                            let start = anchor_idx;
                            let end = ((anchor_idx as usize) + (vprox as usize)).min(pack.data.verses.len() - 1);
                            let mut all_ok = true;
                            let mut collected = Vec::new();
                            for (bm, map) in &pos_results {
                                let mut found_term = false;
                                for idx in start as usize..=end {
                                    let cand_vid = pack.data.verses[idx].verse_id;
                                    if cand_vid.book() != vid.book() {
                                        break;
                                    }
                                    if bm.contains(cand_vid.raw()) {
                                        found_term = true;
                                        if cand_vid.raw() == vraw {
                                            if let Some(t) = map.get(&vraw) {
                                                collected.extend_from_slice(t);
                                            }
                                        }
                                    }
                                }
                                if !found_term {
                                    all_ok = false;
                                    break;
                                }
                            }
                            if all_ok {
                                matched_verses.insert(vraw);
                                final_token_map.entry(vraw).or_default().extend(collected);
                            }
                        }
                    }
                } else {
                    let mut iter = pos_results.iter();
                    let mut inter = iter.next().unwrap().0.clone();
                    for (bm, _) in iter {
                        inter &= bm;
                    }
                    // Apply optional word-level proximity `~N`
                    if let Some(wprox) = query.word_proximity {
                        for vraw in inter.iter() {
                            let mut ok = true;
                            if pos_results.len() >= 2 {
                                let t0 = &pos_results[0].1[&vraw];
                                let mut kept = Vec::new();
                                'outer: for &a in t0 {
                                    let mut group = vec![a];
                                    let mut all_near = true;
                                    for (_, map) in &pos_results[1..] {
                                        if let Some(tb) = map.get(&vraw) {
                                            if let Some(&near_b) = tb.iter().find(|&&b| a.abs_diff(b) <= wprox as u32) {
                                                group.push(near_b);
                                            } else {
                                                all_near = false;
                                                break;
                                            }
                                        }
                                    }
                                    if all_near {
                                        kept.extend(group);
                                        break 'outer;
                                    }
                                }
                                if kept.is_empty() {
                                    ok = false;
                                } else {
                                    final_token_map.insert(vraw, kept);
                                }
                            }
                            if ok {
                                matched_verses.insert(vraw);
                            }
                        }
                    } else {
                        matched_verses = inter;
                        for vraw in matched_verses.iter() {
                            let entry = final_token_map.entry(vraw).or_default();
                            for (_, map) in &pos_results {
                                if let Some(toks) = map.get(&vraw) {
                                    entry.extend_from_slice(toks);
                                }
                            }
                        }
                    }
                }
            }
            QueryMode::Phrase => {
                // Consecutive token sequence: token[i] in term[0], token[i]+1 in term[1], ...
                let mut iter = pos_results.iter();
                let mut inter = iter.next().unwrap().0.clone();
                for (bm, _) in iter {
                    inter &= bm;
                }
                for vraw in inter.iter() {
                    let first_toks = &pos_results[0].1[&vraw];
                    let mut phrase_hits = Vec::new();
                    for &start_tid in first_toks {
                        let mut matches_seq = true;
                        for (offset, (_, map)) in pos_results.iter().enumerate().skip(1) {
                            let want = start_tid + offset as u32;
                            if !map.get(&vraw).is_some_and(|v| v.contains(&want)) {
                                matches_seq = false;
                                break;
                            }
                        }
                        if matches_seq {
                            for offset in 0..pos_results.len() {
                                phrase_hits.push(start_tid + offset as u32);
                            }
                        }
                    }
                    if !phrase_hits.is_empty() {
                        matched_verses.insert(vraw);
                        final_token_map.insert(vraw, phrase_hits);
                    }
                }
            }
        }
    }

    if !neg_verses.is_empty() {
        matched_verses -= &neg_verses;
    }

    // Aggregate per-book stats and build hit DTOs
    let mut book_map: HashMap<u8, u32> = HashMap::new();
    let mut total_hits: u32 = 0;
    let total_verses = matched_verses.len() as u32;

    let mut hits = Vec::with_capacity((total_verses as usize).min(max_results));
    for vraw in matched_verses.iter() {
        let vid = VerseId(vraw);
        *book_map.entry(vid.book()).or_default() += 1;

        let mut mtoks = final_token_map.remove(&vraw).unwrap_or_default();
        mtoks.sort_unstable();
        mtoks.dedup();
        total_hits += mtoks.len().max(1) as u32;

        if hits.len() < max_results {
            let snippet = pack.verse_text(vid).unwrap_or_default();
            hits.push(SearchHit {
                verse_id: vraw,
                reference: vid.format_short(),
                matched_token_ids: mtoks,
                snippet,
            });
        }
    }

    let mut book_counts: Vec<(u8, u32)> = book_map.into_iter().collect();
    book_counts.sort_by_key(|&(b, _)| b);

    SearchResult {
        query: query.raw.clone(),
        version_code: pack.data.manifest.code.clone(),
        total_verses,
        total_hits,
        hits,
        book_counts,
    }
}
