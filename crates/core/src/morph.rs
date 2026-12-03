use serde::{Deserialize, Serialize};

/// Bitpacked 64-bit morphological representation for single-instruction matching.
///
/// Layout:
/// - bits  0..4  (4 bits): Lang (0=None, 1=Greek, 2=Hebrew, 3=Aramaic, 4=Other)
/// - bits  4..9  (5 bits): POS
/// - bits  9..14 (5 bits): Tense / Conjugation
/// - bits 14..19 (5 bits): Voice / Hebrew Stem (Binyan)
/// - bits 19..23 (4 bits): Mood
/// - bits 23..27 (4 bits): Case
/// - bits 27..30 (3 bits): Gender
/// - bits 30..33 (3 bits): Number
/// - bits 33..36 (3 bits): Person
/// - bits 36..39 (3 bits): State (Abs/Const/Det)
/// - bits 39..42 (3 bits): Degree (Pos/Comp/Super)
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct MorphBits(pub u64);

pub const SHIFT_LANG: u32 = 0;
pub const MASK_LANG: u64 = 0xF << SHIFT_LANG;

pub const SHIFT_POS: u32 = 4;
pub const MASK_POS: u64 = 0x1F << SHIFT_POS;

pub const SHIFT_TENSE: u32 = 9;
pub const MASK_TENSE: u64 = 0x1F << SHIFT_TENSE;

pub const SHIFT_VOICE: u32 = 14;
pub const MASK_VOICE: u64 = 0x1F << SHIFT_VOICE;

pub const SHIFT_MOOD: u32 = 19;
pub const MASK_MOOD: u64 = 0xF << SHIFT_MOOD;

pub const SHIFT_CASE: u32 = 23;
pub const MASK_CASE: u64 = 0xF << SHIFT_CASE;

pub const SHIFT_GENDER: u32 = 27;
pub const MASK_GENDER: u64 = 0x7 << SHIFT_GENDER;

pub const SHIFT_NUMBER: u32 = 30;
pub const MASK_NUMBER: u64 = 0x7 << SHIFT_NUMBER;

pub const SHIFT_PERSON: u32 = 33;
pub const MASK_PERSON: u64 = 0x7 << SHIFT_PERSON;

pub const SHIFT_STATE: u32 = 36;
pub const MASK_STATE: u64 = 0x7 << SHIFT_STATE;

pub const SHIFT_DEGREE: u32 = 39;
pub const MASK_DEGREE: u64 = 0x7 << SHIFT_DEGREE;

// Languages
pub const LANG_NONE: u64 = 0;
pub const LANG_GREEK: u64 = 1;
pub const LANG_HEBREW: u64 = 2;
pub const LANG_ARAMAIC: u64 = 3;
pub const LANG_ENGLISH: u64 = 4;

// POS
pub const POS_NOUN: u64 = 1;
pub const POS_VERB: u64 = 2;
pub const POS_ADJ: u64 = 3;
pub const POS_ADV: u64 = 4;
pub const POS_CONJ: u64 = 5;
pub const POS_PREP: u64 = 6;
pub const POS_DET: u64 = 7;
pub const POS_PRON: u64 = 8;
pub const POS_PART: u64 = 9;
pub const POS_INTERJ: u64 = 10;
pub const POS_NUM: u64 = 11;
pub const POS_SUFFIX: u64 = 12;

// Tense / Hebrew Conjugation
pub const TENSE_PRES: u64 = 1;
pub const TENSE_IMPF: u64 = 2;
pub const TENSE_FUT: u64 = 3;
pub const TENSE_AOR: u64 = 4;
pub const TENSE_PERF: u64 = 5;
pub const TENSE_PLUP: u64 = 6;
pub const TENSE_QATAL: u64 = 7;
pub const TENSE_YIQTOL: u64 = 8;
pub const TENSE_WAYYIQTOL: u64 = 9;
pub const TENSE_WEQATAL: u64 = 10;
pub const TENSE_HEB_IMPV: u64 = 11;
pub const TENSE_INF_ABS: u64 = 12;
pub const TENSE_INF_CONST: u64 = 13;
pub const TENSE_HEB_PTCP: u64 = 14;
pub const TENSE_HEB_PTCP_PASS: u64 = 15;

// Voice / Hebrew Stem (Binyan)
pub const VOICE_ACT: u64 = 1;
pub const VOICE_MID: u64 = 2;
pub const VOICE_PASS: u64 = 3;
pub const VOICE_MIDPASS: u64 = 4;
pub const STEM_QAL: u64 = 5;
pub const STEM_NIPHAL: u64 = 6;
pub const STEM_PIEL: u64 = 7;
pub const STEM_PUAL: u64 = 8;
pub const STEM_HIPHIL: u64 = 9;
pub const STEM_HOPHAL: u64 = 10;
pub const STEM_HITHPAEL: u64 = 11;
pub const STEM_POLEL: u64 = 12;
pub const STEM_PEAL: u64 = 13;
pub const STEM_PAEL: u64 = 14;
pub const STEM_HAPHEL: u64 = 15;
pub const STEM_ITHPEEL: u64 = 16;

// Mood
pub const MOOD_IND: u64 = 1;
pub const MOOD_SUBJ: u64 = 2;
pub const MOOD_OPT: u64 = 3;
pub const MOOD_IMPV: u64 = 4;
pub const MOOD_INF: u64 = 5;
pub const MOOD_PTCP: u64 = 6;

// Case
pub const CASE_NOM: u64 = 1;
pub const CASE_GEN: u64 = 2;
pub const CASE_DAT: u64 = 3;
pub const CASE_ACC: u64 = 4;
pub const CASE_VOC: u64 = 5;

// Gender
pub const GEN_MASC: u64 = 1;
pub const GEN_FEM: u64 = 2;
pub const GEN_NEUT: u64 = 3;
pub const GEN_COMMON: u64 = 4;
pub const GEN_BOTH: u64 = 5;

// Number
pub const NUM_SG: u64 = 1;
pub const NUM_PL: u64 = 2;
pub const NUM_DUAL: u64 = 3;

// Person
pub const PER_1: u64 = 1;
pub const PER_2: u64 = 2;
pub const PER_3: u64 = 3;

// State
pub const STATE_ABS: u64 = 1;
pub const STATE_CONST: u64 = 2;
pub const STATE_DET: u64 = 3;

// Degree
pub const DEG_COMP: u64 = 1;
pub const DEG_SUPER: u64 = 2;

impl MorphBits {
    #[inline]
    pub const fn matches(self, mask: u64, expected: u64) -> bool {
        (self.0 & mask) == expected
    }

    #[inline]
    pub const fn pos(self) -> u64 {
        (self.0 & MASK_POS) >> SHIFT_POS
    }

    #[inline]
    pub const fn agrees_on_mask(self, other: Self, agree_mask: u64) -> bool {
        // Every requested bitfield must be non-zero in both and identical
        ((self.0 ^ other.0) & agree_mask) == 0 && (self.0 & agree_mask) != 0
    }

    /// Returns a compact syntax-color category for BW9-style Morphology Color Filters.
    pub fn color_tag(self) -> &'static str {
        let lang = (self.0 & MASK_LANG) >> SHIFT_LANG;
        let pos = self.pos();
        let tense = (self.0 & MASK_TENSE) >> SHIFT_TENSE;
        let voice = (self.0 & MASK_VOICE) >> SHIFT_VOICE;
        let mood = (self.0 & MASK_MOOD) >> SHIFT_MOOD;

        if lang == LANG_HEBREW || lang == LANG_ARAMAIC {
            if pos == POS_VERB {
                return match voice {
                    STEM_QAL | STEM_PEAL => "m-heb-qal",
                    STEM_NIPHAL | STEM_ITHPEEL => "m-heb-niphal",
                    STEM_PIEL | STEM_PUAL | STEM_PAEL => "m-heb-piel",
                    STEM_HIPHIL | STEM_HOPHAL | STEM_HAPHEL => "m-heb-hiphil",
                    STEM_HITHPAEL => "m-heb-hithpael",
                    _ => "m-verb-other",
                };
            }
            if pos == POS_NOUN && ((self.0 & MASK_STATE) >> SHIFT_STATE) == STATE_CONST {
                return "m-const";
            }
            return "";
        }

        if pos == POS_VERB {
            return match mood {
                MOOD_IMPV => "m-impv",
                MOOD_PTCP => "m-ptcp",
                MOOD_SUBJ | MOOD_OPT => "m-subj",
                MOOD_INF => "m-inf",
                _ => match tense {
                    TENSE_AOR => "m-aor",
                    TENSE_PERF | TENSE_PLUP => "m-perf",
                    TENSE_PRES | TENSE_IMPF => "m-pres",
                    TENSE_FUT => "m-fut",
                    _ => "m-verb-other",
                },
            };
        }
        ""
    }

    pub fn from_macula_greek(
        class: &str,
        person: &str,
        number: &str,
        gender: &str,
        case: &str,
        tense: &str,
        voice: &str,
        mood: &str,
        degree: &str,
    ) -> Self {
        let mut bits = LANG_GREEK << SHIFT_LANG;

        let pos = match class {
            "noun" => POS_NOUN,
            "verb" => POS_VERB,
            "adj" => POS_ADJ,
            "adv" => POS_ADV,
            "conj" => POS_CONJ,
            "prep" => POS_PREP,
            "det" => POS_DET,
            "pron" => POS_PRON,
            "ptcl" | "part" => POS_PART,
            "intj" => POS_INTERJ,
            "num" => POS_NUM,
            _ => 0,
        };
        bits |= pos << SHIFT_POS;

        let t = match tense {
            "present" => TENSE_PRES,
            "imperfect" => TENSE_IMPF,
            "future" => TENSE_FUT,
            "aorist" => TENSE_AOR,
            "perfect" => TENSE_PERF,
            "pluperfect" => TENSE_PLUP,
            _ => 0,
        };
        bits |= t << SHIFT_TENSE;

        let v = match voice {
            "active" => VOICE_ACT,
            "middle" => VOICE_MID,
            "passive" => VOICE_PASS,
            "middlepassive" | "middle/passive" => VOICE_MIDPASS,
            _ => 0,
        };
        bits |= v << SHIFT_VOICE;

        let m = match mood {
            "indicative" => MOOD_IND,
            "subjunctive" => MOOD_SUBJ,
            "optative" => MOOD_OPT,
            "imperative" => MOOD_IMPV,
            "infinitive" => MOOD_INF,
            "participle" => MOOD_PTCP,
            _ => 0,
        };
        bits |= m << SHIFT_MOOD;

        let c = match case {
            "nominative" => CASE_NOM,
            "genitive" => CASE_GEN,
            "dative" => CASE_DAT,
            "accusative" => CASE_ACC,
            "vocative" => CASE_VOC,
            _ => 0,
        };
        bits |= c << SHIFT_CASE;

        let g = match gender {
            "masculine" => GEN_MASC,
            "feminine" => GEN_FEM,
            "neuter" => GEN_NEUT,
            _ => 0,
        };
        bits |= g << SHIFT_GENDER;

        let n = match number {
            "singular" => NUM_SG,
            "plural" => NUM_PL,
            _ => 0,
        };
        bits |= n << SHIFT_NUMBER;

        let p = match person {
            "first" | "1" => PER_1,
            "second" | "2" => PER_2,
            "third" | "3" => PER_3,
            _ => 0,
        };
        bits |= p << SHIFT_PERSON;

        let d = match degree {
            "comparative" => DEG_COMP,
            "superlative" => DEG_SUPER,
            _ => 0,
        };
        bits |= d << SHIFT_DEGREE;

        Self(bits)
    }

    /// Parses Rahlfs 1935 LXX morphology codes (e.g. `V.AAI3S`, `V.PAPNSN`, `N.DSF`, `RA.NSM`, `A.NSM`, `P`, `C`).
    pub fn from_lxx_code(code: &str) -> Self {
        let mut bits = LANG_GREEK << SHIFT_LANG;
        let trimmed = code.trim();
        if trimmed.is_empty() {
            return Self(bits);
        }
        let (head, tail) = trimmed.split_once('.').unwrap_or((trimmed, ""));
        let pos = match head {
            "N" | "N1" | "N2" | "N3" => POS_NOUN,
            "V" => POS_VERB,
            "A" | "A1" | "A3" => POS_ADJ,
            "D" => POS_ADV,
            "C" => POS_CONJ,
            "P" => POS_PREP,
            "RA" => POS_DET,
            "RD" | "RI" | "RP" | "RR" | "RX" => POS_PRON,
            "X" => POS_PART,
            "I" => POS_INTERJ,
            "M" => POS_NUM,
            _ => 0,
        };
        bits |= pos << SHIFT_POS;

        let tc: Vec<char> = tail.chars().collect();
        if pos == POS_VERB {
            if let Some(&t0) = tc.first() {
                let t = match t0 {
                    'P' => TENSE_PRES,
                    'I' => TENSE_IMPF,
                    'F' => TENSE_FUT,
                    'A' => TENSE_AOR,
                    'X' | 'R' => TENSE_PERF,
                    'Y' | 'L' => TENSE_PLUP,
                    _ => 0,
                };
                bits |= t << SHIFT_TENSE;
            }
            if let Some(&v0) = tc.get(1) {
                let v = match v0 {
                    'A' => VOICE_ACT,
                    'M' => VOICE_MID,
                    'P' => VOICE_PASS,
                    'D' | 'E' | 'O' => VOICE_MIDPASS,
                    _ => 0,
                };
                bits |= v << SHIFT_VOICE;
            }
            if let Some(&m0) = tc.get(2) {
                let m = match m0 {
                    'I' => MOOD_IND,
                    'S' => MOOD_SUBJ,
                    'O' => MOOD_OPT,
                    'D' | 'M' => MOOD_IMPV,
                    'N' => MOOD_INF,
                    'P' => MOOD_PTCP,
                    _ => 0,
                };
                bits |= m << SHIFT_MOOD;
            }
            // Remaining: either Person+Number (3S) or Case+Number+Gender (NSN)
            for (idx, &ch) in tc.iter().enumerate().skip(3) {
                match ch {
                    '1' => bits |= PER_1 << SHIFT_PERSON,
                    '2' => bits |= PER_2 << SHIFT_PERSON,
                    '3' => bits |= PER_3 << SHIFT_PERSON,
                    'N' if idx == 3 => bits |= CASE_NOM << SHIFT_CASE,
                    'G' => bits |= CASE_GEN << SHIFT_CASE,
                    'D' => bits |= CASE_DAT << SHIFT_CASE,
                    'A' => bits |= CASE_ACC << SHIFT_CASE,
                    'V' => bits |= CASE_VOC << SHIFT_CASE,
                    'S' => bits |= NUM_SG << SHIFT_NUMBER,
                    'P' => bits |= NUM_PL << SHIFT_NUMBER,
                    'M' => bits |= GEN_MASC << SHIFT_GENDER,
                    'F' => bits |= GEN_FEM << SHIFT_GENDER,
                    'N' if idx > 3 => bits |= GEN_NEUT << SHIFT_GENDER,
                    _ => {}
                }
            }
        } else if !tc.is_empty() {
            // Nominal: [Case][Number][Gender] e.g. DSF, NSM, ASN
            if let Some(&c0) = tc.first() {
                let c = match c0 {
                    'N' => CASE_NOM,
                    'G' => CASE_GEN,
                    'D' => CASE_DAT,
                    'A' => CASE_ACC,
                    'V' => CASE_VOC,
                    _ => 0,
                };
                bits |= c << SHIFT_CASE;
            }
            if let Some(&n0) = tc.get(1) {
                let n = match n0 {
                    'S' => NUM_SG,
                    'P' => NUM_PL,
                    _ => 0,
                };
                bits |= n << SHIFT_NUMBER;
            }
            if let Some(&g0) = tc.get(2) {
                let g = match g0 {
                    'M' => GEN_MASC,
                    'F' => GEN_FEM,
                    'N' => GEN_NEUT,
                    _ => 0,
                };
                bits |= g << SHIFT_GENDER;
            }
        }
        Self(bits)
    }

    /// Parses CNTR SR.tsv morphology (`Role`, `Morphology` 7-char fixed string: Mood Tense Voice Person Case Gender Number).
    pub fn from_cntr_sr(role: &str, morph: &str) -> Self {
        let mut bits = LANG_GREEK << SHIFT_LANG;
        let pos = match role {
            "N" => POS_NOUN,
            "V" => POS_VERB,
            "A" => POS_ADJ,
            "D" => POS_ADV,
            "C" => POS_CONJ,
            "P" => POS_PREP,
            "E" => POS_DET,
            "R" => POS_PRON,
            "T" => POS_PART,
            "I" => POS_INTERJ,
            _ => 0,
        };
        bits |= pos << SHIFT_POS;
        let c: Vec<char> = morph.chars().collect();
        if c.len() >= 7 {
            let m = match c[0] {
                'I' => MOOD_IND,
                'S' => MOOD_SUBJ,
                'O' => MOOD_OPT,
                'M' => MOOD_IMPV,
                'N' => MOOD_INF,
                'P' => MOOD_PTCP,
                _ => 0,
            };
            let t = match c[1] {
                'P' => TENSE_PRES,
                'I' => TENSE_IMPF,
                'F' => TENSE_FUT,
                'A' => TENSE_AOR,
                'E' => TENSE_PERF,
                'L' => TENSE_PLUP,
                _ => 0,
            };
            let v = match c[2] {
                'A' => VOICE_ACT,
                'M' => VOICE_MID,
                'P' => VOICE_PASS,
                _ => 0,
            };
            let p = match c[3] {
                '1' => PER_1,
                '2' => PER_2,
                '3' => PER_3,
                _ => 0,
            };
            let ca = match c[4] {
                'N' => CASE_NOM,
                'G' => CASE_GEN,
                'D' => CASE_DAT,
                'A' => CASE_ACC,
                'V' => CASE_VOC,
                _ => 0,
            };
            let g = match c[5] {
                'M' => GEN_MASC,
                'F' => GEN_FEM,
                'N' => GEN_NEUT,
                _ => 0,
            };
            let n = match c[6] {
                'S' => NUM_SG,
                'P' => NUM_PL,
                _ => 0,
            };
            bits |= (m << SHIFT_MOOD)
                | (t << SHIFT_TENSE)
                | (v << SHIFT_VOICE)
                | (p << SHIFT_PERSON)
                | (ca << SHIFT_CASE)
                | (g << SHIFT_GENDER)
                | (n << SHIFT_NUMBER);
        }
        Self(bits)
    }

    pub fn from_macula_hebrew(
        lang: &str,
        pos_col: &str,
        class_col: &str,
        stem: &str,
        type_col: &str,
        person: &str,
        gender: &str,
        number: &str,
        state: &str,
    ) -> Self {
        let mut bits = if lang.eq_ignore_ascii_case("A") {
            LANG_ARAMAIC << SHIFT_LANG
        } else {
            LANG_HEBREW << SHIFT_LANG
        };

        let pos = match pos_col {
            "noun" => POS_NOUN,
            "verb" => POS_VERB,
            "adjective" => POS_ADJ,
            "adverb" => POS_ADV,
            "conjunction" => POS_CONJ,
            "preposition" => POS_PREP,
            "pronoun" => POS_PRON,
            "particle" => match class_col {
                "art" => POS_DET,
                "intj" => POS_INTERJ,
                _ => POS_PART,
            },
            "suffix" => POS_SUFFIX,
            _ => match class_col {
                "noun" => POS_NOUN,
                "verb" => POS_VERB,
                "adj" => POS_ADJ,
                "adv" => POS_ADV,
                "cj" => POS_CONJ,
                "prep" => POS_PREP,
                "art" => POS_DET,
                "pron" => POS_PRON,
                "num" => POS_NUM,
                "intj" => POS_INTERJ,
                _ => 0,
            },
        };
        bits |= pos << SHIFT_POS;

        let t = match type_col {
            "qatal" | "perfect" => TENSE_QATAL,
            "yiqtol" | "imperfect" | "jussive" | "cohortative" => TENSE_YIQTOL,
            "wayyiqtol" | "sequential imperfect" => TENSE_WAYYIQTOL,
            "weqatal" | "sequential perfect" => TENSE_WEQATAL,
            "imperative" => TENSE_HEB_IMPV,
            "infinitive absolute" => TENSE_INF_ABS,
            "infinitive construct" => TENSE_INF_CONST,
            "participle active" | "participle" => TENSE_HEB_PTCP,
            "participle passive" => TENSE_HEB_PTCP_PASS,
            _ => 0,
        };
        bits |= t << SHIFT_TENSE;

        let st = match stem.to_ascii_lowercase().as_str() {
            "qal" => STEM_QAL,
            "niphal" => STEM_NIPHAL,
            "piel" => STEM_PIEL,
            "pual" => STEM_PUAL,
            "hiphil" => STEM_HIPHIL,
            "hophal" => STEM_HOPHAL,
            "hithpael" => STEM_HITHPAEL,
            "polel" | "polal" | "poel" => STEM_POLEL,
            "peal" => STEM_PEAL,
            "pael" => STEM_PAEL,
            "haphel" | "aphel" => STEM_HAPHEL,
            "ithpeel" | "hithpeel" | "ithpaal" => STEM_ITHPEEL,
            _ => 0,
        };
        bits |= st << SHIFT_VOICE;

        let g = match gender {
            "masculine" => GEN_MASC,
            "feminine" => GEN_FEM,
            "common" => GEN_COMMON,
            "both" => GEN_BOTH,
            _ => 0,
        };
        bits |= g << SHIFT_GENDER;

        let n = match number {
            "singular" => NUM_SG,
            "plural" => NUM_PL,
            "dual" => NUM_DUAL,
            _ => 0,
        };
        bits |= n << SHIFT_NUMBER;

        let p = match person {
            "first" | "1" => PER_1,
            "second" | "2" => PER_2,
            "third" | "3" => PER_3,
            _ => 0,
        };
        bits |= p << SHIFT_PERSON;

        let s = match state {
            "absolute" => STATE_ABS,
            "construct" => STATE_CONST,
            "determined" => STATE_DET,
            _ => 0,
        };
        bits |= s << SHIFT_STATE;

        Self(bits)
    }

    pub fn format_human(self) -> String {
        let mut parts: Vec<&'static str> = Vec::with_capacity(6);
        let lang = (self.0 & MASK_LANG) >> SHIFT_LANG;
        let pos = self.pos();
        let tense = (self.0 & MASK_TENSE) >> SHIFT_TENSE;
        let voice = (self.0 & MASK_VOICE) >> SHIFT_VOICE;
        let mood = (self.0 & MASK_MOOD) >> SHIFT_MOOD;
        let case = (self.0 & MASK_CASE) >> SHIFT_CASE;
        let gender = (self.0 & MASK_GENDER) >> SHIFT_GENDER;
        let number = (self.0 & MASK_NUMBER) >> SHIFT_NUMBER;
        let person = (self.0 & MASK_PERSON) >> SHIFT_PERSON;
        let state = (self.0 & MASK_STATE) >> SHIFT_STATE;
        let degree = (self.0 & MASK_DEGREE) >> SHIFT_DEGREE;

        if lang == LANG_ARAMAIC {
            parts.push("Aramaic");
        }
        let pos_s = match pos {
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
            _ => "",
        };
        if !pos_s.is_empty() {
            parts.push(pos_s);
        }

        let voice_s = match voice {
            VOICE_ACT => "Active",
            VOICE_MID => "Middle",
            VOICE_PASS => "Passive",
            VOICE_MIDPASS => "Mid/Pass",
            STEM_QAL => "Qal",
            STEM_NIPHAL => "Niphal",
            STEM_PIEL => "Piel",
            STEM_PUAL => "Pual",
            STEM_HIPHIL => "Hiphil",
            STEM_HOPHAL => "Hophal",
            STEM_HITHPAEL => "Hithpael",
            STEM_POLEL => "Polel",
            STEM_PEAL => "Peal",
            STEM_PAEL => "Pael",
            STEM_HAPHEL => "Haphel",
            STEM_ITHPEEL => "Ithpeel",
            _ => "",
        };
        let tense_s = match tense {
            TENSE_PRES => "Present",
            TENSE_IMPF => "Imperfect",
            TENSE_FUT => "Future",
            TENSE_AOR => "Aorist",
            TENSE_PERF => "Perfect",
            TENSE_PLUP => "Pluperfect",
            TENSE_QATAL => "Qatal (Perf)",
            TENSE_YIQTOL => "Yiqtol (Impf)",
            TENSE_WAYYIQTOL => "Wayyiqtol",
            TENSE_WEQATAL => "Weqatal",
            TENSE_HEB_IMPV => "Imperative",
            TENSE_INF_ABS => "Inf. Absolute",
            TENSE_INF_CONST => "Inf. Construct",
            TENSE_HEB_PTCP => "Participle",
            TENSE_HEB_PTCP_PASS => "Pass. Participle",
            _ => "",
        };
        let mood_s = match mood {
            MOOD_IND => "Indicative",
            MOOD_SUBJ => "Subjunctive",
            MOOD_OPT => "Optative",
            MOOD_IMPV => "Imperative",
            MOOD_INF => "Infinitive",
            MOOD_PTCP => "Participle",
            _ => "",
        };

        if lang == LANG_HEBREW || lang == LANG_ARAMAIC {
            if !voice_s.is_empty() { parts.push(voice_s); }
            if !tense_s.is_empty() { parts.push(tense_s); }
        } else {
            if !tense_s.is_empty() { parts.push(tense_s); }
            if !voice_s.is_empty() { parts.push(voice_s); }
            if !mood_s.is_empty() { parts.push(mood_s); }
        }

        let per_s = match person {
            PER_1 => "1st",
            PER_2 => "2nd",
            PER_3 => "3rd",
            _ => "",
        };
        let case_s = match case {
            CASE_NOM => "Nominative",
            CASE_GEN => "Genitive",
            CASE_DAT => "Dative",
            CASE_ACC => "Accusative",
            CASE_VOC => "Vocative",
            _ => "",
        };
        let num_s = match number {
            NUM_SG => "Singular",
            NUM_PL => "Plural",
            NUM_DUAL => "Dual",
            _ => "",
        };
        let gen_s = match gender {
            GEN_MASC => "Masculine",
            GEN_FEM => "Feminine",
            GEN_NEUT => "Neuter",
            GEN_COMMON => "Common",
            GEN_BOTH => "Both",
            _ => "",
        };
        let state_s = match state {
            STATE_ABS => "Absolute",
            STATE_CONST => "Construct",
            STATE_DET => "Determined",
            _ => "",
        };
        let deg_s = match degree {
            DEG_COMP => "Comparative",
            DEG_SUPER => "Superlative",
            _ => "",
        };

        for s in [per_s, case_s, num_s, gen_s, state_s, deg_s] {
            if !s.is_empty() {
                parts.push(s);
            }
        }
        parts.join(" · ")
    }
}

/// Compiles a BibleWorks-style morphological query code (e.g. `vipa*`, `vpa*`, `ngsm`, `vq*3ms`)
/// into a `(mask, expected)` pair for O(1) bitwise filtering.
pub fn compile_morph_pattern(pattern: &str, is_hebrew: bool, is_aramaic: bool) -> (u64, u64) {
    let mut mask: u64 = 0;
    let mut expected: u64 = 0;

    if is_aramaic {
        mask |= MASK_LANG;
        expected |= LANG_ARAMAIC << SHIFT_LANG;
    }

    let p = pattern.trim().to_ascii_lowercase();
    if p.is_empty() || p == "*" {
        return (mask, expected);
    }

    let chars: Vec<char> = p.chars().collect();
    if let Some(&c0) = chars.first() {
        let pos = match c0 {
            'n' => Some(POS_NOUN),
            'v' => Some(POS_VERB),
            'a' | 'j' => Some(POS_ADJ),
            'b' | 'd' => Some(POS_ADV),
            'c' => Some(POS_CONJ),
            'p' => Some(POS_PREP),
            't' => Some(POS_DET),
            'r' => Some(POS_PRON),
            'x' => Some(POS_PART),
            'i' => Some(POS_INTERJ),
            _ => None,
        };
        if let Some(val) = pos {
            mask |= MASK_POS;
            expected |= val << SHIFT_POS;
        }
    }

    if is_hebrew || is_aramaic {
        let pos_c = chars.first().copied().unwrap_or('*');
        if pos_c == 'v' {
            if let Some(&c1) = chars.get(1) {
                let stem = match c1 {
                    'q' => Some(STEM_QAL),
                    'n' => Some(STEM_NIPHAL),
                    'p' => Some(STEM_PIEL),
                    'u' => Some(STEM_PUAL),
                    'h' => Some(STEM_HIPHIL),
                    'o' => Some(STEM_HOPHAL),
                    't' => Some(STEM_HITHPAEL),
                    _ => None,
                };
                if let Some(v) = stem {
                    mask |= MASK_VOICE;
                    expected |= v << SHIFT_VOICE;
                }
            }
            if let Some(&c2) = chars.get(2) {
                let conj = match c2 {
                    'p' | 'q' => Some(TENSE_QATAL),
                    'i' | 'y' => Some(TENSE_YIQTOL),
                    'w' => Some(TENSE_WAYYIQTOL),
                    'm' | 'v' => Some(TENSE_HEB_IMPV),
                    'r' => Some(TENSE_HEB_PTCP),
                    's' => Some(TENSE_HEB_PTCP_PASS),
                    'a' => Some(TENSE_INF_ABS),
                    'c' => Some(TENSE_INF_CONST),
                    _ => None,
                };
                if let Some(v) = conj {
                    mask |= MASK_TENSE;
                    expected |= v << SHIFT_TENSE;
                }
            }
            for &ch in chars.iter().skip(3) {
                match ch {
                    '1' => { mask |= MASK_PERSON; expected |= PER_1 << SHIFT_PERSON; }
                    '2' => { mask |= MASK_PERSON; expected |= PER_2 << SHIFT_PERSON; }
                    '3' => { mask |= MASK_PERSON; expected |= PER_3 << SHIFT_PERSON; }
                    'm' => { mask |= MASK_GENDER; expected |= GEN_MASC << SHIFT_GENDER; }
                    'f' => { mask |= MASK_GENDER; expected |= GEN_FEM << SHIFT_GENDER; }
                    'c' => { mask |= MASK_GENDER; expected |= GEN_COMMON << SHIFT_GENDER; }
                    's' => { mask |= MASK_NUMBER; expected |= NUM_SG << SHIFT_NUMBER; }
                    'p' => { mask |= MASK_NUMBER; expected |= NUM_PL << SHIFT_NUMBER; }
                    'd' => { mask |= MASK_NUMBER; expected |= NUM_DUAL << SHIFT_NUMBER; }
                    _ => {}
                }
            }
        } else {
            for (idx, &ch) in chars.iter().enumerate().skip(1) {
                match ch {
                    'm' => { mask |= MASK_GENDER; expected |= GEN_MASC << SHIFT_GENDER; }
                    'f' => { mask |= MASK_GENDER; expected |= GEN_FEM << SHIFT_GENDER; }
                    's' => { mask |= MASK_NUMBER; expected |= NUM_SG << SHIFT_NUMBER; }
                    'p' => { mask |= MASK_NUMBER; expected |= NUM_PL << SHIFT_NUMBER; }
                    'd' => { mask |= MASK_NUMBER; expected |= NUM_DUAL << SHIFT_NUMBER; }
                    'a' if idx >= 2 => { mask |= MASK_STATE; expected |= STATE_ABS << SHIFT_STATE; }
                    'c' if idx >= 2 => { mask |= MASK_STATE; expected |= STATE_CONST << SHIFT_STATE; }
                    _ => {}
                }
            }
        }
    } else {
        let clean: Vec<char> = chars.into_iter().filter(|&c| c != '-').collect();
        let pos_c = clean.first().copied().unwrap_or('*');
        if pos_c == 'v' {
            if let Some(&c1) = clean.get(1) {
                let mood = match c1 {
                    'i' => Some(MOOD_IND),
                    's' => Some(MOOD_SUBJ),
                    'o' => Some(MOOD_OPT),
                    'm' => Some(MOOD_IMPV),
                    'n' => Some(MOOD_INF),
                    'p' => Some(MOOD_PTCP),
                    _ => None,
                };
                if let Some(v) = mood {
                    mask |= MASK_MOOD;
                    expected |= v << SHIFT_MOOD;
                }
            }
            if let Some(&c2) = clean.get(2) {
                let tense = match c2 {
                    'p' => Some(TENSE_PRES),
                    'i' => Some(TENSE_IMPF),
                    'f' => Some(TENSE_FUT),
                    'a' => Some(TENSE_AOR),
                    'r' | 'x' => Some(TENSE_PERF),
                    'l' | 'y' => Some(TENSE_PLUP),
                    _ => None,
                };
                if let Some(v) = tense {
                    mask |= MASK_TENSE;
                    expected |= v << SHIFT_TENSE;
                }
            }
            if let Some(&c3) = clean.get(3) {
                let voice = match c3 {
                    'a' => Some(VOICE_ACT),
                    'm' => Some(VOICE_MID),
                    'p' => Some(VOICE_PASS),
                    'e' => Some(VOICE_MIDPASS),
                    _ => None,
                };
                if let Some(v) = voice {
                    mask |= MASK_VOICE;
                    expected |= v << SHIFT_VOICE;
                }
            }
            for &ch in clean.iter().skip(4) {
                match ch {
                    '1' => { mask |= MASK_PERSON; expected |= PER_1 << SHIFT_PERSON; }
                    '2' => { mask |= MASK_PERSON; expected |= PER_2 << SHIFT_PERSON; }
                    '3' => { mask |= MASK_PERSON; expected |= PER_3 << SHIFT_PERSON; }
                    'n' => { mask |= MASK_CASE; expected |= CASE_NOM << SHIFT_CASE; }
                    'g' => { mask |= MASK_CASE; expected |= CASE_GEN << SHIFT_CASE; }
                    'd' => { mask |= MASK_CASE; expected |= CASE_DAT << SHIFT_CASE; }
                    'a' => { mask |= MASK_CASE; expected |= CASE_ACC << SHIFT_CASE; }
                    'v' => { mask |= MASK_CASE; expected |= CASE_VOC << SHIFT_CASE; }
                    's' => { mask |= MASK_NUMBER; expected |= NUM_SG << SHIFT_NUMBER; }
                    'p' => { mask |= MASK_NUMBER; expected |= NUM_PL << SHIFT_NUMBER; }
                    'm' => { mask |= MASK_GENDER; expected |= GEN_MASC << SHIFT_GENDER; }
                    'f' => { mask |= MASK_GENDER; expected |= GEN_FEM << SHIFT_GENDER; }
                    _ => {}
                }
            }
        } else {
            for (idx, &ch) in clean.iter().enumerate().skip(1) {
                match ch {
                    'n' if idx == 1 => { mask |= MASK_CASE; expected |= CASE_NOM << SHIFT_CASE; }
                    'g' => { mask |= MASK_CASE; expected |= CASE_GEN << SHIFT_CASE; }
                    'd' => { mask |= MASK_CASE; expected |= CASE_DAT << SHIFT_CASE; }
                    'a' => { mask |= MASK_CASE; expected |= CASE_ACC << SHIFT_CASE; }
                    'v' => { mask |= MASK_CASE; expected |= CASE_VOC << SHIFT_CASE; }
                    's' => { mask |= MASK_NUMBER; expected |= NUM_SG << SHIFT_NUMBER; }
                    'p' => { mask |= MASK_NUMBER; expected |= NUM_PL << SHIFT_NUMBER; }
                    'm' => { mask |= MASK_GENDER; expected |= GEN_MASC << SHIFT_GENDER; }
                    'f' => { mask |= MASK_GENDER; expected |= GEN_FEM << SHIFT_GENDER; }
                    'n' if idx >= 2 => { mask |= MASK_GENDER; expected |= GEN_NEUT << SHIFT_GENDER; }
                    _ => {}
                }
            }
        }
    }

    (mask, expected)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_greek_morph_matching() {
        let bits = MorphBits::from_macula_greek(
            "verb", "third", "singular", "", "", "aorist", "active", "indicative", "",
        );
        let (mask, exp) = compile_morph_pattern("viaa3s", false, false);
        assert!(bits.matches(mask, exp));
        assert_eq!(bits.color_tag(), "m-aor");
    }

    #[test]
    fn test_lxx_and_cntr_morph() {
        let lxx = MorphBits::from_lxx_code("V.AAI3S");
        let (mask, exp) = compile_morph_pattern("viaa3s", false, false);
        assert!(lxx.matches(mask, exp));

        let sr = MorphBits::from_cntr_sr("V", "IAA3..S");
        assert!(sr.matches(mask, exp));
    }

    #[test]
    fn test_morph_agreement() {
        let art = MorphBits::from_macula_greek("det", "", "singular", "masculine", "genitive", "", "", "", "");
        let noun = MorphBits::from_macula_greek("noun", "", "singular", "masculine", "genitive", "", "", "", "");
        let agree_mask = MASK_CASE | MASK_GENDER | MASK_NUMBER;
        assert!(art.agrees_on_mask(noun, agree_mask));
    }
}
