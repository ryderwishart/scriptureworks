use std::io::Read;

use scriptureworks_core::canon::VerseId;
use scriptureworks_core::gse::GseQuery;
use scriptureworks_core::thematic::{ItfQuery, SubgraphQuery};
use scriptureworks_core::tools::{SetOp, WordListFilter, WordListItem};
use scriptureworks_core::{DisplayOptions, Engine};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct WasmEngine {
    inner: Engine,
}

#[wasm_bindgen]
impl WasmEngine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self { inner: Engine::new() }
    }

    /// Loads any raw or zstd-compressed SPK1 pack (BibleText, Lexicon, CrossRefs, Commentary, Entities).
    #[wasm_bindgen]
    pub fn load_pack(&mut self, bytes: &[u8]) -> Result<JsValue, JsValue> {
        let decompressed: Vec<u8>;
        let payload: &[u8] = if bytes.len() >= 4 && &bytes[0..4] == b"SPK1" {
            bytes
        } else {
            let mut decoder = ruzstd::StreamingDecoder::new(bytes)
                .map_err(|e| JsValue::from_str(&format!("zstd init error: {e}")))?;
            decompressed = {
                let mut buf = Vec::with_capacity(bytes.len() * 4);
                decoder
                    .read_to_end(&mut buf)
                    .map_err(|e| JsValue::from_str(&format!("zstd decode error: {e}")))?;
                buf
            };
            &decompressed
        };

        let manifest = self
            .inner
            .load_pack_bytes(payload)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;

        serde_wasm_bindgen::to_value(&manifest).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn list_text_packs(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.list_text_packs())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn list_lexicon_packs(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.list_lexicon_packs())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn list_all_manifests(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.list_all_manifests())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn list_ancient_packs(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.list_ancient_packs())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn get_ancient_passage(&self, corpus_code: &str, passage_id: u32) -> Result<JsValue, JsValue> {
        let res = self.inner.get_ancient_passage(corpus_code, passage_id);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn list_books(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&Engine::list_books())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn parse_command(&self, input: &str) -> Result<JsValue, JsValue> {
        let action = self
            .inner
            .parse_command(input)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&action).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn expand_natural_language(&self, input: &str, active_version: &str) -> Result<JsValue, JsValue> {
        let plan = self.inner.expand_natural_language(input, active_version);
        serde_wasm_bindgen::to_value(&plan).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn autocomplete(&self, query: &str, active_version: &str) -> Result<JsValue, JsValue> {
        let res = self.inner.autocomplete(query, active_version);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn search(
        &self,
        version_code: &str,
        query_input: &str,
        limit_books: Option<Vec<u8>>,
        max_results: usize,
    ) -> Result<JsValue, JsValue> {
        let res = self
            .inner
            .search(version_code, query_input, limit_books.as_deref(), max_results)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn gse_presets(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&Engine::gse_presets())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn run_gse(&self, query_js: JsValue, max_results: usize) -> Result<JsValue, JsValue> {
        let query: GseQuery = serde_wasm_bindgen::from_value(query_js)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        let res = self
            .inner
            .run_gse(&query, max_results)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn extract_word_list(&self, version_code: &str, filter_js: JsValue) -> Result<JsValue, JsValue> {
        let filter: WordListFilter = serde_wasm_bindgen::from_value(filter_js)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        let res = self
            .inner
            .extract_word_list(version_code, &filter)
            .map_err(|e| JsValue::from_str(&e))?;
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn combine_word_lists(&self, a_js: JsValue, b_js: JsValue, op: &str) -> Result<JsValue, JsValue> {
        let a: Vec<WordListItem> = serde_wasm_bindgen::from_value(a_js)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        let b: Vec<WordListItem> = serde_wasm_bindgen::from_value(b_js)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        let set_op = parse_set_op(op);
        let res = Engine::combine_word_lists(&a, &b, set_op);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn combine_verse_lists(&self, a: Vec<u32>, b: Vec<u32>, op: &str) -> Result<JsValue, JsValue> {
        let res = Engine::combine_verse_lists(&a, &b, parse_set_op(op));
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn get_related_verses(&self, version_code: &str, verse_id: u32, limit: usize) -> Result<JsValue, JsValue> {
        let res = self.inner.get_related_verses(version_code, VerseId(verse_id), limit);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn get_cross_refs(&self, verse_id: u32, preview_version: &str, limit: usize) -> Result<JsValue, JsValue> {
        let res = self.inner.get_cross_refs(VerseId(verse_id), preview_version, limit);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn get_commentaries(&self, verse_id: u32, author_filter: Option<String>) -> Result<JsValue, JsValue> {
        let res = self.inner.get_commentaries(VerseId(verse_id), author_filter.as_deref());
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn list_commentary_authors(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.list_commentary_authors())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn get_entities_for_verse(&self, verse_id: u32) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.get_entities_for_verse(VerseId(verse_id)))
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn search_entities(&self, query: &str, limit: usize) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.search_entities(query, limit))
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn search_lexicons(&self, query: &str, limit: usize) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.search_lexicons(query, limit))
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn lookup_semantic_domain(&self, domain: &str, limit: usize) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.lookup_semantic_domain(domain, limit))
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn get_variants(&self, verse_id: u32) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.get_variants(VerseId(verse_id)))
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn get_syntax(&self, verse_id: u32) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.get_syntax(VerseId(verse_id)))
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn get_collation(&self, verse_id: u32) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&self.inner.get_collation(VerseId(verse_id)))
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn synopsis_catalog(&self) -> Result<JsValue, JsValue> {
        serde_wasm_bindgen::to_value(&Engine::synopsis_catalog())
            .map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn get_synopsis_pericope(&self, pericope_id: &str, english_version: &str, opts_js: JsValue) -> Result<JsValue, JsValue> {
        let opts: DisplayOptions = serde_wasm_bindgen::from_value(opts_js).unwrap_or_default();
        let res = self.inner.get_synopsis_pericope(pericope_id, english_version, &opts);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn generate_verse_report(&self, verse_id: u32, opts_js: JsValue) -> String {
        let opts: DisplayOptions = serde_wasm_bindgen::from_value(opts_js).unwrap_or_default();
        self.inner.generate_verse_report(VerseId(verse_id), &opts)
    }

    #[wasm_bindgen]
    pub fn get_chapter(
        &self,
        version_code: &str,
        book_id: u8,
        chapter: u16,
        opts_js: JsValue,
    ) -> Result<JsValue, JsValue> {
        let opts: DisplayOptions = serde_wasm_bindgen::from_value(opts_js).unwrap_or_default();
        let ch = self.inner.get_chapter(version_code, book_id, chapter, &opts);
        serde_wasm_bindgen::to_value(&ch).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn get_parallel_verse(
        &self,
        version_codes_js: JsValue,
        verse_id: u32,
        opts_js: JsValue,
    ) -> Result<JsValue, JsValue> {
        let codes: Vec<String> = serde_wasm_bindgen::from_value(version_codes_js)
            .map_err(|e| JsValue::from_str(&e.to_string()))?;
        let opts: DisplayOptions = serde_wasm_bindgen::from_value(opts_js).unwrap_or_default();
        let res = self.inner.get_parallel_verse(&codes, VerseId(verse_id), &opts);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn inspect(
        &self,
        version_code: &str,
        token_id: u32,
        max_occurrences: usize,
    ) -> Result<JsValue, JsValue> {
        let res = self.inner.inspect(version_code, token_id, max_occurrences);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn lexical_profile(
        &self,
        version_code: &str,
        token_id: u32,
    ) -> Result<JsValue, JsValue> {
        let res = self.inner.lexical_profile(version_code, token_id);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn distributional_neighbors(
        &self,
        version_code: &str,
        token_id: u32,
        limit: usize,
    ) -> Result<JsValue, JsValue> {
        let res = self.inner.distributional_neighbors(version_code, token_id, limit);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn thematic_graph(
        &self,
        version_code: &str,
        scope: &str,
        anchor_verse_id: u32,
        explicit_verse_ids: Option<Vec<u32>>,
        max_nodes: usize,
        include_function_words: Option<bool>,
    ) -> Result<JsValue, JsValue> {
        let res = self.inner.thematic_graph(
            version_code,
            scope,
            VerseId(anchor_verse_id),
            explicit_verse_ids.as_deref(),
            max_nodes,
            include_function_words.unwrap_or(false),
        );
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn search_thematic_subgraph(&self, query_js: JsValue) -> Result<JsValue, JsValue> {
        let query: SubgraphQuery = serde_wasm_bindgen::from_value(query_js)
            .map_err(|e| JsValue::from_str(&format!("Invalid SubgraphQuery: {e}")))?;
        let res = self.inner.search_thematic_subgraph(&query);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn analyze_itf(&self, query_js: JsValue) -> Result<JsValue, JsValue> {
        let query: ItfQuery = serde_wasm_bindgen::from_value(query_js)
            .map_err(|e| JsValue::from_str(&format!("Invalid ItfQuery: {e}")))?;
        let res = self.inner.analyze_itf(&query);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn semantic_neighborhood(
        &self,
        version_code: &str,
        norm_lemma: &str,
        limit: usize,
    ) -> Result<JsValue, JsValue> {
        let res = self.inner.semantic_neighborhood(version_code, norm_lemma, limit);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[wasm_bindgen]
    pub fn lemma_gloss_batch(
        &self,
        version_code: &str,
        norm_lemmas_js: JsValue,
    ) -> Result<JsValue, JsValue> {
        let norm_lemmas: Vec<String> = serde_wasm_bindgen::from_value(norm_lemmas_js)
            .map_err(|e| JsValue::from_str(&format!("Invalid norm_lemmas: {e}")))?;
        let res = self.inner.lemma_gloss_batch(version_code, &norm_lemmas);
        serde_wasm_bindgen::to_value(&res).map_err(|e| JsValue::from_str(&e.to_string()))
    }
}

fn parse_set_op(op: &str) -> SetOp {
    match op.to_ascii_lowercase().as_str() {
        "intersection" | "and" => SetOp::Intersection,
        "difference" | "subtract" | "diff" => SetOp::Difference,
        _ => SetOp::Union,
    }
}
