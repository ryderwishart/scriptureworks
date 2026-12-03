use serde::{Deserialize, Serialize};

use crate::canon::{book_name, parse_book, parse_reference, VerseId};
use crate::gse::{gse_presets, GseQuery};
use crate::Engine;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind")]
pub enum NlAction {
    Search {
        version_code: String,
        query: String,
        limit_books: Option<Vec<u8>>,
    },
    Gse {
        query: GseQuery,
    },
    JumpAndTab {
        verse_id: u32,
        tab: String,
        author_filter: Option<String>,
    },
    OpenTool {
        tool: String,
        version_code: Option<String>,
        book_id: Option<u8>,
        max_corpus_freq: Option<u32>,
    },
}

/// Result of deterministic Tier-1 natural-language expansion into a verifiable ScriptureWorks query/action.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NlPlan {
    pub original: String,
    pub summary: String,
    pub expanded_query: String,
    pub version_code: String,
    pub scope_label: Option<String>,
    pub action: NlAction,
}

const STOP_WORDS: &[&str] = &[
    "a", "an", "the", "of", "in", "on", "at", "to", "for", "from", "by", "with", "about",
    "where", "what", "which", "who", "when", "how", "show", "find", "search", "list", "get",
    "give", "me", "all", "every", "any", "verses", "verse", "passages", "passage", "occurrences",
    "occurrence", "instances", "examples", "words", "word", "forms", "form", "uses", "use",
    "appears", "appear", "occurring", "occur", "used", "using", "does", "do", "did", "is",
    "are", "was", "were", "be", "been", "being", "that", "this", "these", "those", "and", "or",
    "near", "within", "together", "between", "talk", "talks", "talking", "say", "says", "said",
    "speak", "speaks", "mention", "mentions", "greek", "hebrew", "lxx", "septuagint", "english",
    "bsb", "web", "kjv", "asv", "ylt", "n1904", "wlc", "srgnt", "nt", "ot", "new", "old",
    "testament", "bible", "scripture", "book", "chapter", "gospel", "gospels", "epistle",
    "epistles", "letters", "paul", "pauline", "pentateuch", "torah", "prophets", "writings",
    "synoptics", "johannine", "lemma", "root", "verb", "verbs", "noun", "nouns", "adjective",
    "adjectives", "adverb", "adverbs", "preposition", "prepositions", "pronoun", "pronouns",
    "article", "articles", "participle", "participles", "infinitive", "infinitives",
    "indicative", "imperative", "imperatives", "subjunctive", "subjunctives", "optative",
    "present", "imperfect", "aorist", "future", "perfect", "pluperfect", "active", "middle",
    "passive", "deponent", "nominative", "genitive", "dative", "accusative", "vocative",
    "singular", "plural", "dual", "masculine", "feminine", "neuter", "common", "first",
    "second", "third", "1st", "2nd", "3rd", "qal", "niphal", "piel", "pual", "hiphil",
    "hophal", "hithpael", "qatal", "yiqtol", "wayyiqtol", "construct", "absolute", "hapax",
    "legomena", "unique", "rare", "commentary", "commentaries", "fathers", "church", "cross",
    "references", "refs", "variants", "variant", "manuscript", "manuscripts", "mss", "synopsis",
    "harmony", "flashcards", "cards", "dossier", "report", "only", "just", "please", "containing",
    "contains", "contain", "having", "have", "has",
];

/// High-precision biblical English-to-lemma lookup for core theological & grammatical terms
/// so NL queries always land on the primary biblical lemma without noisy gloss matches.
fn lookup_core_lemma(english: &str, is_hebrew: bool) -> Option<&'static str> {
    let w = english.to_ascii_lowercase();
    if is_hebrew {
        match w.as_str() {
            "create" | "created" | "creating" => Some("ברא"),
            "love" | "loved" | "loving" => Some("אהב"),
            "god" | "elohim" => Some("אלהים"),
            "lord" | "yhwh" | "yahweh" => Some("יהוה"),
            "word" | "speak" | "spoke" => Some("דבר"),
            "say" | "said" | "saying" => Some("אמר"),
            "spirit" | "wind" | "breath" => Some("רוח"),
            "covenant" => Some("ברית"),
            "mercy" | "chesed" | "hesed" | "steadfast" | "lovingkindness" => Some("חסד"),
            "peace" | "shalom" => Some("שלום"),
            "holy" | "holiness" | "sanctify" => Some("קדש"),
            "righteous" | "righteousness" | "justice" => Some("צדק"),
            "sin" | "sinned" => Some("חטא"),
            "save" | "salvation" | "deliver" => Some("ישע"),
            "repent" | "return" | "turn" => Some("שוב"),
            "shepherd" | "pasture" => Some("רעה"),
            "know" | "knew" | "knowledge" => Some("ידע"),
            "see" | "saw" | "behold" => Some("ראה"),
            "hear" | "heard" | "listen" | "obey" => Some("שמע"),
            "walk" | "go" | "went" => Some("הלך"),
            "heart" => Some("לב"),
            "soul" | "life" => Some("נפש"),
            "glory" | "honor" => Some("כבוד"),
            "truth" | "faithfulness" => Some("אמת"),
            "light" => Some("אור"),
            "darkness" => Some("חשך"),
            "law" | "torah" | "instruction" => Some("תורה"),
            "king" | "reign" => Some("מלך"),
            "servant" | "serve" => Some("עבד"),
            "bless" | "blessed" | "blessing" => Some("ברך"),
            "praise" | "hallelujah" => Some("הלל"),
            "fear" | "afraid" | "awe" => Some("ירא"),
            "make" | "made" | "do" => Some("עשה"),
            "give" | "gave" => Some("נתן"),
            "earth" | "land" => Some("ארץ"),
            "heaven" | "heavens" | "sky" => Some("שמים"),
            "water" | "waters" => Some("מים"),
            "bread" => Some("לחם"),
            "blood" => Some("דם"),
            "flesh" => Some("בשר"),
            "prophet" => Some("נביא"),
            "priest" => Some("כהן"),
            "son" => Some("בן"),
            "father" => Some("אב"),
            "believe" | "trust" | "faith" | "amen" => Some("אמן"),
            "grace" | "favor" => Some("חן"),
            "remember" => Some("זכר"),
            "forgive" => Some("סלח"),
            "redeem" => Some("גאל"),
            _ => None,
        }
    } else {
        match w.as_str() {
            "believe" | "believes" | "believed" | "believing" | "trust" => Some("πιστεύω"),
            "faith" | "faithfulness" => Some("πίστις"),
            "love" | "loved" | "loves" | "loving" | "agape" => Some("ἀγαπάω"),
            "grace" | "favor" => Some("χάρις"),
            "world" | "cosmos" => Some("κόσμος"),
            "word" | "logos" => Some("λόγος"),
            "god" | "theos" => Some("θεός"),
            "lord" | "kyrios" => Some("κύριος"),
            "spirit" | "pneuma" => Some("πνεῦμα"),
            "christ" | "messiah" => Some("Χριστός"),
            "jesus" => Some("Ἰησοῦς"),
            "righteousness" | "justice" => Some("δικαιοσύνη"),
            "justify" | "justified" => Some("δικαιόω"),
            "sin" | "sins" => Some("ἁμαρτία"),
            "save" | "saved" | "saving" => Some("σῴζω"),
            "salvation" => Some("σωτηρία"),
            "repent" | "repentance" => Some("μετανοέω"),
            "forgive" | "forgiveness" => Some("ἀφίημι"),
            "kingdom" => Some("βασιλεία"),
            "covenant" => Some("διαθήκη"),
            "gospel" | "good news" => Some("εὐαγγέλιον"),
            "church" | "assembly" => Some("ἐκκλησία"),
            "peace" => Some("εἰρήνη"),
            "joy" | "rejoice" => Some("χαρά"),
            "hope" => Some("ἐλπίς"),
            "truth" | "true" => Some("ἀλήθεια"),
            "life" => Some("ζωή"),
            "light" => Some("φῶς"),
            "darkness" => Some("σκότος"),
            "glory" => Some("δόξα"),
            "holy" | "saints" | "saint" => Some("ἅγιος"),
            "sanctify" | "sanctified" => Some("ἁγιάζω"),
            "flesh" => Some("σάρξ"),
            "blood" => Some("αἷμα"),
            "cross" => Some("σταυρός"),
            "crucify" | "crucified" => Some("σταυρόω"),
            "resurrection" => Some("ἀνάστασις"),
            "baptize" | "baptized" => Some("βαπτίζω"),
            "pray" | "praying" | "prayer" => Some("προσεύχομαι"),
            "know" | "knew" | "knowing" | "knowledge" => Some("γινώσκω"),
            "see" | "saw" | "seeing" => Some("βλέπω"),
            "hear" | "heard" | "hearing" => Some("ἀκούω"),
            "say" | "said" | "speak" | "speaking" => Some("λέγω"),
            "walk" | "walking" => Some("περιπατέω"),
            "follow" | "following" => Some("ἀκολουθέω"),
            "disciple" | "disciples" => Some("μαθητής"),
            "shepherd" => Some("ποιμήν"),
            "lamb" => Some("ἀρνίον"),
            "bread" => Some("ἄρτος"),
            "water" => Some("ὕδωρ"),
            "heart" => Some("καρδία"),
            "soul" => Some("ψυχή"),
            "law" => Some("νόμος"),
            "mercy" => Some("ἔλεος"),
            "blessed" => Some("μακάριος"),
            "bless" => Some("εὐλογέω"),
            "send" | "sent" => Some("ἀποστέλλω"),
            "come" | "coming" => Some("ἔρχομαι"),
            "go" | "going" => Some("πορεύομαι"),
            "give" | "gave" | "giving" => Some("δίδωμι"),
            "have" | "having" => Some("ἔχω"),
            "do" | "make" | "doing" | "making" => Some("ποιέω"),
            "write" | "written" => Some("γράφω"),
            "teach" | "teaching" => Some("διδάσκω"),
            "preach" | "proclaim" => Some("κηρύσσω"),
            "abide" | "remain" => Some("μένω"),
            "son" => Some("υἱός"),
            "father" => Some("πατήρ"),
            "heaven" | "heavens" => Some("οὐρανός"),
            "earth" => Some("γῆ"),
            "servant" | "slave" => Some("δοῦλος"),
            "king" => Some("βασιλεύς"),
            "priest" => Some("ἱερεύς"),
            "prophet" => Some("προφήτης"),
            "fear" | "afraid" => Some("φοβέομαι"),
            "power" => Some("δύναμις"),
            "wisdom" => Some("σοφία"),
            _ => None,
        }
    }
}

/// Corpus aliases for natural-language book scoping.
fn match_corpus_scope(lower: &str) -> Option<(Vec<u8>, &'static str, &'static str)> {
    // Returns (book_ids, display_label, matched_phrase)
    let groups: &[(&[&str], Vec<u8>, &str)] = &[
        (&["in pauline epistles", "in paul's letters", "in pauline", "in paul", "by paul"], (45..=57).collect(), "Pauline Epistles"),
        (&["in the gospels", "in gospels"], vec![40, 41, 42, 43], "Gospels"),
        (&["in the synoptics", "in synoptic gospels", "in synoptics"], vec![40, 41, 42], "Synoptic Gospels"),
        (&["in johannine", "in john's writings"], vec![43, 62, 63, 64, 66], "Johannine Literature"),
        (&["in the pentateuch", "in pentateuch", "in the torah", "in torah"], vec![1, 2, 3, 4, 5], "Pentateuch"),
        (&["in the minor prophets", "in minor prophets"], (28..=39).collect(), "Minor Prophets"),
        (&["in the major prophets", "in major prophets"], vec![23, 24, 25, 26, 27], "Major Prophets"),
        (&["in the prophets", "in prophets"], (23..=39).collect(), "Prophets"),
        (&["in wisdom literature", "in wisdom"], vec![18, 19, 20, 21, 22], "Wisdom & Poetry"),
        (&["in general epistles", "in catholic epistles"], (59..=65).collect(), "General Epistles"),
        (&["in the old testament", "in old testament", "in the ot", "in ot"], (1..=39).collect(), "Old Testament"),
        (&["in the new testament", "in new testament", "in the nt", "in nt"], (40..=66).collect(), "New Testament"),
    ];

    for (phrases, books, label) in groups {
        for &p in *phrases {
            if lower.contains(p) {
                return Some((books.clone(), label, p));
            }
        }
    }
    None
}

/// Extracts `"in <Book Name>"` or `"from <Book Name>"` or `"of <Book Name>"` at any position.
fn extract_book_scope(lower: &str) -> Option<(Vec<u8>, String, String)> {
    if let Some((books, label, phrase)) = match_corpus_scope(lower) {
        return Some((books, label.to_string(), phrase.to_string()));
    }

    let words: Vec<&str> = lower.split_whitespace().collect();
    for i in 0..words.len() {
        if matches!(words[i], "in" | "from" | "within") && i + 1 < words.len() {
            // Try 3-word, 2-word, 1-word book names (handles "1 corinthians", "song of solomon", "romans")
            for len in [3usize, 2, 1] {
                if i + 1 + len <= words.len() {
                    let cand = words[i + 1..i + 1 + len]
                        .join(" ")
                        .trim_matches(|c: char| !c.is_alphanumeric() && c != ' ')
                        .to_string();
                    if cand.len() >= 3 {
                        if let Some(bid) = parse_book(&cand) {
                            let bname = book_name(bid).unwrap_or(&cand).to_string();
                            let matched = words[i..i + 1 + len].join(" ");
                            return Some((vec![bid], bname, matched));
                        }
                    }
                }
            }
        }
    }
    None
}

/// Searches for a verse reference anywhere inside a natural-language sentence (e.g., "about John 1:1" or "on Rom 8:28").
fn extract_embedded_reference(input: &str) -> Option<VerseId> {
    let words: Vec<&str> = input.split_whitespace().collect();
    for i in 0..words.len() {
        for len in [3usize, 2] {
            if i + len <= words.len() {
                let slice = words[i..i + len]
                    .join(" ")
                    .trim_matches(|c: char| matches!(c, '?' | '.' | ',' | '!' | '"' | '\''))
                    .to_string();
                if slice.contains(':') {
                    if let Some(vid) = parse_reference(&slice) {
                        return Some(vid);
                    }
                }
            }
        }
    }
    None
}

fn has_word(tokens: &[String], target: &str) -> bool {
    tokens.iter().any(|t| t == target)
}

fn has_any(tokens: &[String], targets: &[&str]) -> bool {
    targets.iter().any(|&tgt| has_word(tokens, tgt))
}

fn build_greek_morph(tokens: &[String]) -> Option<(String, String)> {
    let mut labels: Vec<&str> = Vec::new();

    let mut mood: Option<char> = None;
    let mut tense: Option<char> = None;
    let mut voice: Option<char> = None;
    let mut case: Option<char> = None;
    let mut num: Option<char> = None;
    let mut gender: Option<char> = None;
    let mut person: Option<char> = None;
    let mut pos: Option<char> = None;

    if has_any(tokens, &["participle", "participles"]) {
        pos = Some('v');
        mood = Some('p');
        labels.push("participle");
    } else if has_any(tokens, &["imperative", "imperatives"]) {
        pos = Some('v');
        mood = Some('m');
        labels.push("imperative");
    } else if has_any(tokens, &["subjunctive", "subjunctives"]) {
        pos = Some('v');
        mood = Some('s');
        labels.push("subjunctive");
    } else if has_any(tokens, &["optative", "optatives"]) {
        pos = Some('v');
        mood = Some('o');
        labels.push("optative");
    } else if has_any(tokens, &["infinitive", "infinitives"]) {
        pos = Some('v');
        mood = Some('n');
        labels.push("infinitive");
    } else if has_word(tokens, "indicative") {
        pos = Some('v');
        mood = Some('i');
        labels.push("indicative");
    }

    if has_word(tokens, "aorist") {
        pos = Some('v');
        tense = Some('a');
        labels.insert(0, "aorist");
    } else if has_word(tokens, "present") {
        pos = Some('v');
        tense = Some('p');
        labels.insert(0, "present");
    } else if has_word(tokens, "imperfect") {
        pos = Some('v');
        tense = Some('i');
        labels.insert(0, "imperfect");
    } else if has_word(tokens, "future") {
        pos = Some('v');
        tense = Some('f');
        labels.insert(0, "future");
    } else if has_word(tokens, "pluperfect") {
        pos = Some('v');
        tense = Some('l');
        labels.insert(0, "pluperfect");
    } else if has_word(tokens, "perfect") {
        pos = Some('v');
        tense = Some('r');
        labels.insert(0, "perfect");
    }

    if has_word(tokens, "passive") {
        pos = Some('v');
        voice = Some('p');
        labels.push("passive");
    } else if has_word(tokens, "middle") {
        pos = Some('v');
        voice = Some('m');
        labels.push("middle");
    } else if has_word(tokens, "active") {
        pos = Some('v');
        voice = Some('a');
        labels.push("active");
    }

    if has_word(tokens, "nominative") {
        case = Some('n');
        labels.push("nominative");
    } else if has_word(tokens, "genitive") {
        case = Some('g');
        labels.push("genitive");
    } else if has_word(tokens, "dative") {
        case = Some('d');
        labels.push("dative");
    } else if has_word(tokens, "accusative") {
        case = Some('a');
        labels.push("accusative");
    } else if has_word(tokens, "vocative") {
        case = Some('v');
        labels.push("vocative");
    }

    if has_word(tokens, "singular") {
        num = Some('s');
        labels.push("singular");
    } else if has_word(tokens, "plural") {
        num = Some('p');
        labels.push("plural");
    }

    if has_word(tokens, "masculine") {
        gender = Some('m');
        labels.push("masculine");
    } else if has_word(tokens, "feminine") {
        gender = Some('f');
        labels.push("feminine");
    } else if has_word(tokens, "neuter") {
        gender = Some('n');
        labels.push("neuter");
    }

    if has_any(tokens, &["1st", "first"]) {
        person = Some('1');
        labels.push("1st");
    } else if has_any(tokens, &["2nd", "second"]) {
        person = Some('2');
        labels.push("2nd");
    } else if has_any(tokens, &["3rd", "third"]) {
        person = Some('3');
        labels.push("3rd");
    }

    if pos.is_none() {
        if has_any(tokens, &["verb", "verbs"]) {
            pos = Some('v');
            labels.push("verb");
        } else if has_any(tokens, &["noun", "nouns"]) {
            pos = Some('n');
            labels.push("noun");
        } else if has_any(tokens, &["adjective", "adjectives"]) {
            pos = Some('a');
            labels.push("adjective");
        } else if has_any(tokens, &["preposition", "prepositions"]) {
            pos = Some('p');
            labels.push("preposition");
        } else if has_any(tokens, &["pronoun", "pronouns"]) {
            pos = Some('r');
            labels.push("pronoun");
        } else if has_any(tokens, &["article", "articles"]) {
            pos = Some('t');
            labels.push("article");
        } else if has_any(tokens, &["adverb", "adverbs"]) {
            pos = Some('d');
            labels.push("adverb");
        } else if case.is_some() || gender.is_some() || num.is_some() {
            pos = Some('n');
        }
    }

    let p = pos?;
    if p == 'v' {
        let mut pat = String::from("v");
        pat.push(mood.unwrap_or('*'));
        pat.push(tense.unwrap_or('*'));
        pat.push(voice.unwrap_or('*'));
        if let Some(per) = person {
            pat.push(per);
        }
        if let Some(c) = case {
            pat.push(c);
        }
        if let Some(n) = num {
            pat.push(n);
        }
        if let Some(g) = gender {
            pat.push(g);
        }
        // Trim trailing redundant '*' beyond 1 wildcard
        while pat.ends_with("**") {
            pat.pop();
        }
        if !pat.ends_with('*') && pat.len() < 6 {
            pat.push('*');
        }
        Some((pat, labels.join(" ")))
    } else {
        let mut pat = String::new();
        pat.push(p);
        if let Some(c) = case {
            pat.push(c);
        } else if num.is_some() || gender.is_some() {
            pat.push('*');
        }
        if let Some(n) = num {
            pat.push(n);
        } else if gender.is_some() {
            pat.push('*');
        }
        if let Some(g) = gender {
            pat.push(g);
        }
        if !pat.ends_with('*') && pat.len() < 4 {
            pat.push('*');
        }
        Some((pat, labels.join(" ")))
    }
}

fn build_hebrew_morph(tokens: &[String]) -> Option<(String, String)> {
    let mut labels: Vec<&str> = Vec::new();
    let mut stem: Option<char> = None;
    let mut conj: Option<char> = None;
    let mut person: Option<char> = None;
    let mut gender: Option<char> = None;
    let mut num: Option<char> = None;
    let mut pos: Option<char> = None;

    if has_word(tokens, "qal") {
        pos = Some('v');
        stem = Some('q');
        labels.push("Qal");
    } else if has_word(tokens, "niphal") {
        pos = Some('v');
        stem = Some('n');
        labels.push("Niphal");
    } else if has_word(tokens, "piel") {
        pos = Some('v');
        stem = Some('p');
        labels.push("Piel");
    } else if has_word(tokens, "pual") {
        pos = Some('v');
        stem = Some('u');
        labels.push("Pual");
    } else if has_word(tokens, "hiphil") {
        pos = Some('v');
        stem = Some('h');
        labels.push("Hiphil");
    } else if has_word(tokens, "hophal") {
        pos = Some('v');
        stem = Some('o');
        labels.push("Hophal");
    } else if has_word(tokens, "hithpael") {
        pos = Some('v');
        stem = Some('t');
        labels.push("Hithpael");
    }

    if has_word(tokens, "wayyiqtol") {
        pos = Some('v');
        conj = Some('w');
        labels.push("wayyiqtol");
    } else if has_any(tokens, &["qatal", "perfect"]) {
        pos = Some('v');
        conj = Some('p');
        labels.push("perfect");
    } else if has_any(tokens, &["yiqtol", "imperfect"]) {
        pos = Some('v');
        conj = Some('i');
        labels.push("imperfect");
    } else if has_any(tokens, &["imperative", "imperatives"]) {
        pos = Some('v');
        conj = Some('m');
        labels.push("imperative");
    } else if has_any(tokens, &["participle", "participles"]) {
        pos = Some('v');
        conj = Some('r');
        labels.push("participle");
    } else if has_any(tokens, &["infinitive", "infinitives"]) {
        pos = Some('v');
        if has_word(tokens, "construct") {
            conj = Some('c');
            labels.push("infinitive construct");
        } else {
            conj = Some('a');
            labels.push("infinitive absolute");
        }
    }

    if has_any(tokens, &["1st", "first"]) {
        person = Some('1');
    } else if has_any(tokens, &["2nd", "second"]) {
        person = Some('2');
    } else if has_any(tokens, &["3rd", "third"]) {
        person = Some('3');
    }
    if has_word(tokens, "masculine") {
        gender = Some('m');
    } else if has_word(tokens, "feminine") {
        gender = Some('f');
    }
    if has_word(tokens, "singular") {
        num = Some('s');
    } else if has_word(tokens, "plural") {
        num = Some('p');
    } else if has_word(tokens, "dual") {
        num = Some('d');
    }

    if pos.is_none() {
        if has_any(tokens, &["verb", "verbs"]) {
            pos = Some('v');
            labels.push("verb");
        } else if has_any(tokens, &["noun", "nouns"]) {
            pos = Some('n');
            labels.push("noun");
        }
    }

    let p = pos?;
    let mut pat = String::new();
    pat.push(p);
    if p == 'v' {
        pat.push(stem.unwrap_or('*'));
        pat.push(conj.unwrap_or('*'));
        if let Some(per) = person {
            pat.push(per);
        }
        if let Some(g) = gender {
            pat.push(g);
        }
        if let Some(n) = num {
            pat.push(n);
        }
        while pat.ends_with("**") {
            pat.pop();
        }
        if !pat.ends_with('*') && pat.len() < 6 {
            pat.push('*');
        }
    } else {
        if let Some(g) = gender {
            pat.push(g);
        }
        if let Some(n) = num {
            pat.push(n);
        }
        if has_word(tokens, "construct") {
            pat.push('c');
        }
        if !pat.ends_with('*') {
            pat.push('*');
        }
    }
    Some((pat, labels.join(" ")))
}

fn is_hebrew_hint(lower: &str, tokens: &[String], scope_books: Option<&[u8]>) -> bool {
    if lower.contains("hebrew") || lower.contains("wlc") || lower.contains("tanakh") {
        return true;
    }
    if has_any(
        tokens,
        &["qal", "niphal", "piel", "pual", "hiphil", "hophal", "hithpael", "qatal", "yiqtol", "wayyiqtol"],
    ) {
        return true;
    }
    if let Some(books) = scope_books {
        if !books.is_empty() && books.iter().all(|&b| b <= 39) && !lower.contains("lxx") && !lower.contains("septuagint") && !lower.contains("greek") {
            return has_any(tokens, &["verb", "verbs", "noun", "nouns", "infinitive", "participle", "imperative", "perfect", "imperfect"]);
        }
    }
    false
}

fn is_greek_hint(lower: &str, tokens: &[String]) -> bool {
    if lower.contains("greek") || lower.contains("n1904") || lower.contains("lxx") || lower.contains("septuagint") {
        return true;
    }
    has_any(
        tokens,
        &[
            "aorist", "subjunctive", "optative", "nominative", "genitive", "dative", "accusative",
            "vocative", "deponent", "middle", "passive", "participle", "participles", "imperative",
            "imperatives", "infinitive", "infinitives", "pluperfect", "verb", "verbs", "noun", "nouns",
        ],
    )
}

fn extract_proximity_number(lower: &str) -> Option<u16> {
    let words: Vec<&str> = lower.split_whitespace().collect();
    for i in 0..words.len() {
        if words[i] == "within" && i + 1 < words.len() {
            if let Ok(n) = words[i + 1].parse::<u16>() {
                return Some(n.clamp(1, 20));
            }
        }
        if words[i] == "near" {
            return Some(6);
        }
    }
    None
}

/// Deterministic Tier-1 Natural-Language → ScriptureWorks Query Expander.
/// Returns `None` if the input is already direct BibleWorks syntax (e.g. `.agapaw`, `jn 3:16`, `'son of man`, `d lxx`).
pub fn expand_natural_language(engine: &Engine, raw_input: &str, active_version: &str) -> Option<NlPlan> {
    let trimmed = raw_input.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Never hijack explicit BibleWorks command syntax or direct verse references
    if trimmed.starts_with('.')
        || trimmed.starts_with('/')
        || trimmed.starts_with('\'')
        || trimmed.starts_with('*')
        || trimmed.starts_with('?')
        || trimmed.contains('@')
        || parse_reference(trimmed).is_some()
    {
        return None;
    }

    let lower = trimmed.to_ascii_lowercase();
    let word_count = lower.split_whitespace().count();

    // Let direct single-word version codes or 2-word `d lxx` / `l rom` pass straight to BW9 parser
    if word_count <= 2 {
        let first = lower.split_whitespace().next().unwrap_or("");
        if matches!(first, "d" | "l" | "a" | "n1904" | "wlc" | "lxx" | "srgnt" | "bsb" | "web" | "kjv" | "asv" | "ylt") {
            return None;
        }
    }

    let scope = extract_book_scope(&lower);
    let scope_books = scope.as_ref().map(|(b, _, _)| b.clone());
    let scope_label = scope.as_ref().map(|(_, lbl, _)| lbl.clone());

    // Strip the matched scope phrase before extracting content terms
    let without_scope = if let Some((_, _, ref phrase)) = scope {
        lower.replacen(phrase, " ", 1)
    } else {
        lower.clone()
    };

    let clean_tokens: Vec<String> = without_scope
        .split(|c: char| !c.is_alphanumeric() && c != '\'')
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();

    // 1. Scholarly GSE construction triggers (Granville Sharp, Genitive Absolute, Infinitive Absolute, etc.)
    let preset_match: Option<&str> = if lower.contains("granville sharp") {
        Some("granville-sharp")
    } else if lower.contains("genitive absolute") {
        Some("genitive-absolute")
    } else if lower.contains("articular infinitive") {
        Some("articular-infinitive")
    } else if lower.contains("periphrastic") {
        Some("periphrastic")
    } else if lower.contains("infinitive absolute") {
        Some("hebrew-inf-abs")
    } else if lower.contains("hina") && lower.contains("subjunctive") {
        Some("hina-subjunctive")
    } else if lower.contains("aorist participle") && lower.contains("imperative") {
        Some("aor-ptcp-impv")
    } else {
        None
    };

    if let Some(pid) = preset_match {
        if let Some(mut preset) = gse_presets().into_iter().find(|p| p.id == pid) {
            if let Some(ref books) = scope_books {
                preset.query.limit_books = Some(books.clone());
            }
            let ver = preset.query.version_code.clone();
            let scope_suffix = scope_label
                .as_ref()
                .map(|s| format!(" in {s}"))
                .unwrap_or_default();
            return Some(NlPlan {
                original: trimmed.to_string(),
                summary: format!("GSE: {}{scope_suffix}", preset.title),
                expanded_query: format!("GSE [{}]", preset.title),
                version_code: ver,
                scope_label,
                action: NlAction::Gse { query: preset.query },
            });
        }
    }

    // 2. Action / Tool intents (Church Fathers query, Cross-Refs, Variants, Hapax / Unique words, Synopsis, Flashcards, Dossier)
    if let Some(vid) = extract_embedded_reference(trimmed) {
        if lower.contains("father")
            || lower.contains("commentary")
            || lower.contains("say about")
            || lower.contains("said about")
            || lower.contains("chrysostom")
            || lower.contains("augustine")
            || lower.contains("aquinas")
            || lower.contains("origen")
            || lower.contains("jerome")
            || lower.contains("athanasius")
            || lower.contains("calvin")
            || lower.contains("irenaeus")
            || lower.contains("cyril")
            || lower.contains("tertullian")
            || lower.contains("ambrose")
            || lower.contains("gregory")
            || lower.contains("basil")
        {
            let known_authors = [
                "Chrysostom", "Augustine", "Aquinas", "Origen", "Jerome", "Athanasius",
                "Irenaeus", "Cyril", "Tertullian", "Ambrose", "Gregory", "Basil", "Bede",
                "Ephrem", "Hilary", "Clement", "Leo", "Theophylact", "Damascene",
            ];
            let author_filter = known_authors
                .iter()
                .find(|a| lower.contains(&a.to_ascii_lowercase()))
                .map(|s| s.to_string());
            let summary = match &author_filter {
                Some(a) => format!("Church Fathers ({a}) on {}", vid.format_short()),
                None => format!("Church Fathers on {}", vid.format_short()),
            };
            return Some(NlPlan {
                original: trimmed.to_string(),
                summary,
                expanded_query: format!("{} · Fathers", vid.format_short()),
                version_code: active_version.to_string(),
                scope_label: Some(vid.format_short()),
                action: NlAction::JumpAndTab {
                    verse_id: vid.raw(),
                    tab: "commentary".to_string(),
                    author_filter,
                },
            });
        }

        if lower.contains("cross ref") || lower.contains("xref") || lower.contains("parallel verse") {
            return Some(NlPlan {
                original: trimmed.to_string(),
                summary: format!("Cross-references for {}", vid.format_short()),
                expanded_query: format!("{} · X-Refs", vid.format_short()),
                version_code: active_version.to_string(),
                scope_label: Some(vid.format_short()),
                action: NlAction::JumpAndTab {
                    verse_id: vid.raw(),
                    tab: "xrefs".to_string(),
                    author_filter: None,
                },
            });
        }

        if lower.contains("variant") || lower.contains("manuscript") || lower.contains("mss") || lower.contains("sinaiticus") {
            return Some(NlPlan {
                original: trimmed.to_string(),
                summary: format!("Manuscript variants for {}", vid.format_short()),
                expanded_query: format!("{} · MSS", vid.format_short()),
                version_code: active_version.to_string(),
                scope_label: Some(vid.format_short()),
                action: NlAction::JumpAndTab {
                    verse_id: vid.raw(),
                    tab: "variants".to_string(),
                    author_filter: None,
                },
            });
        }
    }

    // Hapax legomena / unique vocabulary tool trigger
    if lower.contains("hapax") || (lower.contains("unique word") && scope_books.is_some()) || lower.contains("rare word") {
        let book_id = scope_books.as_ref().and_then(|v| v.first().copied());
        let ver = if book_id.map(|b| b <= 39).unwrap_or(false) && !lower.contains("lxx") {
            "WLC"
        } else if lower.contains("lxx") || lower.contains("septuagint") {
            "LXX"
        } else {
            "N1904"
        };
        let label = scope_label.clone().unwrap_or_else(|| "Selected Book".to_string());
        return Some(NlPlan {
            original: trimmed.to_string(),
            summary: format!("Hapax legomena in {label} ({ver})"),
            expanded_query: format!("WLM · {ver} · max freq 1"),
            version_code: ver.to_string(),
            scope_label,
            action: NlAction::OpenTool {
                tool: "wlm".to_string(),
                version_code: Some(ver.to_string()),
                book_id,
                max_corpus_freq: Some(1),
            },
        });
    }

    if lower.contains("synopsis") || lower.contains("gospel harmony") {
        return Some(NlPlan {
            original: trimmed.to_string(),
            summary: "Open Gospel & OT-in-NT Synopsis".to_string(),
            expanded_query: "Synopsis".to_string(),
            version_code: active_version.to_string(),
            scope_label: None,
            action: NlAction::OpenTool {
                tool: "synopsis".to_string(),
                version_code: None,
                book_id: None,
                max_corpus_freq: None,
            },
        });
    }

    if lower.contains("flashcard") || lower.contains("vocab drill") {
        return Some(NlPlan {
            original: trimmed.to_string(),
            summary: "Open Vocabulary Flashcards".to_string(),
            expanded_query: "Flashcards".to_string(),
            version_code: active_version.to_string(),
            scope_label: None,
            action: NlAction::OpenTool {
                tool: "flashcards".to_string(),
                version_code: None,
                book_id: None,
                max_corpus_freq: None,
            },
        });
    }

    if lower.contains("dossier") || lower.contains("exegetical report") {
        return Some(NlPlan {
            original: trimmed.to_string(),
            summary: "Generate Exegetical Dossier".to_string(),
            expanded_query: "Exegetical Dossier".to_string(),
            version_code: active_version.to_string(),
            scope_label: None,
            action: NlAction::OpenTool {
                tool: "report".to_string(),
                version_code: None,
                book_id: None,
                max_corpus_freq: None,
            },
        });
    }

    // 3. Determine target language/version + morphology + content terms
    let explicit_ver: Option<&str> = if lower.contains("lxx") || lower.contains("septuagint") {
        Some("LXX")
    } else if lower.contains("wlc") || lower.contains("hebrew") {
        Some("WLC")
    } else if lower.contains("n1904") || lower.contains("greek") {
        Some("N1904")
    } else if lower.contains("srgnt") {
        Some("SRGNT")
    } else if lower.contains("kjv") {
        Some("KJV")
    } else if lower.contains("web ") || lower.ends_with(" web") {
        Some("WEB")
    } else if lower.contains("bsb") {
        Some("BSB")
    } else if lower.contains("asv") {
        Some("ASV")
    } else if lower.contains("ylt") {
        Some("YLT")
    } else {
        None
    };

    let hebrew_mode = explicit_ver == Some("WLC")
        || (explicit_ver.is_none() && is_hebrew_hint(&lower, &clean_tokens, scope_books.as_deref()));
    let greek_mode = matches!(explicit_ver, Some("N1904" | "LXX" | "SRGNT"))
        || (!hebrew_mode && is_greek_hint(&lower, &clean_tokens));

    let morph = if hebrew_mode {
        build_hebrew_morph(&clean_tokens)
    } else if greek_mode {
        build_greek_morph(&clean_tokens)
    } else {
        None
    };

    // Extract meaningful content terms (non-stopwords, non-numbers)
    let content_terms: Vec<String> = clean_tokens
        .iter()
        .filter(|t| {
            t.len() >= 2
                && !t.chars().all(|c| c.is_ascii_digit())
                && !STOP_WORDS.contains(&t.as_str())
        })
        .cloned()
        .collect();

    // Only treat as NL expansion if we detected morphology, a book/corpus scope, proximity,
    // explicit language hint, or >= 3 words with conversational framing!
    let prox = extract_proximity_number(&lower);
    let has_nl_signal = morph.is_some()
        || scope.is_some()
        || prox.is_some()
        || explicit_ver.is_some()
        || word_count >= 3;

    if !has_nl_signal {
        return None;
    }

    let version_code = if let Some(v) = explicit_ver {
        v.to_string()
    } else if hebrew_mode {
        "WLC".to_string()
    } else if greek_mode {
        if scope_books
            .as_ref()
            .map(|b| !b.is_empty() && b.iter().all(|&x| x <= 39))
            .unwrap_or(false)
        {
            "LXX".to_string()
        } else {
            "N1904".to_string()
        }
    } else if matches!(active_version, "BSB" | "WEB" | "KJV" | "ASV" | "YLT") {
        active_version.to_string()
    } else {
        "BSB".to_string()
    };

    let is_orig_ver = matches!(version_code.as_str(), "N1904" | "LXX" | "SRGNT" | "WLC");
    let is_heb_ver = version_code == "WLC";

    // Helper: map an English word to Greek/Hebrew lemma using core table + live UBS lexicons
    let resolve_term = |term: &str| -> (String, Option<String>) {
        if !is_orig_ver {
            return (term.to_string(), None);
        }
        // If already Greek/Hebrew script, keep directly
        if term.chars().any(|c| ('\u{0370}'..='\u{1FFF}').contains(&c) || ('\u{0590}'..='\u{05FF}').contains(&c)) {
            return (term.to_string(), None);
        }
        if let Some(lemma) = lookup_core_lemma(term, is_heb_ver) {
            return (lemma.to_string(), Some(term.to_string()));
        }
        // Fallback to live bundled UBS / Abbott-Smith lexicons!
        let target_lang = if is_heb_ver { "heb" } else { "grc" };
        let hits = engine.search_lexicons(term, 8);
        if let Some(hit) = hits.into_iter().find(|h| h.language == target_lang) {
            let head = hit
                .entry
                .headword
                .split([',', ';', ' '])
                .next()
                .unwrap_or(&hit.entry.headword)
                .trim()
                .to_string();
            if !head.is_empty() {
                return (head, Some(term.to_string()));
            }
        }
        (term.to_string(), None)
    };

    // Build the final BW9 query string
    let mut query_parts: Vec<String> = Vec::new();
    let mut summary_parts: Vec<String> = Vec::new();

    if let Some((morph_pat, morph_lbl)) = morph {
        if let Some(first_term) = content_terms.first() {
            let (lemma, eng_orig) = resolve_term(first_term);
            query_parts.push(format!("{lemma}@{morph_pat}"));
            if let Some(eng) = eng_orig {
                summary_parts.push(format!("{morph_lbl} of {lemma} ({eng})"));
            } else {
                summary_parts.push(format!("{morph_lbl} of {lemma}"));
            }
            for extra in content_terms.iter().skip(1).take(2) {
                let (l2, _) = resolve_term(extra);
                query_parts.push(l2);
            }
        } else {
            query_parts.push(format!("*@{morph_pat}"));
            summary_parts.push(format!("all {morph_lbl}"));
        }
    } else if !content_terms.is_empty() {
        for term in content_terms.iter().take(4) {
            let (resolved, eng_orig) = resolve_term(term);
            query_parts.push(resolved.clone());
            if let Some(eng) = eng_orig {
                summary_parts.push(format!("{resolved} ({eng})"));
            } else {
                summary_parts.push(resolved);
            }
        }
    } else {
        return None;
    }

    let mut bw_query = format!(".{}", query_parts.join(" "));
    if let Some(dist) = prox {
        if query_parts.len() >= 2 {
            bw_query.push_str(&format!(";{dist}"));
            summary_parts.push(format!("within {dist} words"));
        }
    }

    let scope_suffix = scope_label
        .as_ref()
        .map(|s| format!(" in {s}"))
        .unwrap_or_default();

    let summary = format!("{}{scope_suffix}", summary_parts.join(" · "));

    Some(NlPlan {
        original: trimmed.to_string(),
        summary,
        expanded_query: bw_query.clone(),
        version_code: version_code.clone(),
        scope_label,
        action: NlAction::Search {
            version_code,
            query: bw_query,
            limit_books: scope_books,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expands_greek_morph_and_book_scope() {
        let eng = Engine::new();
        let plan = expand_natural_language(&eng, "aorist participles of believe in Romans", "N1904")
            .expect("should expand");
        assert_eq!(plan.version_code, "N1904");
        assert_eq!(plan.expanded_query, ".πιστεύω@vpa*");
        assert_eq!(plan.scope_label.as_deref(), Some("Romans"));
        match plan.action {
            NlAction::Search { limit_books, .. } => assert_eq!(limit_books, Some(vec![45])),
            _ => panic!("expected Search"),
        }
    }

    #[test]
    fn expands_hebrew_stem_in_genesis() {
        let eng = Engine::new();
        let plan = expand_natural_language(&eng, "qal verbs of create in Genesis", "BSB")
            .expect("should expand");
        assert_eq!(plan.version_code, "WLC");
        assert_eq!(plan.expanded_query, ".ברא@vq*");
        assert_eq!(plan.scope_label.as_deref(), Some("Genesis"));
    }

    #[test]
    fn expands_proximity_in_paul() {
        let eng = Engine::new();
        let plan = expand_natural_language(&eng, "grace within 5 words of faith in Paul", "BSB")
            .expect("should expand");
        assert_eq!(plan.version_code, "BSB");
        assert_eq!(plan.expanded_query, ".grace faith;5");
        assert_eq!(plan.scope_label.as_deref(), Some("Pauline Epistles"));
    }

    #[test]
    fn expands_church_fathers_intent() {
        let eng = Engine::new();
        let plan = expand_natural_language(&eng, "what did Chrysostom say about John 1:1?", "N1904")
            .expect("should expand");
        match plan.action {
            NlAction::JumpAndTab { verse_id, tab, author_filter } => {
                assert_eq!(verse_id, VerseId::new(43, 1, 1).raw());
                assert_eq!(tab, "commentary");
                assert_eq!(author_filter.as_deref(), Some("Chrysostom"));
            }
            _ => panic!("expected JumpAndTab"),
        }
    }

    #[test]
    fn expands_granville_sharp_to_gse() {
        let eng = Engine::new();
        let plan = expand_natural_language(&eng, "find Granville Sharp constructions in Titus", "N1904")
            .expect("should expand");
        match plan.action {
            NlAction::Gse { query } => {
                assert_eq!(query.version_code, "N1904");
                assert_eq!(query.limit_books, Some(vec![56]));
            }
            _ => panic!("expected Gse"),
        }
    }

    #[test]
    fn preserves_direct_bw9_syntax() {
        let eng = Engine::new();
        assert!(expand_natural_language(&eng, ".agapaw kosmos", "N1904").is_none());
        assert!(expand_natural_language(&eng, "jn 3:16", "N1904").is_none());
        assert!(expand_natural_language(&eng, "d lxx", "N1904").is_none());
    }
}
