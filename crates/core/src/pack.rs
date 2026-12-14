use std::borrow::Cow;
use std::collections::HashMap;
use roaring::RoaringBitmap;
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::canon::VerseId;
use crate::morph::MorphBits;
use crate::normalize::extract_gloss_keywords;

pub const PACK_MAGIC: &[u8; 4] = b"SPK1";

#[derive(Debug, Error)]
pub enum PackError {
    #[error("Invalid pack magic header")]
    InvalidMagic,
    #[error("Serialization error: {0}")]
    Bincode(#[from] bincode::Error),
    #[error("Unknown pack kind")]
    WrongKind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PackKind {
    BibleText,
    Lexicon,
    CrossRefs,
    Commentary,
    Entities,
    Syntax,
    Collation,
    AncientCorpus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackManifest {
    pub id: String,
    pub code: String,
    pub title: String,
    pub kind: PackKind,
    pub language: String,
    pub is_rtl: bool,
    pub has_morphology: bool,
    pub license: String,
    pub attribution: String,
    pub source_url: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct VerseSpan {
    pub verse_id: VerseId,
    pub token_start: u32,
    pub token_len: u16,
}

/// Serializable compact representation of a biblical text corpus.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextPackData {
    pub manifest: PackManifest,
    pub strings: Vec<String>,
    pub verses: Vec<VerseSpan>,
    pub surface_ids: Vec<u32>,
    pub norm_ids: Vec<u32>,
    pub lemma_ids: Vec<u32>,
    pub norm_lemma_ids: Vec<u32>,
    pub after_ids: Vec<u32>,
    pub gloss_ids: Vec<u32>,
    pub morph_code_ids: Vec<u32>,
    pub morph_bits: Vec<u64>,
    pub strong_ids: Vec<u32>,
    pub domain_ids: Vec<u32>,
    pub syntax_role_ids: Vec<u32>,
    pub token_verse_idx: Vec<u32>,
}

/// Runtime loaded TextPack with prebuilt Roaring inverted indexes for sub-millisecond queries.
pub struct TextPack {
    pub data: TextPackData,
    pub verse_lookup: HashMap<VerseId, u32>,
    pub chapter_verses: HashMap<(u8, u16), Vec<u32>>,
    pub book_verses: HashMap<u8, RoaringBitmap>,
    pub all_verses: RoaringBitmap,
    pub lemma_verses: HashMap<u32, RoaringBitmap>,
    pub lemma_tokens: HashMap<u32, Vec<u32>>,
    pub norm_verses: HashMap<u32, RoaringBitmap>,
    pub norm_tokens: HashMap<u32, Vec<u32>>,
    pub strong_verses: HashMap<u32, RoaringBitmap>,
    pub strong_tokens: HashMap<u32, Vec<u32>>,
    pub str_to_id: HashMap<String, u32>,
}

impl TextPack {
    pub fn from_data(data: TextPackData) -> Self {
        let mut verse_lookup = HashMap::with_capacity(data.verses.len());
        let mut chapter_verses: HashMap<(u8, u16), Vec<u32>> = HashMap::with_capacity(1200);
        let mut book_verses: HashMap<u8, RoaringBitmap> = HashMap::with_capacity(66);
        let mut all_verses = RoaringBitmap::new();

        for (idx, vs) in data.verses.iter().enumerate() {
            let vid = vs.verse_id;
            verse_lookup.insert(vid, idx as u32);
            chapter_verses
                .entry((vid.book(), vid.chapter()))
                .or_default()
                .push(idx as u32);
            all_verses.insert(vid.raw());
            book_verses.entry(vid.book()).or_default().insert(vid.raw());
        }
        for list in chapter_verses.values_mut() {
            list.sort_by_key(|&i| data.verses[i as usize].verse_id);
        }

        let mut str_to_id = HashMap::with_capacity(data.strings.len());
        for (i, s) in data.strings.iter().enumerate() {
            str_to_id.insert(s.clone(), i as u32);
        }

        let mut lemma_verses: HashMap<u32, RoaringBitmap> = HashMap::new();
        let mut lemma_tokens: HashMap<u32, Vec<u32>> = HashMap::new();
        let mut norm_verses: HashMap<u32, RoaringBitmap> = HashMap::new();
        let mut norm_tokens: HashMap<u32, Vec<u32>> = HashMap::new();
        let mut strong_verses: HashMap<u32, RoaringBitmap> = HashMap::new();
        let mut strong_tokens: HashMap<u32, Vec<u32>> = HashMap::new();

        let n_tokens = data.surface_ids.len();
        for tid in 0..n_tokens {
            let vidx = data.token_verse_idx[tid] as usize;
            let vraw = data.verses[vidx].verse_id.raw();
            let tid_u32 = tid as u32;

            let nid = data.norm_ids[tid];
            if nid != 0 {
                norm_verses.entry(nid).or_default().insert(vraw);
                norm_tokens.entry(nid).or_default().push(tid_u32);
            }

            let nlid = data.norm_lemma_ids[tid];
            if nlid != 0 {
                lemma_verses.entry(nlid).or_default().insert(vraw);
                lemma_tokens.entry(nlid).or_default().push(tid_u32);
            }

            let sid = data.strong_ids[tid];
            if sid != 0 {
                strong_verses.entry(sid).or_default().insert(vraw);
                strong_tokens.entry(sid).or_default().push(tid_u32);
            }
        }

        Self {
            data,
            verse_lookup,
            chapter_verses,
            book_verses,
            all_verses,
            lemma_verses,
            lemma_tokens,
            norm_verses,
            norm_tokens,
            strong_verses,
            strong_tokens,
            str_to_id,
        }
    }

    pub fn to_bytes(data: &TextPackData) -> Result<Vec<u8>, PackError> {
        let mut out = Vec::with_capacity(1024 * 64);
        out.extend_from_slice(PACK_MAGIC);
        out.push(0u8);
        bincode::serialize_into(&mut out, data)?;
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, PackError> {
        if bytes.len() < 5 || &bytes[0..4] != PACK_MAGIC {
            return Err(PackError::InvalidMagic);
        }
        if bytes[4] != 0u8 {
            return Err(PackError::WrongKind);
        }
        let data: TextPackData = bincode::deserialize(&bytes[5..])?;
        Ok(Self::from_data(data))
    }

    #[inline]
    pub fn s(&self, id: u32) -> &str {
        self.data.strings.get(id as usize).map(|s| s.as_str()).unwrap_or("")
    }

    #[inline]
    pub fn morph_bits(&self, tid: u32) -> MorphBits {
        MorphBits(self.data.morph_bits[tid as usize])
    }

    pub fn verse_text(&self, verse_id: VerseId) -> Option<String> {
        let &vidx = self.verse_lookup.get(&verse_id)?;
        let span = self.data.verses[vidx as usize];
        let lang = self.data.manifest.language.as_str();
        let mut out = String::new();
        for tid in span.token_start..(span.token_start + span.token_len as u32) {
            out.push_str(self.s(self.data.surface_ids[tid as usize]));
            let after = normalize_token_after(lang, self.s(self.data.after_ids[tid as usize]));
            out.push_str(&after);
        }
        Some(out.trim_end().to_string())
    }
}

/// Normalize MACULA `@after` separators so post-punctuation spaces are preserved idempotently
/// while unspaced morpheme joins and maqaf hyphens remain intact.
pub fn normalize_token_after<'a>(language: &str, raw_after: &'a str) -> Cow<'a, str> {
    if matches!(language, "grc" | "el" | "greek") {
        if raw_after.is_empty() || raw_after.ends_with(char::is_whitespace) {
            return Cow::Borrowed(raw_after);
        }
        if raw_after == "—" {
            return Cow::Borrowed(" — ");
        }
        return Cow::Owned(format!("{raw_after} "));
    }
    if matches!(language, "heb" | "hbo" | "he" | "hebrew") {
        return match raw_after {
            "" | " " | "־" | "׃" => Cow::Borrowed(raw_after),
            "׀" => Cow::Borrowed(" ׀ "),
            "ס" => Cow::Borrowed(" ס "),
            "פ" => Cow::Borrowed(" פ "),
            "׃ס" => Cow::Borrowed("׃ ס"),
            "׃פ" => Cow::Borrowed("׃ פ"),
            _ => Cow::Borrowed(raw_after),
        };
    }
    Cow::Borrowed(raw_after)
}

/// Structured lexicon entry (UBS SDGNT/SDBH, Abbott-Smith, etc.).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LexiconSense {
    pub domain: String,
    pub glosses: Vec<String>,
    pub definition: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LexiconEntry {
    pub headword: String,
    pub norm_headword: String,
    pub strongs: Vec<String>,
    pub summary: String,
    pub senses: Vec<LexiconSense>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LexiconPackData {
    pub manifest: PackManifest,
    pub entries: Vec<LexiconEntry>,
}

pub struct LexiconPack {
    pub data: LexiconPackData,
    pub by_norm: HashMap<String, Vec<usize>>,
    pub by_strong: HashMap<String, Vec<usize>>,
    pub by_domain: HashMap<String, Vec<usize>>,
}

impl LexiconPack {
    pub fn from_data(data: LexiconPackData) -> Self {
        let mut by_norm: HashMap<String, Vec<usize>> = HashMap::with_capacity(data.entries.len());
        let mut by_strong: HashMap<String, Vec<usize>> = HashMap::with_capacity(data.entries.len());
        let mut by_domain: HashMap<String, Vec<usize>> = HashMap::new();
        for (idx, e) in data.entries.iter().enumerate() {
            if !e.norm_headword.is_empty() {
                by_norm.entry(e.norm_headword.clone()).or_default().push(idx);
            }
            for st in &e.strongs {
                by_strong.entry(st.to_ascii_uppercase()).or_default().push(idx);
            }
            for s in &e.senses {
                if !s.domain.is_empty() {
                    let list = by_domain.entry(s.domain.clone()).or_default();
                    if list.last().copied() != Some(idx) {
                        list.push(idx);
                    }
                }
            }
        }
        Self { data, by_norm, by_strong, by_domain }
    }

    pub fn to_bytes(data: &LexiconPackData) -> Result<Vec<u8>, PackError> {
        let mut out = Vec::with_capacity(1024 * 64);
        out.extend_from_slice(PACK_MAGIC);
        out.push(1u8);
        bincode::serialize_into(&mut out, data)?;
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, PackError> {
        if bytes.len() < 5 || &bytes[0..4] != PACK_MAGIC {
            return Err(PackError::InvalidMagic);
        }
        if bytes[4] != 1u8 {
            return Err(PackError::WrongKind);
        }
        let data: LexiconPackData = bincode::deserialize(&bytes[5..])?;
        Ok(Self::from_data(data))
    }

    pub fn lookup(&self, norm_lemma: &str, strong: &str) -> Vec<&LexiconEntry> {
        let mut out = Vec::new();
        let mut seen = Vec::new();
        if !norm_lemma.is_empty() {
            if let Some(idxs) = self.by_norm.get(norm_lemma) {
                for &i in idxs {
                    seen.push(i);
                    out.push(&self.data.entries[i]);
                }
            }
        }
        if out.is_empty() && !strong.is_empty() {
            let key = strong.to_ascii_uppercase();
            if let Some(idxs) = self.by_strong.get(&key) {
                for &i in idxs {
                    if !seen.contains(&i) {
                        out.push(&self.data.entries[i]);
                    }
                }
            }
        }
        out
    }

    pub fn search_headwords(&self, query: &str, limit: usize) -> Vec<&LexiconEntry> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return Vec::new();
        }
        let mut exact = Vec::new();
        let mut partial = Vec::new();
        for e in &self.data.entries {
            if e.norm_headword == q
                || e.headword.to_lowercase() == q
                || e.strongs.iter().any(|s| s.eq_ignore_ascii_case(&q))
            {
                exact.push(e);
            } else if e.norm_headword.contains(&q)
                || e.summary.to_lowercase().contains(&q)
                || e.senses.iter().any(|s| s.domain.to_lowercase().contains(&q))
            {
                if partial.len() < limit {
                    partial.push(e);
                }
            }
        }
        exact.extend(partial);
        exact.truncate(limit);
        exact
    }
}

/// Tag 2: Ranked Cross-Reference Pack (OpenBible / Treasury of Scripture Knowledge)
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct CrossRefEdge {
    pub to_start: u32,
    pub to_end: u32,
    pub votes: i16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CrossRefPackData {
    pub manifest: PackManifest,
    /// Sorted by from_verse_id
    pub entries: Vec<(u32, Vec<CrossRefEdge>)>,
}

pub struct CrossRefPack {
    pub data: CrossRefPackData,
}

impl CrossRefPack {
    pub fn to_bytes(data: &CrossRefPackData) -> Result<Vec<u8>, PackError> {
        let mut out = Vec::with_capacity(1024 * 64);
        out.extend_from_slice(PACK_MAGIC);
        out.push(2u8);
        bincode::serialize_into(&mut out, data)?;
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, PackError> {
        if bytes.len() < 5 || &bytes[0..4] != PACK_MAGIC {
            return Err(PackError::InvalidMagic);
        }
        if bytes[4] != 2u8 {
            return Err(PackError::WrongKind);
        }
        let data: CrossRefPackData = bincode::deserialize(&bytes[5..])?;
        Ok(Self { data })
    }

    pub fn get(&self, verse_id: u32) -> &[CrossRefEdge] {
        match self.data.entries.binary_search_by_key(&verse_id, |&(v, _)| v) {
            Ok(idx) => &self.data.entries[idx].1,
            Err(_) => &[],
        }
    }
}

/// Tag 3: Verse-Indexed Ancient Commentaries / Church Fathers Pack
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommentaryItem {
    pub author_id: u16,
    pub work: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommentaryAuthor {
    pub name: String,
    pub era: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommentaryPackData {
    pub manifest: PackManifest,
    pub authors: Vec<CommentaryAuthor>,
    /// Sorted by verse_id
    pub entries: Vec<(u32, Vec<CommentaryItem>)>,
}

pub struct CommentaryPack {
    pub data: CommentaryPackData,
}

impl CommentaryPack {
    pub fn to_bytes(data: &CommentaryPackData) -> Result<Vec<u8>, PackError> {
        let mut out = Vec::with_capacity(1024 * 64);
        out.extend_from_slice(PACK_MAGIC);
        out.push(3u8);
        bincode::serialize_into(&mut out, data)?;
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, PackError> {
        if bytes.len() < 5 || &bytes[0..4] != PACK_MAGIC {
            return Err(PackError::InvalidMagic);
        }
        if bytes[4] != 3u8 {
            return Err(PackError::WrongKind);
        }
        let data: CommentaryPackData = bincode::deserialize(&bytes[5..])?;
        Ok(Self { data })
    }

    pub fn get(&self, verse_id: u32) -> &[CommentaryItem] {
        match self.data.entries.binary_search_by_key(&verse_id, |&(v, _)| v) {
            Ok(idx) => &self.data.entries[idx].1,
            Err(_) => &[],
        }
    }
}

/// Tag 4: Biblical People, Places & Entities Pack (STEPBible TIPNR)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntityEntry {
    pub id: String,
    pub name: String,
    pub kind: String, // "Person", "Place", "Other"
    pub description: String,
    pub strong: String,
    pub verses: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EntityPackData {
    pub manifest: PackManifest,
    pub entities: Vec<EntityEntry>,
}

pub struct EntityPack {
    pub data: EntityPackData,
    pub by_verse: HashMap<u32, Vec<u32>>,
}

impl EntityPack {
    pub fn from_data(data: EntityPackData) -> Self {
        let mut by_verse: HashMap<u32, Vec<u32>> = HashMap::new();
        for (idx, ent) in data.entities.iter().enumerate() {
            for &v in &ent.verses {
                by_verse.entry(v).or_default().push(idx as u32);
            }
        }
        Self { data, by_verse }
    }

    pub fn to_bytes(data: &EntityPackData) -> Result<Vec<u8>, PackError> {
        let mut out = Vec::with_capacity(1024 * 64);
        out.extend_from_slice(PACK_MAGIC);
        out.push(4u8);
        bincode::serialize_into(&mut out, data)?;
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, PackError> {
        if bytes.len() < 5 || &bytes[0..4] != PACK_MAGIC {
            return Err(PackError::InvalidMagic);
        }
        if bytes[4] != 4u8 {
            return Err(PackError::WrongKind);
        }
        let data: EntityPackData = bincode::deserialize(&bytes[5..])?;
        Ok(Self::from_data(data))
    }

    pub fn for_verse(&self, verse_id: u32) -> Vec<&EntityEntry> {
        self.by_verse
            .get(&verse_id)
            .map(|idxs| idxs.iter().map(|&i| &self.data.entities[i as usize]).collect())
            .unwrap_or_default()
    }

    pub fn search(&self, q: &str, limit: usize) -> Vec<&EntityEntry> {
        let ql = q.trim().to_lowercase();
        if ql.is_empty() {
            return Vec::new();
        }
        let mut ranked: Vec<(u8, usize, &EntityEntry)> = Vec::new();
        for e in &self.data.entities {
            let nl = e.name.to_lowercase();
            let tier = if nl == ql {
                0
            } else if nl.starts_with(&ql) {
                1
            } else if nl.contains(&ql) {
                2
            } else if e.description.to_lowercase().contains(&ql) {
                3
            } else {
                continue;
            };
            ranked.push((tier, e.verses.len(), e));
        }
        ranked.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.cmp(&a.1)));
        ranked.into_iter().take(limit).map(|(_, _, e)| e).collect()
    }
}

/// Hierarchical OpenText/MACULA clause & phrase syntax node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyntaxNode {
    pub node_type: String,   // "cl", "np", "vp", "pp", "ap", "advp", "conj", "w"
    pub role: String,        // "s", "v", "vc", "o", "io", "p", "adv", "o2", "apposition", etc.
    pub rule: String,        // e.g. "P-VC-S", "Conj3CL", "DetNP", "PrepNp"
    pub clause_type: String, // e.g. "nominal", "verbal", "relative", "participial"
    pub surface: String,
    pub lemma: String,
    pub gloss: String,
    pub morph: String,
    pub strong: String,
    pub xml_id: String,      // e.g. "n43001001005"
    pub referent: String,    // pronoun antecedent xml_id(s)
    pub subjref: String,     // implicit verbal subject xml_id(s)
    pub frame: String,       // valence argument frame
    pub children: Vec<SyntaxNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VerseSyntax {
    pub verse_id: u32,
    pub language: String,
    pub sentence_text: String,
    pub root: SyntaxNode,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyntaxPackData {
    pub manifest: PackManifest,
    pub verses: Vec<VerseSyntax>,
}

pub struct SyntaxPack {
    pub data: SyntaxPackData,
    pub by_verse: HashMap<u32, u32>,
}

impl SyntaxPack {
    pub fn from_data(data: SyntaxPackData) -> Self {
        let mut by_verse = HashMap::with_capacity(data.verses.len());
        for (i, v) in data.verses.iter().enumerate() {
            by_verse.insert(v.verse_id, i as u32);
        }
        Self { data, by_verse }
    }

    pub fn to_bytes(data: &SyntaxPackData) -> Result<Vec<u8>, PackError> {
        let mut out = Vec::with_capacity(1024 * 64);
        out.extend_from_slice(PACK_MAGIC);
        out.push(5u8);
        bincode::serialize_into(&mut out, data)?;
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, PackError> {
        if bytes.len() < 5 || &bytes[0..4] != PACK_MAGIC {
            return Err(PackError::InvalidMagic);
        }
        if bytes[4] != 5u8 {
            return Err(PackError::WrongKind);
        }
        let data: SyntaxPackData = bincode::deserialize(&bytes[5..])?;
        Ok(Self::from_data(data))
    }

    pub fn for_verse(&self, verse_id: u32) -> Option<&VerseSyntax> {
        let &idx = self.by_verse.get(&verse_id)?;
        self.data.verses.get(idx as usize)
    }
}

/// Tag 6: Per-Witness Ancient Manuscript Collation Pack (CNTR Electronic Transcriptions)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WitnessMeta {
    pub code: String,
    pub siglum: String,
    pub name: String,
    pub date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WitnessReading {
    pub witness_idx: u8,
    pub page: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollationPackData {
    pub manifest: PackManifest,
    pub witnesses: Vec<WitnessMeta>,
    /// Sorted by verse_id
    pub verses: Vec<(u32, Vec<WitnessReading>)>,
}

pub struct CollationPack {
    pub data: CollationPackData,
}

impl CollationPack {
    pub fn to_bytes(data: &CollationPackData) -> Result<Vec<u8>, PackError> {
        let mut out = Vec::with_capacity(1024 * 64);
        out.extend_from_slice(PACK_MAGIC);
        out.push(6u8);
        bincode::serialize_into(&mut out, data)?;
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, PackError> {
        if bytes.len() < 5 || &bytes[0..4] != PACK_MAGIC {
            return Err(PackError::InvalidMagic);
        }
        if bytes[4] != 6u8 {
            return Err(PackError::WrongKind);
        }
        let data: CollationPackData = bincode::deserialize(&bytes[5..])?;
        Ok(Self { data })
    }

    pub fn get(&self, verse_id: u32) -> &[WitnessReading] {
        match self.data.verses.binary_search_by_key(&verse_id, |&(v, _)| v) {
            Ok(idx) => &self.data.verses[idx].1,
            Err(_) => &[],
        }
    }
}

/// Tag 7: Extra-biblical Ancient Original-Language Corpus Pack (Pre-Biblical, Second Temple, Papyri, Post-Biblical)
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct CorpusPassageSpan {
    pub passage_id: u32,
    pub ref_id: u32,
    pub work_id: u32,
    pub stratum_id: u32,
    pub stratum_order: u8,
    pub date_min: i16,
    pub date_max: i16,
    pub genre_id: u32,
    pub token_start: u32,
    pub token_len: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CorpusPackData {
    pub manifest: PackManifest,
    pub epoch: String,
    pub strings: Vec<String>,
    pub passages: Vec<CorpusPassageSpan>,
    pub surface_ids: Vec<u32>,
    pub lemma_ids: Vec<u32>,
    pub norm_lemma_ids: Vec<u32>,
    pub gloss_ids: Vec<u32>,
    pub morph_code_ids: Vec<u32>,
    pub head_deltas: Vec<i16>,
    pub deprel_ids: Vec<u32>,
    pub token_passage_idx: Vec<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CorpusTokenView {
    pub surface: String,
    pub lemma: String,
    pub gloss: String,
    pub morph: String,
    pub deprel: String,
}

pub struct CorpusPack {
    pub data: CorpusPackData,
    pub lemma_passages: HashMap<u32, RoaringBitmap>,
    pub gloss_passages: HashMap<String, RoaringBitmap>,
    pub str_to_id: HashMap<String, u32>,
    pub passage_lookup: HashMap<u32, usize>,
}

impl CorpusPack {
    pub fn from_data(data: CorpusPackData) -> Self {
        let mut str_to_id = HashMap::with_capacity(data.strings.len());
        for (i, s) in data.strings.iter().enumerate() {
            str_to_id.insert(s.clone(), i as u32);
        }

        let mut passage_lookup = HashMap::with_capacity(data.passages.len());
        for (pidx, p) in data.passages.iter().enumerate() {
            passage_lookup.insert(p.passage_id, pidx);
        }

        let mut lemma_passages: HashMap<u32, RoaringBitmap> = HashMap::new();
        let mut gloss_passages: HashMap<String, RoaringBitmap> = HashMap::new();

        let n_tokens = data.surface_ids.len();
        for tid in 0..n_tokens {
            let pidx = data.token_passage_idx[tid] as u32;
            let nlid = data.norm_lemma_ids[tid];
            if nlid != 0 {
                lemma_passages.entry(nlid).or_default().insert(pidx);
            }
            let gid = data.gloss_ids[tid];
            if gid != 0 {
                if let Some(gloss) = data.strings.get(gid as usize) {
                    for kw in extract_gloss_keywords(gloss) {
                        gloss_passages.entry(kw).or_default().insert(pidx);
                    }
                }
            }
        }

        Self {
            data,
            lemma_passages,
            gloss_passages,
            str_to_id,
            passage_lookup,
        }
    }

    pub fn to_bytes(data: &CorpusPackData) -> Result<Vec<u8>, PackError> {
        let mut out = Vec::with_capacity(1024 * 64);
        out.extend_from_slice(PACK_MAGIC);
        out.push(7u8);
        bincode::serialize_into(&mut out, data)?;
        Ok(out)
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self, PackError> {
        if bytes.len() < 5 || &bytes[0..4] != PACK_MAGIC {
            return Err(PackError::InvalidMagic);
        }
        if bytes[4] != 7u8 {
            return Err(PackError::WrongKind);
        }
        let data: CorpusPackData = bincode::deserialize(&bytes[5..])?;
        Ok(Self::from_data(data))
    }

    #[inline]
    pub fn s(&self, id: u32) -> &str {
        self.data.strings.get(id as usize).map(|s| s.as_str()).unwrap_or("")
    }

    pub fn passage_text(&self, pidx: usize) -> String {
        let Some(span) = self.data.passages.get(pidx) else {
            return String::new();
        };
        let end = (span.token_start as usize + span.token_len as usize).min(self.data.surface_ids.len());
        let mut out = String::new();
        for tid in (span.token_start as usize)..end {
            let surf = self.s(self.data.surface_ids[tid]);
            if !surf.is_empty() {
                if !out.is_empty() {
                    out.push(' ');
                }
                out.push_str(surf);
            }
        }
        out
    }

    pub fn passage_tokens(&self, pidx: usize) -> Vec<CorpusTokenView> {
        let Some(span) = self.data.passages.get(pidx) else {
            return Vec::new();
        };
        let end = (span.token_start as usize + span.token_len as usize).min(self.data.surface_ids.len());
        let mut out = Vec::with_capacity(end.saturating_sub(span.token_start as usize));
        for tid in (span.token_start as usize)..end {
            out.push(CorpusTokenView {
                surface: self.s(self.data.surface_ids[tid]).to_string(),
                lemma: self.s(self.data.lemma_ids[tid]).to_string(),
                gloss: self.s(self.data.gloss_ids[tid]).to_string(),
                morph: self.s(self.data.morph_code_ids[tid]).to_string(),
                deprel: self.s(self.data.deprel_ids[tid]).to_string(),
            });
        }
        out
    }
}

/// Helper for compiler to deduplicate strings cleanly (ID 0 is always "").
pub struct StringInterner {
    pub strings: Vec<String>,
    map: HashMap<String, u32>,
}

impl Default for StringInterner {
    fn default() -> Self {
        let mut map = HashMap::new();
        map.insert(String::new(), 0);
        Self {
            strings: vec![String::new()],
            map,
        }
    }
}

impl StringInterner {
    pub fn intern(&mut self, s: &str) -> u32 {
        if let Some(&id) = self.map.get(s) {
            return id;
        }
        let id = self.strings.len() as u32;
        self.strings.push(s.to_string());
        self.map.insert(s.to_string(), id);
        id
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_greek_after_spacing_and_idempotency() {
        let cases = [
            ("", ""),
            (" ", " "),
            (",", ", "),
            (".", ". "),
            ("·", "· "),
            (";", "; "),
            ("’", "’ "),
            ("—", " — "),
        ];
        for (raw, expected) in cases {
            let once = normalize_token_after("grc", raw);
            assert_eq!(once.as_ref(), expected, "raw={raw:?}");
            let twice = normalize_token_after("grc", once.as_ref());
            assert_eq!(twice.as_ref(), expected, "idempotency failed for {raw:?}");
        }
    }

    #[test]
    fn normalize_hebrew_after_spacing_and_idempotency() {
        let cases = [
            ("", ""),
            (" ", " "),
            ("־", "־"),
            ("׃", "׃"),
            ("׀", " ׀ "),
            ("ס", " ס "),
            ("פ", " פ "),
            ("׃ס", "׃ ס"),
            ("׃פ", "׃ פ"),
        ];
        for (raw, expected) in cases {
            let once = normalize_token_after("heb", raw);
            assert_eq!(once.as_ref(), expected, "raw={raw:?}");
            let twice = normalize_token_after("heb", once.as_ref());
            assert_eq!(twice.as_ref(), expected, "idempotency failed for {raw:?}");
        }
    }

    #[test]
    fn real_packs_john_3_16_and_gen_1_5_spacing() {
        let decode_pack = |rel: &str| -> Option<TextPack> {
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(rel);
            if !path.exists() {
                return None;
            }
            let compressed = std::fs::read(&path).unwrap();
            let raw = if compressed.starts_with(b"SPK1") {
                compressed
            } else {
                zstd::decode_all(compressed.as_slice()).unwrap()
            };
            Some(TextPack::from_bytes(&raw).unwrap())
        };

        if let Some(pack) = decode_pack("../../apps/web/public/packs/n1904.spack") {
            let jhn_3_16 = pack.verse_text(VerseId::new(43, 3, 16)).unwrap();
            assert_eq!(
                jhn_3_16,
                "Οὕτως γὰρ ἠγάπησεν ὁ Θεὸς τὸν κόσμον, ὥστε τὸν Υἱὸν τὸν μονογενῆ ἔδωκεν, ἵνα πᾶς ὁ πιστεύων εἰς αὐτὸν μὴ ἀπόληται ἀλλ’ ἔχῃ ζωὴν αἰώνιον."
            );
            let mat_9_6 = pack.verse_text(VerseId::new(40, 9, 6)).unwrap();
            assert!(mat_9_6.contains("ἁμαρτίας — τότε"), "mat_9_6={mat_9_6}");
        }

        if let Some(pack) = decode_pack("../../apps/web/public/packs/wlc.spack") {
            let gen_1_5 = pack.verse_text(VerseId::new(1, 1, 5)).unwrap();
            assert!(gen_1_5.contains("אֱלֹהִ֤ים ׀ לָאוֹר֙"), "gen_1_5={gen_1_5}");
            assert!(!gen_1_5.contains("עַל ־"), "maqaf should remain unspaced");
        }
    }
}
