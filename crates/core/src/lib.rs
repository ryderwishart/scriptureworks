pub mod analysis;
pub mod autocomplete;
pub mod canon;
pub mod gse;
pub mod morph;
pub mod nl;
pub mod normalize;
pub mod pack;
pub mod query;
pub mod thematic;
pub mod tools;

use std::collections::HashMap;
use serde::{Deserialize, Serialize};

use crate::analysis::{
    compute_lexical_profile, diff_verse_words, inspect_token, CorpusLexicalProfile, DiffSpan,
    TokenAnalysis,
};
use crate::canon::{book_name, VerseId, BOOKS};
use crate::gse::{execute_gse, gse_presets, GsePreset, GseQuery};
use crate::normalize::strip_hebrew_cantillation;
use crate::pack::{
    CollationPack, CommentaryAuthor, CommentaryPack, CorpusPack, CrossRefPack, EntityEntry,
    EntityPack, LexiconEntry, LexiconPack, PackError, PackManifest, SyntaxPack, TextPack,
    VerseSyntax,
};
use crate::query::{execute_search, parse_command_line, CommandAction, SearchResult};
use crate::thematic::{
    compute_distributional_neighbors, compute_itf_analysis, compute_semantic_neighborhood,
    extract_thematic_graph, format_date_range, lookup_lemma_meta_batch, search_thematic_subgraph,
    AncientPassageView, DistributionalNeighbors, ItfAnalysis, ItfQuery, LemmaMetaInfo,
    SemanticNeighborhoodGraph, SubgraphQuery, SubgraphSearchResult, ThematicFormationGraph,
};
use crate::tools::{
    build_variant_report, combine_verse_lists, combine_word_lists, extract_word_list,
    find_related_verses, synopsis_catalog, RelatedVerse, SetOp, SynopsisPericope, VariantReport,
    WordListFilter, WordListItem,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TokenView {
    pub token_id: u32,
    pub surface: String,
    pub after: String,
    pub lemma: String,
    pub gloss: String,
    pub morph_code: String,
    pub morph_color: String,
    pub strong: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VerseView {
    pub pack_code: String,
    pub language: String,
    pub is_rtl: bool,
    pub has_morphology: bool,
    pub verse_id: u32,
    pub reference: String,
    pub tokens: Vec<TokenView>,
    pub plain_text: String,
    pub diff_spans: Option<Vec<DiffSpan>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChapterView {
    pub pack_code: String,
    pub book_id: u8,
    pub book_name: String,
    pub chapter: u16,
    pub is_rtl: bool,
    pub has_morphology: bool,
    pub verses: Vec<VerseView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DisplayOptions {
    pub show_hebrew_vowels: bool,
    pub show_hebrew_cantillation: bool,
    pub show_greek_accents: bool,
    pub diff_against_first: bool,
}

impl Default for DisplayOptions {
    fn default() -> Self {
        Self {
            show_hebrew_vowels: true,
            show_hebrew_cantillation: false,
            show_greek_accents: true,
            diff_against_first: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CrossRefView {
    pub to_start: u32,
    pub to_end: u32,
    pub reference: String,
    pub votes: i16,
    pub preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommentaryView {
    pub author: String,
    pub era: String,
    pub work: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LexiconSearchHit {
    pub lexicon_code: String,
    pub lexicon_title: String,
    pub language: String,
    pub entry: LexiconEntry,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SynopsisColumnView {
    pub label: String,
    pub verses: Vec<VerseView>,
    pub original_verses: Vec<VerseView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CollationWitnessView {
    pub code: String,
    pub siglum: String,
    pub name: String,
    pub date: String,
    pub page: String,
    pub text: String,
    pub differs: bool,
    pub diff_spans: Vec<DiffSpan>,
}

pub struct Engine {
    pub(crate) packs: HashMap<String, TextPack>,
    pub(crate) pack_order: Vec<String>,
    pub(crate) lexicons: HashMap<String, LexiconPack>,
    pub(crate) lexicon_order: Vec<String>,
    pub(crate) ancient_corpora: HashMap<String, CorpusPack>,
    pub(crate) ancient_order: Vec<String>,
    pub(crate) cross_refs: Option<CrossRefPack>,
    commentaries: Option<CommentaryPack>,
    entities: Option<EntityPack>,
    syntax: Option<SyntaxPack>,
    collation: Option<CollationPack>,
}

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}

impl Engine {
    pub fn new() -> Self {
        Self {
            packs: HashMap::new(),
            pack_order: Vec::new(),
            lexicons: HashMap::new(),
            lexicon_order: Vec::new(),
            ancient_corpora: HashMap::new(),
            ancient_order: Vec::new(),
            cross_refs: None,
            commentaries: None,
            entities: None,
            syntax: None,
            collation: None,
        }
    }

    pub fn load_pack_bytes(&mut self, bytes: &[u8]) -> Result<PackManifest, PackError> {
        if bytes.len() < 5 || &bytes[0..4] != pack::PACK_MAGIC {
            return Err(PackError::InvalidMagic);
        }
        match bytes[4] {
            0 => self.load_text_pack_bytes(bytes),
            1 => self.load_lexicon_pack_bytes(bytes),
            2 => self.load_cross_ref_pack_bytes(bytes),
            3 => self.load_commentary_pack_bytes(bytes),
            4 => self.load_entity_pack_bytes(bytes),
            5 => self.load_syntax_pack_bytes(bytes),
            6 => self.load_collation_pack_bytes(bytes),
            7 => self.load_ancient_corpus_pack_bytes(bytes),
            _ => Err(PackError::WrongKind),
        }
    }

    pub fn load_text_pack_bytes(&mut self, bytes: &[u8]) -> Result<PackManifest, PackError> {
        let pack = TextPack::from_bytes(bytes)?;
        let manifest = pack.data.manifest.clone();
        let code = manifest.code.to_ascii_uppercase();
        if !self.packs.contains_key(&code) {
            self.pack_order.push(code.clone());
        }
        self.packs.insert(code, pack);
        Ok(manifest)
    }

    pub fn load_lexicon_pack_bytes(&mut self, bytes: &[u8]) -> Result<PackManifest, PackError> {
        let pack = LexiconPack::from_bytes(bytes)?;
        let manifest = pack.data.manifest.clone();
        let code = manifest.code.to_ascii_uppercase();
        if !self.lexicons.contains_key(&code) {
            self.lexicon_order.push(code.clone());
        }
        self.lexicons.insert(code, pack);
        Ok(manifest)
    }

    pub fn load_cross_ref_pack_bytes(&mut self, bytes: &[u8]) -> Result<PackManifest, PackError> {
        let pack = CrossRefPack::from_bytes(bytes)?;
        let manifest = pack.data.manifest.clone();
        self.cross_refs = Some(pack);
        Ok(manifest)
    }

    pub fn load_commentary_pack_bytes(&mut self, bytes: &[u8]) -> Result<PackManifest, PackError> {
        let pack = CommentaryPack::from_bytes(bytes)?;
        let manifest = pack.data.manifest.clone();
        self.commentaries = Some(pack);
        Ok(manifest)
    }

    pub fn load_entity_pack_bytes(&mut self, bytes: &[u8]) -> Result<PackManifest, PackError> {
        let pack = EntityPack::from_bytes(bytes)?;
        let manifest = pack.data.manifest.clone();
        self.entities = Some(pack);
        Ok(manifest)
    }

    pub fn load_syntax_pack_bytes(&mut self, bytes: &[u8]) -> Result<PackManifest, PackError> {
        let pack = SyntaxPack::from_bytes(bytes)?;
        let manifest = pack.data.manifest.clone();
        self.syntax = Some(pack);
        Ok(manifest)
    }

    pub fn load_collation_pack_bytes(&mut self, bytes: &[u8]) -> Result<PackManifest, PackError> {
        let pack = CollationPack::from_bytes(bytes)?;
        let manifest = pack.data.manifest.clone();
        self.collation = Some(pack);
        Ok(manifest)
    }

    pub fn load_ancient_corpus_pack_bytes(&mut self, bytes: &[u8]) -> Result<PackManifest, PackError> {
        let pack = CorpusPack::from_bytes(bytes)?;
        let manifest = pack.data.manifest.clone();
        let code = manifest.code.to_ascii_uppercase();
        if !self.ancient_corpora.contains_key(&code) {
            self.ancient_order.push(code.clone());
        }
        self.ancient_corpora.insert(code, pack);
        Ok(manifest)
    }

    pub fn list_ancient_packs(&self) -> Vec<PackManifest> {
        self.ancient_order
            .iter()
            .filter_map(|c| self.ancient_corpora.get(c).map(|p| p.data.manifest.clone()))
            .collect()
    }

    pub fn get_ancient_passage(&self, corpus_code: &str, passage_id: u32) -> Option<AncientPassageView> {
        let pack = self.ancient_corpora.get(&corpus_code.to_ascii_uppercase())?;
        let &pidx = pack.passage_lookup.get(&passage_id)?;
        let span = pack.data.passages.get(pidx)?;
        let text = pack.passage_text(pidx);
        let tokens = pack.passage_tokens(pidx);
        let m = &pack.data.manifest;
        Some(AncientPassageView {
            corpus_code: m.code.clone(),
            corpus_label: m.title.clone(),
            license: m.license.clone(),
            attribution: m.attribution.clone(),
            source_url: m.source_url.clone(),
            language: m.language.clone(),
            is_rtl: m.is_rtl,
            epoch: pack.data.epoch.clone(),
            reference: pack.s(span.ref_id).to_string(),
            work_title: pack.s(span.work_id).to_string(),
            stratum: pack.s(span.stratum_id).to_string(),
            genre: pack.s(span.genre_id).to_string(),
            date_label: format_date_range(span.date_min, span.date_max),
            text,
            tokens,
        })
    }

    pub fn get_syntax(&self, verse_id: VerseId) -> Option<VerseSyntax> {
        self.syntax.as_ref()?.for_verse(verse_id.raw()).cloned()
    }

    pub fn get_collation(&self, verse_id: VerseId) -> Vec<CollationWitnessView> {
        let Some(ref coll) = self.collation else {
            return Vec::new();
        };
        let readings = coll.get(verse_id.raw());
        if readings.is_empty() {
            return Vec::new();
        }
        let base_text = self
            .packs
            .get("N1904")
            .or_else(|| self.packs.get("SRGNT"))
            .and_then(|p| p.verse_text(verse_id))
            .unwrap_or_default();

        readings
            .iter()
            .filter_map(|r| {
                let meta = coll.data.witnesses.get(r.witness_idx as usize)?;
                let (differs, diff_spans) = diff_greek_collation(&base_text, &r.text);
                Some(CollationWitnessView {
                    code: meta.code.clone(),
                    siglum: meta.siglum.clone(),
                    name: meta.name.clone(),
                    date: meta.date.clone(),
                    page: r.page.clone(),
                    text: r.text.clone(),
                    differs,
                    diff_spans,
                })
            })
            .collect()
    }

    pub fn list_text_packs(&self) -> Vec<PackManifest> {
        self.pack_order
            .iter()
            .filter_map(|c| self.packs.get(c).map(|p| p.data.manifest.clone()))
            .collect()
    }

    pub fn list_lexicon_packs(&self) -> Vec<PackManifest> {
        self.lexicon_order
            .iter()
            .filter_map(|c| self.lexicons.get(c).map(|p| p.data.manifest.clone()))
            .collect()
    }

    pub fn list_all_manifests(&self) -> Vec<PackManifest> {
        let mut out = self.list_text_packs();
        out.extend(self.list_lexicon_packs());
        if let Some(ref p) = self.cross_refs { out.push(p.data.manifest.clone()); }
        if let Some(ref p) = self.commentaries { out.push(p.data.manifest.clone()); }
        if let Some(ref p) = self.entities { out.push(p.data.manifest.clone()); }
        if let Some(ref p) = self.syntax { out.push(p.data.manifest.clone()); }
        if let Some(ref p) = self.collation { out.push(p.data.manifest.clone()); }
        out.extend(self.list_ancient_packs());
        out
    }

    pub fn parse_command(&self, input: &str) -> Result<CommandAction, String> {
        parse_command_line(input, &self.pack_order)
    }

    pub fn expand_natural_language(
        &self,
        input: &str,
        active_version: &str,
    ) -> Option<crate::nl::NlPlan> {
        crate::nl::expand_natural_language(self, input, active_version)
    }

    pub fn autocomplete(
        &self,
        query: &str,
        active_version: &str,
    ) -> crate::autocomplete::AutocompleteResponse {
        crate::autocomplete::autocomplete(self, query, active_version)
    }

    pub fn search(
        &self,
        version_code: &str,
        query_input: &str,
        limit_books: Option<&[u8]>,
        max_results: usize,
    ) -> Result<SearchResult, String> {
        let code = version_code.to_ascii_uppercase();
        let pack = self.packs.get(&code).ok_or_else(|| format!("Version not loaded: {code}"))?;
        let action = parse_command_line(query_input, &self.pack_order)?;
        match action {
            CommandAction::Search(q) => Ok(execute_search(pack, &q, limit_books, max_results)),
            _ => Err("Input is not a search query".into()),
        }
    }

    pub fn run_gse(&self, query: &GseQuery, max_results: usize) -> Result<SearchResult, String> {
        let code = query.version_code.to_ascii_uppercase();
        let pack = self.packs.get(&code).ok_or_else(|| format!("Version not loaded: {code}"))?;
        execute_gse(pack, query, max_results)
    }

    pub fn gse_presets() -> Vec<GsePreset> {
        gse_presets()
    }

    pub fn extract_word_list(
        &self,
        version_code: &str,
        filter: &WordListFilter,
    ) -> Result<Vec<WordListItem>, String> {
        let code = version_code.to_ascii_uppercase();
        let pack = self.packs.get(&code).ok_or_else(|| format!("Version not loaded: {code}"))?;
        Ok(extract_word_list(pack, filter))
    }

    pub fn combine_word_lists(a: &[WordListItem], b: &[WordListItem], op: SetOp) -> Vec<WordListItem> {
        combine_word_lists(a, b, op)
    }

    pub fn combine_verse_lists(a: &[u32], b: &[u32], op: SetOp) -> Vec<u32> {
        combine_verse_lists(a, b, op)
    }

    pub fn get_related_verses(
        &self,
        version_code: &str,
        verse_id: VerseId,
        limit: usize,
    ) -> Vec<RelatedVerse> {
        let code = version_code.to_ascii_uppercase();
        let Some(pack) = self.packs.get(&code) else {
            return Vec::new();
        };
        find_related_verses(pack, verse_id, limit)
    }

    pub fn get_cross_refs(
        &self,
        verse_id: VerseId,
        preview_version: &str,
        limit: usize,
    ) -> Vec<CrossRefView> {
        let Some(ref xrefs) = self.cross_refs else {
            return Vec::new();
        };
        let preview_pack = self
            .packs
            .get(&preview_version.to_ascii_uppercase())
            .or_else(|| self.packs.get("BSB"));

        xrefs
            .get(verse_id.raw())
            .iter()
            .take(limit)
            .map(|e| {
                let s_vid = VerseId(e.to_start);
                let e_vid = VerseId(e.to_end);
                let reference = if e.to_start == e.to_end {
                    s_vid.format_short()
                } else {
                    format!("{}-{}", s_vid.format_short(), e_vid.verse())
                };
                let preview = preview_pack
                    .and_then(|p| p.verse_text(s_vid))
                    .unwrap_or_default();
                CrossRefView {
                    to_start: e.to_start,
                    to_end: e.to_end,
                    reference,
                    votes: e.votes,
                    preview,
                }
            })
            .collect()
    }

    pub fn get_commentaries(&self, verse_id: VerseId, author_filter: Option<&str>) -> Vec<CommentaryView> {
        let Some(ref comm) = self.commentaries else {
            return Vec::new();
        };
        comm.get(verse_id.raw())
            .iter()
            .filter_map(|item| {
                let auth = comm.data.authors.get(item.author_id as usize)?;
                if let Some(af) = author_filter {
                    if !af.is_empty() && !auth.name.eq_ignore_ascii_case(af) {
                        return None;
                    }
                }
                Some(CommentaryView {
                    author: auth.name.clone(),
                    era: auth.era.clone(),
                    work: item.work.clone(),
                    text: item.text.clone(),
                })
            })
            .collect()
    }

    pub fn list_commentary_authors(&self) -> Vec<CommentaryAuthor> {
        self.commentaries
            .as_ref()
            .map(|c| c.data.authors.clone())
            .unwrap_or_default()
    }

    pub fn get_entities_for_verse(&self, verse_id: VerseId) -> Vec<EntityEntry> {
        self.entities
            .as_ref()
            .map(|e| e.for_verse(verse_id.raw()).into_iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn search_entities(&self, query: &str, limit: usize) -> Vec<EntityEntry> {
        self.entities
            .as_ref()
            .map(|e| e.search(query, limit).into_iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn search_lexicons(&self, query: &str, limit: usize) -> Vec<LexiconSearchHit> {
        let mut out = Vec::new();
        for code in &self.lexicon_order {
            if let Some(lex) = self.lexicons.get(code) {
                for e in lex.search_headwords(query, limit) {
                    out.push(LexiconSearchHit {
                        lexicon_code: lex.data.manifest.code.clone(),
                        lexicon_title: lex.data.manifest.title.clone(),
                        language: lex.data.manifest.language.clone(),
                        entry: e.clone(),
                    });
                    if out.len() >= limit {
                        return out;
                    }
                }
            }
        }
        out
    }

    pub fn lookup_semantic_domain(&self, domain: &str, limit: usize) -> Vec<LexiconSearchHit> {
        let mut out = Vec::new();
        for code in &self.lexicon_order {
            if let Some(lex) = self.lexicons.get(code) {
                if let Some(idxs) = lex.by_domain.get(domain) {
                    for &i in idxs.iter().take(limit) {
                        out.push(LexiconSearchHit {
                            lexicon_code: lex.data.manifest.code.clone(),
                            lexicon_title: lex.data.manifest.title.clone(),
                            language: lex.data.manifest.language.clone(),
                            entry: lex.data.entries[i].clone(),
                        });
                    }
                }
            }
        }
        out
    }

    pub fn get_variants(&self, verse_id: VerseId) -> VariantReport {
        build_variant_report(&self.packs, verse_id)
    }

    pub fn synopsis_catalog() -> Vec<SynopsisPericope> {
        synopsis_catalog()
    }

    pub fn get_synopsis_pericope(
        &self,
        pericope_id: &str,
        english_version: &str,
        opts: &DisplayOptions,
    ) -> Vec<SynopsisColumnView> {
        let catalog = synopsis_catalog();
        let Some(p) = catalog.into_iter().find(|x| x.id == pericope_id) else {
            return Vec::new();
        };
        let eng_pack = self
            .packs
            .get(&english_version.to_ascii_uppercase())
            .or_else(|| self.packs.get("BSB"));

        p.parallels
            .into_iter()
            .map(|pr| {
                let mut verses = Vec::new();
                let mut original_verses = Vec::new();
                let orig_code = if pr.book <= 39 { "WLC" } else { "N1904" };
                let orig_pack = self.packs.get(orig_code);
                let lxx_pack = if pr.book <= 39 { self.packs.get("LXX") } else { None };

                for vn in pr.start_verse..=pr.end_verse {
                    let vid = VerseId::new(pr.book, pr.chapter, vn);
                    if let Some(ep) = eng_pack {
                        if let Some(&vidx) = ep.verse_lookup.get(&vid) {
                            verses.push(build_verse_view(ep, vidx as usize, opts, None));
                        }
                    }
                    if let Some(op) = orig_pack {
                        if let Some(&vidx) = op.verse_lookup.get(&vid) {
                            original_verses.push(build_verse_view(op, vidx as usize, opts, None));
                        }
                    }
                    if let Some(lp) = lxx_pack {
                        if let Some(&vidx) = lp.verse_lookup.get(&vid) {
                            original_verses.push(build_verse_view(lp, vidx as usize, opts, None));
                        }
                    }
                }
                SynopsisColumnView {
                    label: pr.label,
                    verses,
                    original_verses,
                }
            })
            .collect()
    }

    /// Generates a publication-ready Markdown Exegetical Dossier for a verse (BW9 Report Generator).
    pub fn generate_verse_report(&self, verse_id: VerseId, opts: &DisplayOptions) -> String {
        let mut md = String::with_capacity(4096);
        md.push_str(&format!("# Exegetical Dossier: {}\n\n", verse_id.format_display()));

        let orig_code = if verse_id.book() <= 39 { "WLC" } else { "N1904" };
        let parallel_codes: Vec<String> = if verse_id.book() <= 39 {
            vec!["WLC".into(), "LXX".into(), "BSB".into(), "WEB".into(), "KJV".into(), "YLT".into()]
        } else {
            vec!["N1904".into(), "SRGNT".into(), "BSB".into(), "WEB".into(), "KJV".into(), "YLT".into()]
        };

        md.push_str("## Texts & Translations\n");
        for vv in self.get_parallel_verse(&parallel_codes, verse_id, opts) {
            md.push_str(&format!("- **{}:** {}\n", vv.pack_code, vv.plain_text));
        }

        // Word-by-word parsing table
        if let Some(pack) = self.packs.get(orig_code) {
            if let Some(&vidx) = pack.verse_lookup.get(&verse_id) {
                let span = pack.data.verses[vidx as usize];
                md.push_str(&format!("\n## Word-by-Word Morphology ({})\n\n", orig_code));
                md.push_str("| Surface | Lemma | Strong's | Morph | Parsing | Gloss | Corpus Freq |\n");
                md.push_str("| :--- | :--- | :--- | :--- | :--- | :--- | ---: |\n");
                for tid in span.token_start..(span.token_start + span.token_len as u32) {
                    let t = tid as usize;
                    let surf = format_surface(pack, pack.s(pack.data.surface_ids[t]), opts);
                    let lemma = pack.s(pack.data.lemma_ids[t]);
                    let strong = pack.s(pack.data.strong_ids[t]);
                    let mc = pack.s(pack.data.morph_code_ids[t]);
                    let mh = pack.morph_bits(tid).format_human();
                    let gloss = pack.s(pack.data.gloss_ids[t]);
                    let nlid = pack.data.norm_lemma_ids[t];
                    let freq = pack.lemma_tokens.get(&nlid).map(|v| v.len()).unwrap_or(0);
                    md.push_str(&format!("| {} | {} | {} | `{}` | {} | {} | {} |\n", surf, lemma, strong, mc, mh, gloss, freq));
                }
            }
        }

        // Top Cross-References
        let xrefs = self.get_cross_refs(verse_id, "BSB", 10);
        if !xrefs.is_empty() {
            md.push_str("\n## Top Cross-References (TSK / OpenBible)\n");
            for xr in xrefs {
                md.push_str(&format!("- **{}** *(rank {})* — {}\n", xr.reference, xr.votes, xr.preview));
            }
        }

        // People & Places
        let ents = self.get_entities_for_verse(verse_id);
        if !ents.is_empty() {
            md.push_str("\n## Biblical People & Places (STEPBible TIPNR)\n");
            for e in ents {
                md.push_str(&format!("- **{}** (*{}*): {}\n", e.name, e.kind, e.description));
            }
        }

        // Church Fathers
        let fathers = self.get_commentaries(verse_id, None);
        if !fathers.is_empty() {
            md.push_str("\n## Ancient Commentators / Church Fathers\n");
            for f in fathers.into_iter().take(6) {
                let excerpt: String = f.text.chars().take(420).collect();
                md.push_str(&format!("\n### {} ({}) — *{}*\n> {}{}\n", f.author, f.era, f.work, excerpt, if f.text.len() > 420 { "…" } else { "" }));
            }
        }

        md
    }

    pub fn get_verse(
        &self,
        version_code: &str,
        verse_id: VerseId,
        opts: &DisplayOptions,
    ) -> Option<VerseView> {
        let pack = self.packs.get(&version_code.to_ascii_uppercase())?;
        let &vidx = pack.verse_lookup.get(&verse_id)?;
        Some(build_verse_view(pack, vidx as usize, opts, None))
    }

    pub fn get_parallel_verse(
        &self,
        version_codes: &[String],
        verse_id: VerseId,
        opts: &DisplayOptions,
    ) -> Vec<VerseView> {
        let mut out = Vec::with_capacity(version_codes.len());
        let mut base_by_lang: HashMap<String, String> = HashMap::new();
        for code in version_codes {
            if let Some(pack) = self.packs.get(&code.to_ascii_uppercase()) {
                if let Some(&vidx) = pack.verse_lookup.get(&verse_id) {
                    let lang = &pack.data.manifest.language;
                    let compare = if opts.diff_against_first {
                        base_by_lang.get(lang).map(|s| s.as_str())
                    } else {
                        None
                    };
                    let vv = build_verse_view(pack, vidx as usize, opts, compare);
                    base_by_lang
                        .entry(lang.clone())
                        .or_insert_with(|| vv.plain_text.clone());
                    out.push(vv);
                }
            }
        }
        out
    }

    pub fn get_chapter(
        &self,
        version_code: &str,
        book_id: u8,
        chapter: u16,
        opts: &DisplayOptions,
    ) -> Option<ChapterView> {
        let pack = self.packs.get(&version_code.to_ascii_uppercase())?;
        let idxs = pack.chapter_verses.get(&(book_id, chapter))?;
        let verses: Vec<VerseView> = idxs
            .iter()
            .map(|&i| build_verse_view(pack, i as usize, opts, None))
            .collect();
        Some(ChapterView {
            pack_code: pack.data.manifest.code.clone(),
            book_id,
            book_name: book_name(book_id).unwrap_or("Unknown").to_string(),
            chapter,
            is_rtl: pack.data.manifest.is_rtl,
            has_morphology: pack.data.manifest.has_morphology,
            verses,
        })
    }

    pub fn inspect(
        &self,
        version_code: &str,
        token_id: u32,
        max_occurrences: usize,
    ) -> Option<TokenAnalysis> {
        let pack = self.packs.get(&version_code.to_ascii_uppercase())?;
        let lex_refs: Vec<&LexiconPack> = self
            .lexicon_order
            .iter()
            .filter_map(|c| self.lexicons.get(c))
            .collect();
        inspect_token(pack, token_id, &lex_refs, max_occurrences)
    }

    pub fn lexical_profile(
        &self,
        version_code: &str,
        token_id: u32,
    ) -> Option<CorpusLexicalProfile> {
        let pack = self.packs.get(&version_code.to_ascii_uppercase())?;
        let lex_refs: Vec<&LexiconPack> = self
            .lexicon_order
            .iter()
            .filter_map(|c| self.lexicons.get(c))
            .collect();
        compute_lexical_profile(pack, token_id, &lex_refs)
    }

    pub fn distributional_neighbors(
        &self,
        version_code: &str,
        token_id: u32,
        limit: usize,
    ) -> Option<DistributionalNeighbors> {
        let pack = self.packs.get(&version_code.to_ascii_uppercase())?;
        compute_distributional_neighbors(pack, token_id, limit)
    }

    pub fn thematic_graph(
        &self,
        version_code: &str,
        scope: &str,
        anchor_verse_id: VerseId,
        explicit_verse_ids: Option<&[u32]>,
        max_nodes: usize,
        include_function_words: bool,
    ) -> Option<ThematicFormationGraph> {
        let requested = version_code.to_ascii_uppercase();
        let is_nt = anchor_verse_id.book() >= 40;
        // Prefer original-language morphological pack matching testament when an English pack is active
        let pack = self
            .packs
            .get(&requested)
            .filter(|p| {
                p.data.manifest.has_morphology && p.verse_lookup.contains_key(&anchor_verse_id)
            })
            .or_else(|| {
                let preferred = if is_nt {
                    ["N1904", "SRGNT", "LXX"]
                } else {
                    ["WLC", "LXX", "N1904"]
                };
                preferred
                    .iter()
                    .find_map(|c| self.packs.get(*c).filter(|p| p.verse_lookup.contains_key(&anchor_verse_id)))
            })
            .or_else(|| self.packs.get(&requested))
            .or_else(|| self.packs.values().next())?;

        let verse_ids: Vec<u32> = match scope {
            "verse" => vec![anchor_verse_id.raw()],
            "pericope" => {
                let mut vids: Vec<u32> = Vec::new();
                if let Some(&vidx) = pack.verse_lookup.get(&anchor_verse_id) {
                    let center = vidx as usize;
                    let book = anchor_verse_id.book();
                    let start = center.saturating_sub(5);
                    let end = (center + 5).min(pack.data.verses.len().saturating_sub(1));
                    for idx in start..=end {
                        let vid = pack.data.verses[idx].verse_id;
                        if vid.book() == book {
                            vids.push(vid.raw());
                        }
                    }
                }
                if vids.is_empty() {
                    vids.push(anchor_verse_id.raw());
                }
                vids
            }
            "chapter" => {
                if let Some(idxs) = pack
                    .chapter_verses
                    .get(&(anchor_verse_id.book(), anchor_verse_id.chapter()))
                {
                    idxs.iter()
                        .map(|&i| pack.data.verses[i as usize].verse_id.raw())
                        .collect()
                } else {
                    vec![anchor_verse_id.raw()]
                }
            }
            "book" => {
                if let Some(bm) = pack.book_verses.get(&anchor_verse_id.book()) {
                    bm.iter().collect()
                } else {
                    vec![anchor_verse_id.raw()]
                }
            }
            "verses" => explicit_verse_ids
                .map(|slice| slice.iter().copied().take(250).collect())
                .filter(|v: &Vec<u32>| !v.is_empty())
                .unwrap_or_else(|| vec![anchor_verse_id.raw()]),
            _ => vec![anchor_verse_id.raw()],
        };

        Some(extract_thematic_graph(
            pack,
            self.syntax.as_ref(),
            &verse_ids,
            max_nodes,
            include_function_words,
        ))
    }

    pub fn search_thematic_subgraph(&self, query: &SubgraphQuery) -> Option<SubgraphSearchResult> {
        let requested = query.version_code.to_ascii_uppercase();
        let pack = self
            .packs
            .get(&requested)
            .filter(|p| p.data.manifest.has_morphology)
            .or_else(|| {
                ["N1904", "WLC", "LXX", "SRGNT"]
                    .iter()
                    .find_map(|c| self.packs.get(*c))
            })
            .or_else(|| self.packs.get(&requested))
            .or_else(|| self.packs.values().next())?;
        Some(search_thematic_subgraph(pack, self.syntax.as_ref(), query))
    }

    pub fn analyze_itf(&self, query: &ItfQuery) -> Option<ItfAnalysis> {
        let requested = query.version_code.to_ascii_uppercase();
        let anchor = self
            .packs
            .get(&requested)
            .filter(|p| p.data.manifest.has_morphology)
            .or_else(|| {
                ["N1904", "WLC", "LXX", "SRGNT"]
                    .iter()
                    .find_map(|c| self.packs.get(*c))
            })
            .or_else(|| self.packs.get(&requested))
            .or_else(|| self.packs.values().next())?;

        let mut target_packs: Vec<&TextPack> = Vec::new();
        let mut seen_codes: std::collections::HashSet<String> = std::collections::HashSet::new();
        let mut ancient_packs: Vec<&CorpusPack> = Vec::new();
        let mut seen_ancient: std::collections::HashSet<String> = std::collections::HashSet::new();

        if !query.corpus_codes.is_empty() {
            for code in &query.corpus_codes {
                let upper = code.to_ascii_uppercase();
                if let Some(p) = self.packs.get(&upper).filter(|p| p.data.manifest.has_morphology) {
                    if seen_codes.insert(p.data.manifest.code.clone()) {
                        target_packs.push(p);
                    }
                } else if let Some(ap) = self.ancient_corpora.get(&upper) {
                    if seen_ancient.insert(ap.data.manifest.code.clone()) {
                        ancient_packs.push(ap);
                    }
                }
            }
        } else {
            let lang = anchor.data.manifest.language.as_str();
            if lang == "grc" {
                for code in ["LXX", "N1904"] {
                    if let Some(p) = self.packs.get(code).filter(|p| p.data.manifest.has_morphology) {
                        if seen_codes.insert(p.data.manifest.code.clone()) {
                            target_packs.push(p);
                        }
                    }
                }
                if anchor.data.manifest.code == "SRGNT"
                    && seen_codes.insert(anchor.data.manifest.code.clone())
                {
                    target_packs.push(anchor);
                }
            } else if lang == "heb" {
                if let Some(p) = self.packs.get("WLC").filter(|p| p.data.manifest.has_morphology) {
                    if seen_codes.insert(p.data.manifest.code.clone()) {
                        target_packs.push(p);
                    }
                }
            }
        }

        for code in &query.ancient_corpus_codes {
            let upper = code.to_ascii_uppercase();
            if let Some(ap) = self.ancient_corpora.get(&upper) {
                if seen_ancient.insert(ap.data.manifest.code.clone()) {
                    ancient_packs.push(ap);
                }
            }
        }

        if target_packs.is_empty() && ancient_packs.is_empty() {
            target_packs.push(anchor);
        }

        Some(compute_itf_analysis(&target_packs, &ancient_packs, self.syntax.as_ref(), query))
    }

    fn resolve_morph_pack_for_script(&self, version_code: &str, text: &str) -> Option<&TextPack> {
        let requested = version_code.to_ascii_uppercase();
        let has_hebrew = text.chars().any(|c| ('\u{0590}'..='\u{05FF}').contains(&c));
        let has_greek = text
            .chars()
            .any(|c| ('\u{0370}'..='\u{03FF}').contains(&c) || ('\u{1F00}'..='\u{1FFF}').contains(&c));

        let requested_ok = self
            .packs
            .get(&requested)
            .filter(|p| p.data.manifest.has_morphology)
            .filter(|p| {
                let lang = p.data.manifest.language.as_str();
                if has_hebrew {
                    lang == "heb" || lang == "hbo" || lang == "arc"
                } else if has_greek {
                    lang == "grc"
                } else {
                    true
                }
            });

        if let Some(p) = requested_ok {
            return Some(p);
        }

        let order: &[&str] = if has_hebrew {
            &["WLC", "N1904", "LXX", "SRGNT"]
        } else {
            &["N1904", "LXX", "SRGNT", "WLC"]
        };
        order
            .iter()
            .find_map(|c| self.packs.get(*c))
            .or_else(|| self.packs.get(&requested))
            .or_else(|| self.packs.values().next())
    }

    pub fn semantic_neighborhood(
        &self,
        version_code: &str,
        norm_lemma: &str,
        limit: usize,
    ) -> Option<SemanticNeighborhoodGraph> {
        let pack = self.resolve_morph_pack_for_script(version_code, norm_lemma)?;
        compute_semantic_neighborhood(pack, norm_lemma, limit)
    }

    pub fn lemma_gloss_batch(
        &self,
        version_code: &str,
        norm_lemmas: &[String],
    ) -> HashMap<String, LemmaMetaInfo> {
        let probe = norm_lemmas.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(" ");
        let Some(pack) = self.resolve_morph_pack_for_script(version_code, &probe) else {
            return HashMap::new();
        };
        lookup_lemma_meta_batch(pack, norm_lemmas)
    }

    pub fn list_books() -> Vec<(u8, &'static str, &'static str, bool)> {
        BOOKS.iter().map(|b| (b.id, b.usfm, b.name, b.is_nt)).collect()
    }
}

fn format_surface(pack: &TextPack, raw: &str, opts: &DisplayOptions) -> String {
    let lang = pack.data.manifest.language.as_str();
    if matches!(lang, "heb" | "hbo" | "arc" | "hebrew") {
        if !opts.show_hebrew_vowels {
            crate::normalize::normalize_hebrew(raw)
        } else if !opts.show_hebrew_cantillation {
            strip_hebrew_cantillation(raw)
        } else {
            raw.to_string()
        }
    } else if matches!(lang, "grc" | "el" | "greek") && !opts.show_greek_accents {
        crate::normalize::normalize_greek(raw)
    } else {
        raw.to_string()
    }
}

fn build_verse_view(
    pack: &TextPack,
    vidx: usize,
    opts: &DisplayOptions,
    diff_base: Option<&str>,
) -> VerseView {
    let span = pack.data.verses[vidx];
    let mut tokens = Vec::with_capacity(span.token_len as usize);
    let mut plain = String::new();
    for tid in span.token_start..(span.token_start + span.token_len as u32) {
        let t = tid as usize;
        let raw_surf = pack.s(pack.data.surface_ids[t]);
        let surf = format_surface(pack, raw_surf, opts);
        let after = crate::pack::normalize_token_after(
            &pack.data.manifest.language,
            pack.s(pack.data.after_ids[t]),
        );
        plain.push_str(&surf);
        plain.push_str(&after);
        tokens.push(TokenView {
            token_id: tid,
            surface: surf,
            after: after.into_owned(),
            lemma: pack.s(pack.data.lemma_ids[t]).to_string(),
            gloss: pack.s(pack.data.gloss_ids[t]).to_string(),
            morph_code: pack.s(pack.data.morph_code_ids[t]).to_string(),
            morph_color: pack.morph_bits(tid).color_tag().to_string(),
            strong: pack.s(pack.data.strong_ids[t]).to_string(),
        });
    }
    let plain_text = plain.trim_end().to_string();
    let diff_spans = diff_base.map(|base| diff_verse_words(base, &plain_text));

    VerseView {
        pack_code: pack.data.manifest.code.clone(),
        language: pack.data.manifest.language.clone(),
        is_rtl: pack.data.manifest.is_rtl,
        has_morphology: pack.data.manifest.has_morphology,
        verse_id: span.verse_id.raw(),
        reference: span.verse_id.format_short(),
        tokens,
        plain_text,
        diff_spans,
    }
}

fn norm_collation_word(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len() + 2);
    for c in raw.chars() {
        match c {
            '\u{0305}' | '[' | ']' | '(' | ')' => {}
            '¯' | '\u{0304}' => cleaned.push('ν'),
            _ => cleaned.push(c),
        }
    }
    let n = crate::normalize::normalize_greek(&cleaned);
    let expanded = match n.as_str() {
        "θσ" => "θεοσ",
        "θυ" => "θεου",
        "θω" => "θεω",
        "θν" => "θεον",
        "κσ" => "κυριοσ",
        "κυ" => "κυριου",
        "κω" => "κυριω",
        "κν" => "κυριον",
        "κε" => "κυριε",
        "ισ" | "ιησ" => "ιησουσ",
        "ιυ" | "ιηυ" => "ιησου",
        "ιν" | "ιην" => "ιησουν",
        "χσ" | "χρσ" => "χριστοσ",
        "χυ" | "χρυ" => "χριστου",
        "χω" | "χρω" => "χριστω",
        "χν" | "χρν" => "χριστον",
        "πνα" => "πνευμα",
        "πνσ" => "πνευματοσ",
        "πνι" => "πνευματι",
        "υσ" | "υισ" => "υιοσ",
        "υυ" | "υιυ" => "υιου",
        "υω" => "υιω",
        "υν" | "υιν" => "υιον",
        "πρ" | "πηρ" => "πατηρ",
        "πρσ" => "πατροσ",
        "πρι" => "πατρι",
        "πρα" => "πατερα",
        "ανσ" | "ανοσ" => "ανθρωποσ",
        "ανου" => "ανθρωπου",
        "ανω" => "ανθρωπω",
        "ανον" => "ανθρωπον",
        "ουνοσ" => "ουρανοσ",
        "ουνου" => "ουρανου",
        "ουνω" => "ουρανω",
        "ουνον" => "ουρανον",
        "δδ" | "δαδ" => "δαυιδ",
        "ιηλ" | "ισλ" => "ισραηλ",
        "ιλημ" => "ιερουσαλημ",
        "στρσ" => "σταυροσ",
        "στρου" => "σταυρου",
        "στρον" => "σταυρον",
        _ => n.as_str(),
    };
    expanded.to_string()
}

fn diff_greek_collation(base_n1904: &str, witness_text: &str) -> (bool, Vec<DiffSpan>) {
    let a: Vec<String> = base_n1904
        .split(|c: char| {
            c.is_whitespace()
                || matches!(
                    c,
                    ',' | '.' | ';' | '·' | '·' | ':' | '—' | '–' | '(' | ')' | '[' | ']' | '«' | '»'
                )
        })
        .map(norm_collation_word)
        .filter(|s| !s.is_empty())
        .collect();
    let b_raw: Vec<&str> = witness_text.split_whitespace().collect();
    let b_norm: Vec<String> = b_raw.iter().map(|w| norm_collation_word(w)).collect();

    if a.is_empty() {
        return (
            false,
            vec![DiffSpan {
                text: witness_text.to_string(),
                changed: false,
            }],
        );
    }

    let n = a.len();
    let m = b_norm.len();
    let mut dp = vec![vec![0u16; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            if a[i] == b_norm[j] {
                dp[i][j] = dp[i + 1][j + 1] + 1;
            } else {
                dp[i][j] = dp[i + 1][j].max(dp[i][j + 1]);
            }
        }
    }

    let mut matched_b = vec![false; m];
    let mut matched_count = 0usize;
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if a[i] == b_norm[j] {
            matched_b[j] = true;
            matched_count += 1;
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }

    let differs = matched_count < n || matched_count < m;
    let mut spans: Vec<DiffSpan> = Vec::with_capacity(m);
    for (idx, word) in b_raw.iter().enumerate() {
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
    (differs, spans)
}

#[cfg(test)]
mod collation_tests {
    use super::*;

    #[test]
    fn test_john_1_18_collation_diff_splits_punctuation() {
        let n1904 = "Θεὸν οὐδεὶς ἑώρακεν πώποτε·μονογενὴς Θεὸς ὁ ὢν εἰς τὸν κόλπον τοῦ Πατρὸς,ἐκεῖνος ἐξηγήσατο.";
        // Sinaiticus (with nomina sacra + superline nu) matches N1904 word-for-word
        let sinaiticus = "θ̅ν̅ ουδεισ εωρακεν πωποτε μονογενησ θ̅σ̅ ο ων εισ το¯ κολπον του πατροσ εκεινοσ εξηγησατο";
        let (diff_s, _) = diff_greek_collation(n1904, sinaiticus);
        assert!(!diff_s, "Sinaiticus should match N1904 in John 1:18");

        // Alexandrinus differs ONLY on `ο` and `υιοσ` (μονογενὴς υἱός vs μονογενὴς θεός)
        let alexandrinus = "θ̅ν̅ ουδεισ εωρακεν πωποτε ο μονογενησ υιοσ ο ων εισ τον κολπον του π̅ρ̅σ̅ εκεινοσ εξηγησατο";
        let (diff_a, spans_a) = diff_greek_collation(n1904, alexandrinus);
        assert!(diff_a);
        let changed: Vec<&str> = spans_a.iter().filter(|s| s.changed).map(|s| s.text.as_str()).collect();
        assert_eq!(changed, vec!["ο", "υιοσ"]);
    }
}
