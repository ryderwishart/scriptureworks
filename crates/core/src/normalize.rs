use unicode_normalization::UnicodeNormalization;

/// Strips Greek accents/breathings, lowercases, and folds final sigma (ς -> σ).
pub fn normalize_greek(s: &str) -> String {
    s.nfd()
        .filter(|&c| !is_combining_mark(c))
        .flat_map(|c| c.to_lowercase())
        .map(|c| if c == 'ς' { 'σ' } else { c })
        .filter(|c| c.is_alphabetic())
        .collect()
}

/// Strips Hebrew cantillation marks (U+0591..=U+05AF) while keeping vowel points.
pub fn strip_hebrew_cantillation(s: &str) -> String {
    s.chars()
        .filter(|&c| !('\u{0591}'..='\u{05AF}').contains(&c))
        .collect()
}

/// Strips Hebrew vowel points and cantillation marks, leaving bare consonants.
pub fn normalize_hebrew(s: &str) -> String {
    s.chars()
        .filter(|&c| ('\u{05D0}'..='\u{05EA}').contains(&c))
        .collect()
}

/// Normalizes English/Latin text for search (lowercase ASCII/Unicode letters + digits).
pub fn normalize_latin(s: &str) -> String {
    s.nfd()
        .filter(|&c| !is_combining_mark(c))
        .flat_map(|c| c.to_lowercase())
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// Normalizes Syriac text by keeping Syriac letters (`U+0710..=U+072F`) and stripping vocalization marks.
pub fn normalize_syriac(s: &str) -> String {
    s.chars()
        .filter(|&c| ('\u{0710}'..='\u{072F}').contains(&c))
        .collect()
}

/// Normalizes Coptic text by stripping combining marks and lowercasing Coptic/Greek letters.
pub fn normalize_coptic(s: &str) -> String {
    s.nfd()
        .filter(|&c| !is_combining_mark(c))
        .flat_map(|c| c.to_lowercase())
        .filter(|c| c.is_alphabetic())
        .collect()
}

/// Normalizes ANE transliterations (Ugaritic, Akkadian, Sumerian, Egyptian) by stripping diacritics,
/// folding glottal/pharyngeal variants, and lowercasing alphanumerics.
pub fn normalize_ane(s: &str) -> String {
    s.nfd()
        .filter(|&c| !is_combining_mark(c))
        .flat_map(|c| c.to_lowercase())
        .map(|c| match c {
            'ʾ' | 'ʿ' | 'ʔ' | 'ʕ' | '\'' | '`' => '\'',
            'š' => 's',
            'ḫ' => 'h',
            'ṭ' => 't',
            'ṣ' => 's',
            'ḏ' => 'd',
            'ṯ' => 't',
            'ẓ' => 'z',
            'ġ' => 'g',
            'ḥ' => 'h',
            'č' => 'c',
            'ǧ' => 'g',
            other => other,
        })
        .filter(|&c| c.is_alphanumeric() || c == '\'')
        .collect()
}

/// Extracts searchable lowercase English keywords (`len >= 3`, excluding stopwords) from a gloss.
pub fn extract_gloss_keywords(gloss: &str) -> Vec<String> {
    const STOPWORDS: &[&str] = &[
        "the", "and", "for", "with", "from", "that", "this", "into", "upon", "not", "one", "who",
        "all", "are", "was", "were", "has", "have", "had", "his", "her", "their", "our", "your",
        "its", "out", "off", "over", "under", "also", "unto", "them", "they", "him", "she", "you",
        "will", "shall", "may", "can", "but", "nor", "yet",
    ];
    let mut out = Vec::new();
    let mut cur = String::new();
    for ch in gloss.chars() {
        if ch.is_ascii_alphabetic() {
            cur.push(ch.to_ascii_lowercase());
        } else if !cur.is_empty() {
            if cur.len() >= 3 && !STOPWORDS.contains(&cur.as_str()) && !out.contains(&cur) {
                out.push(cur.clone());
            }
            cur.clear();
        }
    }
    if !cur.is_empty() && cur.len() >= 3 && !STOPWORDS.contains(&cur.as_str()) && !out.contains(&cur) {
        out.push(cur);
    }
    out
}

/// Language-aware normalization for indexing and querying.
pub fn normalize_for_search(lang: &str, s: &str) -> String {
    match lang {
        "grc" | "el" | "greek" => normalize_greek(s),
        "heb" | "hbo" | "arc" | "hebrew" => normalize_hebrew(s),
        "syr" | "syc" | "syriac" => normalize_syriac(s),
        "cop" | "coptic" => normalize_coptic(s),
        "uga" | "akk" | "sux" | "egy" | "ane" => normalize_ane(s),
        _ => normalize_latin(s),
    }
}

#[inline]
fn is_combining_mark(c: char) -> bool {
    matches!(
        c as u32,
        0x0300..=0x036F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0xFE20..=0xFE2F
    )
}

/// BibleWorks-style phonetic Latin-to-Greek transliteration for Command Line input.
/// Example: `agapaw` -> `αγαπαω`, `qeos` -> `θεος`, `pisteuw` -> `πιστευω`, `xristos` -> `χριστοσ`
pub fn phonetic_to_greek(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for c in input.chars() {
        let mapped = match c.to_ascii_lowercase() {
            'a' => 'α',
            'b' => 'β',
            'g' => 'γ',
            'd' => 'δ',
            'e' => 'ε',
            'z' => 'ζ',
            'h' => 'η',
            'q' => 'θ',
            'i' => 'ι',
            'k' => 'κ',
            'l' => 'λ',
            'm' => 'μ',
            'n' => 'ν',
            'c' => 'ξ',
            'o' => 'ο',
            'p' => 'π',
            'r' => 'ρ',
            's' | 'j' => 'σ',
            't' => 'τ',
            'u' => 'υ',
            'f' => 'φ',
            'x' => 'χ',
            'y' => 'ψ',
            'w' => 'ω',
            other => other,
        };
        out.push(mapped);
    }
    out
}

/// BibleWorks-style phonetic Latin-to-Hebrew transliteration for Command Line input.
/// Example: `br)` -> `ברא`, `)lhym` -> `אלהים`, `mlk` -> `מלך`
pub fn phonetic_to_hebrew(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    let chars: Vec<char> = input.chars().collect();
    let len = chars.len();
    for (i, &c) in chars.iter().enumerate() {
        let is_last = i + 1 == len || !chars[i + 1].is_ascii_alphabetic();
        let mapped = match c {
            ')' | '\'' | 'a' => 'א',
            'b' => 'ב',
            'g' => 'ג',
            'd' => 'ד',
            'h' => 'ה',
            'w' | 'v' => 'ו',
            'z' => 'ז',
            'x' | 'H' => 'ח',
            'T' | '+' => 'ט',
            'y' => 'י',
            'k' => if is_last { 'ך' } else { 'כ' },
            'l' => 'ל',
            'm' => if is_last { 'ם' } else { 'מ' },
            'n' => if is_last { 'ן' } else { 'נ' },
            's' => 'ס',
            '(' | '`' => 'ע',
            'p' | 'f' => if is_last { 'ף' } else { 'פ' },
            'c' | 'C' => if is_last { 'ץ' } else { 'צ' },
            'q' => 'ק',
            'r' => 'ר',
            'S' | '$' | '#' => 'ש',
            't' => 'ת',
            other => other,
        };
        out.push(mapped);
    }
    out
}

/// Simple glob wildcard matching supporting `*`, `?`, and `[abc]`.
pub fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    wildcard_match_slice(&p, &t)
}

fn wildcard_match_slice(p: &[char], t: &[char]) -> bool {
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star_pi: Option<usize> = None;
    let mut star_ti: usize = 0;

    while ti < t.len() {
        if pi < p.len() && p[pi] == '?' {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_pi = Some(pi);
            star_ti = ti;
            pi += 1;
        } else if pi < p.len() && p[pi] == '[' {
            if let Some(close_rel) = p[pi + 1..].iter().position(|&c| c == ']') {
                let class = &p[pi + 1..pi + 1 + close_rel];
                if class.contains(&t[ti]) {
                    pi = pi + 2 + close_rel;
                    ti += 1;
                    continue;
                }
            }
            if let Some(sp) = star_pi {
                pi = sp + 1;
                star_ti += 1;
                ti = star_ti;
            } else {
                return false;
            }
        } else if pi < p.len() && p[pi] == t[ti] {
            pi += 1;
            ti += 1;
        } else if let Some(sp) = star_pi {
            pi = sp + 1;
            star_ti += 1;
            ti = star_ti;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_greek_normalization_and_phonetic() {
        assert_eq!(normalize_greek("Βίβλος"), "βιβλοσ");
        assert_eq!(phonetic_to_greek("agapaw"), "αγαπαω");
        assert_eq!(phonetic_to_greek("qeos"), "θεοσ");
        assert_eq!(normalize_greek("θεὸς"), phonetic_to_greek("qeos"));
    }

    #[test]
    fn test_hebrew_normalization_and_phonetic() {
        assert_eq!(normalize_hebrew("בָּרָ֣א"), "ברא");
        assert_eq!(phonetic_to_hebrew("br)"), "ברא");
        assert_eq!(phonetic_to_hebrew(")lhym"), "אלהים");
    }

    #[test]
    fn test_wildcards() {
        assert!(wildcard_match("faith*", "faithfulness"));
        assert!(wildcard_match("wom[ae]n", "women"));
        assert!(wildcard_match("wom[ae]n", "woman"));
        assert!(!wildcard_match("heaven?", "heaven"));
        assert!(wildcard_match("heaven?", "heavens"));
    }
}
