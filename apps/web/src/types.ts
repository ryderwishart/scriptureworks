export interface PackManifest {
  id: string;
  code: string;
  title: string;
  kind: 'BibleText' | 'Lexicon' | 'CrossRefs' | 'Commentary' | 'Entities' | 'Syntax' | 'Collation' | 'AncientCorpus';
  language: string;
  is_rtl: boolean;
  has_morphology: boolean;
  license: string;
  attribution: string;
  source_url: string;
}

export interface PackIndexEntry {
  file: string;
  tier?: 'core' | 'background' | 'optional';
  size: number;
  epoch?: string;
  fallback_url?: string;
  manifest: PackManifest;
}

export interface BookMeta {
  id: number;
  usfm: string;
  name: string;
  isNt: boolean;
}

export interface TokenView {
  token_id: number;
  surface: string;
  after: string;
  lemma: string;
  gloss: string;
  morph_code: string;
  morph_color: string;
  strong: string;
}

export interface DiffSpan {
  text: string;
  changed: boolean;
}

export interface VerseView {
  pack_code: string;
  language: string;
  is_rtl: boolean;
  has_morphology: boolean;
  verse_id: number;
  reference: string;
  tokens: TokenView[];
  plain_text: string;
  diff_spans: DiffSpan[] | null;
}

export interface ChapterView {
  pack_code: string;
  book_id: number;
  book_name: string;
  chapter: number;
  is_rtl: boolean;
  has_morphology: boolean;
  verses: VerseView[];
}

export interface DisplayOptions {
  show_hebrew_vowels: boolean;
  show_hebrew_cantillation: boolean;
  show_greek_accents: boolean;
  diff_against_first: boolean;
}

export interface SearchHit {
  verse_id: number;
  reference: string;
  matched_token_ids: number[];
  snippet: string;
}

export interface SearchResult {
  query: string;
  version_code: string;
  total_verses: number;
  total_hits: number;
  hits: SearchHit[];
  book_counts: [number, number][];
  elapsedMs?: number;
}

export interface UseOccurrence {
  verse_id: number;
  reference: string;
  surface: string;
  snippet: string;
}

export interface FormStat {
  surface: string;
  morph_code: string;
  morph_human: string;
  count: number;
}

export interface LexiconSense {
  domain: string;
  glosses: string[];
  definition: string;
}

export interface LexiconEntry {
  headword: string;
  norm_headword: string;
  strongs: string[];
  summary: string;
  senses: LexiconSense[];
}

export interface LexiconResult {
  lexicon_code: string;
  lexicon_title: string;
  entries: LexiconEntry[];
}

export interface LexiconSearchHit {
  lexicon_code: string;
  lexicon_title: string;
  language: string;
  entry: LexiconEntry;
}

export interface TokenAnalysis {
  pack_code: string;
  token_id: number;
  verse_id: number;
  reference: string;
  book_name: string;
  surface: string;
  lemma: string;
  norm_lemma: string;
  strong: string;
  morph_code: string;
  morph_human: string;
  gloss: string;
  domain: string;
  syntax_role: string;
  book_lemma_count: number;
  corpus_lemma_count: number;
  book_form_count: number;
  corpus_form_count: number;
  book_occurrences: UseOccurrence[];
  corpus_occurrences: UseOccurrence[];
  exact_form_occurrences: UseOccurrence[];
  forms: FormStat[];
  book_distribution: [number, number][];
  lexicons: LexiconResult[];
}

export interface CrossRefView {
  to_start: number;
  to_end: number;
  reference: string;
  votes: number;
  preview: string;
}

export interface CommentaryView {
  author: string;
  era: string;
  work: string;
  text: string;
}

export interface CommentaryAuthor {
  name: string;
  era: string;
}

export interface EntityEntry {
  id: string;
  name: string;
  kind: string;
  description: string;
  strong: string;
  verses: number[];
}

export interface RelatedVerse {
  verse_id: number;
  reference: string;
  score: number;
  shared_words: string[];
  snippet: string;
}

export interface ManuscriptWitness {
  id: string;
  siglum: string;
  name: string;
  date: string;
  scope: string;
  repository: string;
  viewer_url: string;
  iiif_manifest: string | null;
  notes: string;
}

export interface EditionLine {
  code: string;
  title: string;
  text: string;
  diff_spans: DiffSpan[];
}

export interface VariantReport {
  verse_id: number;
  reference: string;
  has_difference: boolean;
  editions: EditionLine[];
  witnesses: ManuscriptWitness[];
}

export interface GseNode {
  id: number;
  label: string;
  lemma: string | null;
  exact_surface: string | null;
  strong: string | null;
  morph_pattern: string | null;
  domain: string | null;
}

export interface GseEdge {
  from: number;
  to: number;
  ordered: boolean;
  min_dist: number;
  max_dist: number;
  agree_case: boolean;
  agree_gender: boolean;
  agree_number: boolean;
  agree_person: boolean;
  agree_tense: boolean;
  agree_lemma: boolean;
  forbid_between_morph: string | null;
}

export interface GseQuery {
  name: string;
  version_code: string;
  nodes: GseNode[];
  edges: GseEdge[];
  limit_books: number[] | null;
}

export interface GsePreset {
  id: string;
  title: string;
  description: string;
  query: GseQuery;
}

export interface WordListItem {
  lemma: string;
  norm_lemma: string;
  strong: string;
  gloss: string;
  morph_sample: string;
  range_count: number;
  corpus_count: number;
  sample_verse_id: number;
  sample_ref: string;
}

export interface WordListFilter {
  books: number[] | null;
  chapter: number | null;
  verse_ids: number[] | null;
  min_freq: number | null;
  max_freq: number | null;
  max_corpus_freq: number | null;
  pos_code: string | null;
  limit: number;
}

export interface SynopsisPassageRef {
  label: string;
  book: number;
  chapter: number;
  start_verse: number;
  end_verse: number;
}

export interface SynopsisPericope {
  id: string;
  category: string;
  title: string;
  parallels: SynopsisPassageRef[];
}

export interface SynopsisColumnView {
  label: string;
  verses: VerseView[];
  original_verses: VerseView[];
}

export interface PerfMetric {
  op: string;
  ms: number;
  at: number;
}

export interface VerseHubData {
  crossRefs: CrossRefView[];
  commentaries: CommentaryView[];
  entities: EntityEntry[];
  related: RelatedVerse[];
  variants: VariantReport;
  elapsedMs: number;
}

export type CommandAction =
  | { Navigate: { verse_id: number } }
  | { SwitchVersion: { code: string } }
  | { DisplayAdd: { code: string } }
  | { DisplayRemove: { code: string } }
  | 'DisplayClear'
  | { SetLimit: { range_label: string; books: number[] } }
  | 'ClearLimit'
  | { Search: { raw: string } };

export type NlAction =
  | {
      kind: 'Search';
      version_code: string;
      query: string;
      limit_books: number[] | null;
    }
  | {
      kind: 'Gse';
      query: GseQuery;
    }
  | {
      kind: 'JumpAndTab';
      verse_id: number;
      tab: string;
      author_filter: string | null;
    }
  | {
      kind: 'OpenTool';
      tool: string;
      version_code: string | null;
      book_id: number | null;
      max_corpus_freq: number | null;
    };

export interface NlPlan {
  original: string;
  summary: string;
  expanded_query: string;
  version_code: string;
  scope_label: string | null;
  action: NlAction;
}

export interface AutocompleteItem {
  id: string;
  category: string;
  title: string;
  subtitle: string;
  badge: string | null;
  script: string | null;
  action_kind: 'command' | 'jump' | 'gse_preset' | 'tool' | 'synopsis' | string;
  action_value: string;
  target_version: string | null;
}

export interface AutocompleteSection {
  id: string;
  label: string;
  items: AutocompleteItem[];
}

export interface AutocompleteResponse {
  query: string;
  elapsedMs?: number;
  sections: AutocompleteSection[];
}

/** Exact canonical chapter counts for books 1..=66 (index 0 unused). */
export const BOOK_CHAPTERS: Record<number, number> = {
  1: 50, 2: 40, 3: 27, 4: 36, 5: 34, 6: 24, 7: 21, 8: 4, 9: 31, 10: 24,
  11: 22, 12: 25, 13: 29, 14: 36, 15: 10, 16: 13, 17: 10, 18: 42, 19: 150, 20: 31,
  21: 12, 22: 8, 23: 66, 24: 52, 25: 5, 26: 48, 27: 12, 28: 14, 29: 3, 30: 9,
  31: 1, 32: 4, 33: 7, 34: 3, 35: 3, 36: 3, 37: 2, 38: 14, 39: 4,
  40: 28, 41: 16, 42: 24, 43: 21, 44: 28, 45: 16, 46: 16, 47: 13, 48: 6, 49: 6,
  50: 4, 51: 4, 52: 5, 53: 3, 54: 6, 55: 4, 56: 3, 57: 1, 58: 13, 59: 5,
  60: 5, 61: 3, 62: 5, 63: 1, 64: 1, 65: 1, 66: 22,
};

export function chaptersInBook(bookId: number): number {
  return BOOK_CHAPTERS[bookId] ?? 1;
}

export interface SyntaxNode {
  node_type: string;
  role: string;
  rule: string;
  clause_type: string;
  surface: string;
  lemma: string;
  gloss: string;
  morph: string;
  strong: string;
  xml_id: string;
  referent: string;
  subjref: string;
  frame: string;
  children: SyntaxNode[];
}

export interface VerseSyntax {
  verse_id: number;
  language: string;
  sentence_text: string;
  root: SyntaxNode;
}

export interface CollationWitnessView {
  code: string;
  siglum: string;
  name: string;
  date: string;
  page: string;
  text: string;
  differs: boolean;
  diff_spans: DiffSpan[];
}

export interface VaultNoteSummary {
  fileName: string;
  verseId: number;
  reference: string;
  preview: string;
}

export type TranslationNoteTag = 'lexical' | 'syntax' | 'textual' | 'theology' | 'note';

export interface TranslationNote {
  id: string;
  start: number;
  end: number;
  quote: string;
  tag: TranslationNoteTag;
  body: string;
  updatedAt: number;
}

export interface TranslationWordLink {
  id: string;
  origTokenIdx: number;
  origSurface: string;
  origLemma: string;
  transWordIdxs: number[];
}

export interface UserTranslationVerse {
  verseId: number;
  reference: string;
  text: string;
  confirmed: boolean;
  updatedAt: number;
  links: TranslationWordLink[];
  notes: TranslationNote[];
}

export type UserTranslationStore = Record<string, UserTranslationVerse>;

export interface IiifCanvas {
  i: number;
  l: string;
  s: string;
}

export interface IiifRange {
  label: string;
  start: number;
  end: number;
}

export interface IiifManuscript {
  id: string;
  name: string;
  siglum: string;
  date: string;
  repository: string;
  license: string;
  manifest_url: string;
  canvas_count: number;
  ranges: IiifRange[];
  canvases: IiifCanvas[];
  book_map?: Record<string, [number, number]>;
}

export type IiifManuscriptIndex = Record<string, IiifManuscript>;

export type BrowseMode = 'single' | 'multi' | 'interlinear' | 'translation';
export interface RegisterStat {
  register: string;
  count: number;
  total_tokens: number;
  per_10k: number;
}

export interface CollocateStat {
  lemma: string;
  norm_lemma: string;
  gloss: string;
  co_count: number;
  corpus_count: number;
  pmi: number;
  position_bias: 'before' | 'after' | 'balanced';
}

export interface SystemChoiceStat {
  label: string;
  count: number;
  pct: number;
}

export interface GrammarSystemProfile {
  system_name: string;
  choices: SystemChoiceStat[];
}

export interface GlossModulationStat {
  gloss: string;
  count: number;
  pct: number;
}

export interface LexicalFieldMember {
  lemma: string;
  norm_lemma: string;
  gloss: string;
  corpus_count: number;
  is_current: boolean;
  markedness: string;
}

export interface CorpusLexicalProfile {
  pack_code: string;
  language: string;
  lemma: string;
  norm_lemma: string;
  strong: string;
  corpus_count: number;
  corpus_total_tokens: number;
  per_10k: number;
  freq_rank: number;
  unique_lemmas: number;
  markedness_tier: string;
  semantic_domain: string;
  registers: RegisterStat[];
  collocates: CollocateStat[];
  grammar_systems: GrammarSystemProfile[];
  gloss_modulations: GlossModulationStat[];
  lexical_field: LexicalFieldMember[];
}

export type AnalysisTab =
  | 'analysis'
  | 'profile'
  | 'syntax'
  | 'use'
  | 'forms'
  | 'word'
  | 'xrefs'
  | 'fathers'
  | 'mss'
  | 'versions'
  | 'stats'
  | 'notes';

export type UpdateLifecycleStatus =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'up_to_date'
  | 'error';

export type UpdateKind = 'native' | 'ota-ui' | 'ota-packs' | 'ota-bundle' | 'web';

export interface UpdateStatus {
  status: UpdateLifecycleStatus;
  kind: UpdateKind | null;
  currentNativeVersion: string;
  currentUiVersion: string;
  usingOtaUi: boolean;
  otaPackCount: number;
  targetVersion: string | null;
  changedPacks: string[];
  notes: string | null;
  publishedAt: string | null;
  downloadedBytes: number;
  totalBytes: number;
  progressPct: number;
  detail: string | null;
  error: string | null;
  requiresAppReplacement: boolean;
  dismissed: boolean;
  lastCheckedAt: number | null;
  manifestUrl: string;
  canRollback: boolean;
  protocolActive: boolean;
}

export interface DistributionalNeighbor {
  lemma: string;
  norm_lemma: string;
  gloss: string;
  pos: string;
  freq: number;
  cosine: number;
  inclusion_target_in_other: number;
  inclusion_other_in_target: number;
  shared_contexts: string[];
}

export interface DistributionalNeighbors {
  version_code: string;
  language: string;
  lemma: string;
  norm_lemma: string;
  gloss: string;
  pos: string;
  freq: number;
  corpus_tokens: number;
  context_entropy: number;
  abstraction_index: number;
  unique_contexts: number;
  neighbors: DistributionalNeighbor[];
  hypernyms: DistributionalNeighbor[];
  hyponyms: DistributionalNeighbor[];
}

export interface GlauxProcessType {
  id: number;
  head: string;
  sfl: string;
  exemplars: string[];
}

export interface GlauxDistEntry {
  l: string; // canonical Greek lemma
  p: string; // POS (verb, noun, adj, adv)
  f: number; // frequency in 3.71M-token GLAUx corpus
  h: number; // syntactic slot entropy H_slot (bits)
  w: number; // Wishart (2018) Abstraction Index (1=most abstract, 10=most concrete)
  pt?: number; // empirical Greek Process Type cluster ID (verbs)
  ch?: string[]; // superordinate hypernym DAG chain
  up?: [string, number][]; // hypernyms [lemma, ClarkeDE score]
  dn?: [string, number][]; // hyponyms [lemma, ClarkeDE score]
  nb?: [string, number][]; // paradigmatic neighbors [lemma, cosine]
}

export interface GlauxDistPack {
  meta: {
    source: string;
    tokens: number;
    lemmas: number;
    license: string;
    citation: string;
  };
  processTypes: Record<string, GlauxProcessType>;
  entries: Record<string, GlauxDistEntry>;
}

export interface VerseRefProvenance {
  verse_id: number;
  reference: string;
}

export interface ThematicNode {
  id: string;
  lemma: string;
  norm_lemma: string;
  gloss: string;
  kind: 'participant' | 'process' | 'quality' | string;
  count: number;
  degree: number;
  sample_token_id: number | null;
  verses: VerseRefProvenance[];
}

export interface ThematicEdge {
  id: string;
  source: string;
  target: string;
  relation: string;
  role_code: string;
  negated: boolean;
  weight: number;
  verses: VerseRefProvenance[];
}

export interface ThematicPatternSummary {
  label: string;
  gloss_summary: string;
  weight: number;
  negated: boolean;
  sample_verse_id: number;
  sample_reference: string;
}

export type ThematicScope = 'verse' | 'pericope' | 'chapter' | 'book' | 'verses';

export interface ThematicFormationGraph {
  version_code: string;
  language: string;
  total_verses: number;
  total_clauses: number;
  used_syntax_trees: boolean;
  nodes: ThematicNode[];
  edges: ThematicEdge[];
  top_formations: ThematicPatternSummary[];
}

export interface SubgraphSimilarTerm {
  norm_lemma: string;
  lemma: string;
  relation: string;
  similarity: number;
}

export interface SubgraphQueryNode {
  norm_lemma: string;
  lemma: string;
  gloss: string;
  kind: string;
  is_function_word: boolean;
  similar_terms: SubgraphSimilarTerm[];
}

export interface SubgraphQueryEdge {
  source_norm: string;
  target_norm: string;
  relation: string;
  role_code: string;
  negated: boolean;
}

export interface SubgraphQuery {
  version_code: string;
  nodes: SubgraphQueryNode[];
  edges: SubgraphQueryEdge[];
  anchor_verse_ids: number[];
  include_similar: boolean;
  max_results: number;
}

export interface SubgraphSlotMatch {
  query_norm: string;
  query_lemma: string;
  matched_norm: string;
  matched_lemma: string;
  matched_gloss: string;
  match_kind: 'exact' | 'similar' | 'hypernym' | 'hyponym' | string;
  similarity: number;
}

export interface OperatorToken {
  norm_lemma: string;
  lemma: string;
  gloss: string;
  category: string;
  is_negation: boolean;
}

export interface SubgraphMatchHit {
  verse_id: number;
  reference: string;
  snippet: string;
  match_tier: 'exact' | 'similar' | 'partial' | string;
  similarity_score: number;
  matched_slots: SubgraphSlotMatch[];
  query_negated: boolean;
  verse_negated: boolean;
  polarity_flipped: boolean;
  added_operators: OperatorToken[];
  missing_operators: OperatorToken[];
  syntactic_edge_matches: number;
}

export interface SubgraphExpandedSlot {
  query_norm: string;
  query_lemma: string;
  substitutes: SubgraphSimilarTerm[];
}

export interface SubgraphSearchResult {
  version_code: string;
  language: string;
  exact_count: number;
  similar_count: number;
  negated_flip_count: number;
  expanded_terms: SubgraphExpandedSlot[];
  hits: SubgraphMatchHit[];
}

export interface ItfQuery {
  version_code: string;
  corpus_codes?: string[];
  ancient_corpus_codes?: string[];
  nodes: SubgraphQueryNode[];
  edges: SubgraphQueryEdge[];
  anchor_verse_ids: number[];
  include_similar: boolean;
  max_witnesses: number;
}

export interface ItfSlotVariant {
  norm_lemma: string;
  lemma: string;
  gloss: string;
  count: number;
  share: number;
  match_kind: string;
  avg_similarity: number;
  corpora: string[];
}

export interface ItfMeanSlot {
  slot_index: number;
  query_norm: string;
  query_lemma: string;
  query_gloss: string;
  kind: string;
  centroid_norm: string;
  centroid_lemma: string;
  centroid_gloss: string;
  coverage: number;
  stability: number;
  entropy_bits: number;
  unique_variants: number;
  variants: ItfSlotVariant[];
}

export interface ItfMeanEdge {
  source_slot: number;
  target_slot: number;
  relation: string;
  role_code: string;
  seed_negated: boolean;
  stability: number;
  affirmed_count: number;
  negated_count: number;
  polarity_flip_rate: number;
}

export interface ItfWitnessSlot {
  slot_index: number;
  query_norm: string;
  query_lemma: string;
  matched_norm: string;
  matched_lemma: string;
  matched_surface: string;
  matched_gloss: string;
  match_kind: string;
  similarity: number;
  present: boolean;
}

export interface ItfWitness {
  corpus_code: string;
  corpus_label: string;
  stratum: string;
  stratum_order: number;
  verse_id: number;
  reference: string;
  snippet: string;
  match_tier: 'exact' | 'similar' | 'partial' | string;
  similarity_score: number;
  slots: ItfWitnessSlot[];
  query_negated: boolean;
  verse_negated: boolean;
  polarity_flipped: boolean;
  added_operators: OperatorToken[];
  missing_operators: OperatorToken[];
  syntactic_edge_matches: number;
  total_query_edges: number;
  is_extra_biblical?: boolean;
  epoch?: string;
  work_title?: string;
  genre?: string;
  date_label?: string;
  language?: string;
  passage_id?: number | null;
}

export interface CorpusTokenView {
  surface: string;
  lemma: string;
  gloss: string;
  morph: string;
  deprel: string;
}

export interface AncientPassageView {
  corpus_code: string;
  corpus_label: string;
  license: string;
  attribution: string;
  source_url: string;
  language: string;
  is_rtl: boolean;
  epoch: string;
  reference: string;
  work_title: string;
  stratum: string;
  genre: string;
  date_label: string;
  text: string;
  tokens: CorpusTokenView[];
}

export interface ItfCorpusCount {
  corpus_code: string;
  corpus_label: string;
  count: number;
}

export interface ItfStratumCount {
  stratum: string;
  stratum_order: number;
  corpus_code: string;
  count: number;
  flipped_count: number;
}

export interface ItfAnalysis {
  anchor_version: string;
  language: string;
  corpora_searched: string[];
  total_witnesses: number;
  exact_count: number;
  similar_count: number;
  partial_count: number;
  polarity_flip_count: number;
  mean_lexical_stability: number;
  heteroglossia_index: number;
  intertextual_spread: number;
  mean_slots: ItfMeanSlot[];
  mean_edges: ItfMeanEdge[];
  corpus_breakdown: ItfCorpusCount[];
  stratum_breakdown: ItfStratumCount[];
  witnesses: ItfWitness[];
}

export type PosGroup = 'noun' | 'verb' | 'adj' | 'adv' | 'function';

export interface SemanticNeighborhoodNode {
  id: string;
  lemma: string;
  norm_lemma: string;
  gloss: string;
  pos: string;
  pos_group: PosGroup | string;
  freq: number;
  abstraction_index: number;
  similarity_to_seed: number;
  hop: number;
}

export interface SemanticNeighborhoodEdge {
  source: string;
  target: string;
  similarity: number;
  directed: boolean;
  relation: 'hypernym' | 'peer' | string;
  shared_contexts: string[];
}

export interface SemanticNeighborhoodGraph {
  version_code: string;
  language: string;
  seed_norm: string;
  seed_lemma: string;
  nodes: SemanticNeighborhoodNode[];
  edges: SemanticNeighborhoodEdge[];
}

export interface LemmaMetaInfo {
  lemma: string;
  norm_lemma: string;
  gloss: string;
  pos: string;
  pos_group: PosGroup | string;
  freq: number;
}

export interface HgDataLicenseMeta {
  license: string;
  license_url: string;
  attribution: string;
  source_url: string;
  credits: string[];
}

export interface HgArticlesLicenseMeta {
  license: string;
  license_url: string;
  credit: string;
  terms: string;
  source_url: string;
}

export interface HgCandidateSite {
  name: string;
  lon: number;
  lat: number;
  share: number;
}

export interface HgPlace {
  id: string;
  name: string;
  kind: string;
  lon: number;
  lat: number;
  certainty: string;
  confidence: number;
  verses: number;
  wikidata?: string;
  pleiades?: string;
  tipnr?: string;
  slug?: string;
  where?: string;
  fromYear?: number;
  toYear?: number;
  lifeNote?: string;
  lifeSources?: string[];
  sites?: HgCandidateSite[];
}

export interface HgTourStop {
  place?: string;
  site?: {
    id: string;
    name: string;
    lon: number;
    lat: number;
  };
  ref?: string;
  verseId?: number;
  note?: string;
  sea?: boolean;
  days?: number;
  via?: [number, number][];
}

export interface HgTour {
  id: string;
  year: number;
  approx: boolean;
  title: string;
  stops: HgTourStop[];
}

export interface HgEvent {
  id: string;
  year: number;
  approx: boolean;
  title: string;
  ref?: string;
  verseId?: number;
  place?: string;
  site?: {
    name: string;
    lon: number;
    lat: number;
  };
  sources?: string[];
}

export interface HgBattle {
  id: string;
  year: number;
  approx: boolean;
  title: string;
  place?: string;
  site?: {
    name: string;
    lon: number;
    lat: number;
  };
  ref?: string;
  verseId?: number;
  sides?: string;
  outcome?: string;
  sources?: string[];
}

export interface HgAncientNote {
  author: string;
  work: string;
  passage?: string;
  url?: string;
  note: string;
}

export interface HgPolity {
  name: string;
  y0: number;
  y1: number;
  c: number;
  rings: [number, number][][];
}

export interface HgRiver {
  rank: number;
  lines: [number, number][][];
}

export interface HgRoad {
  name?: string;
  cert?: string;
  lines: [number, number][][];
}

export interface HistoryGlobeDataPack {
  schema_version: number;
  built_at: string;
  license_meta: HgDataLicenseMeta;
  places: HgPlace[];
  versePlaces: Record<string, string[]>;
  chapterYears: Record<string, [number, number, number][]>;
  tours: HgTour[];
  events: HgEvent[];
  battles: HgBattle[];
  ancient: Record<string, HgAncientNote[]>;
  layers: {
    land: [number, number][][];
    polities: HgPolity[];
    rivers: HgRiver[];
    roads: HgRoad[];
  };
}

export interface HgArticleReview {
  id: string;
  name: string;
  institution?: string;
  date?: string;
  status?: string;
}

export interface HgArticle {
  id: string;
  place: string;
  title: string;
  body: string[];
  sources: string[];
  status: string;
  reviews: HgArticleReview[];
  scripture: string[];
  url: string;
  license: string;
  license_url: string;
}

export interface HgQuestion {
  id: string;
  question: string;
  answer: string[];
  scripture: string[];
  sources: string[];
  map: {
    place?: string;
    ref?: string;
    year?: number;
  };
  url: string;
  license: string;
  license_url: string;
}

export interface HistoryGlobeArticlesPack {
  schema_version: number;
  built_at: string;
  license_meta: HgArticlesLicenseMeta;
  articles: Record<string, HgArticle>;
  questions: HgQuestion[];
}

export type ActiveModal =
  | null
  | 'gse'
  | 'wlm'
  | 'vlm'
  | 'synopsis'
  | 'flashcards'
  | 'report'
  | 'palette'
  | 'perf'
  | 'manuscripts'
  | 'phrasing'
  | 'thematics'
  | 'atlas'
  | 'share'
  | 'updates'
  | 'library';

export function unpackVerseId(v: number): { book: number; chapter: number; verse: number } {
  return {
    book: (v >>> 25) & 0x7f,
    chapter: (v >>> 16) & 0x1ff,
    verse: (v >>> 7) & 0x1ff,
  };
}

export function packVerseId(book: number, chapter: number, verse: number): number {
  return (((book & 0x7f) << 25) | ((chapter & 0x1ff) << 16) | ((verse & 0x1ff) << 7)) >>> 0;
}

/**
 * Idempotently normalize MACULA `@after` separators so Greek punctuation and elided
 * apostrophes/em-dashes and Hebrew paseq/paragraph markers get proper spacing while
 * Hebrew morpheme joins (`""`) and maqaf hyphens (`"־"`) remain unspaced.
 */
export function formatTokenAfter(language: string, after: string): string {
  if (language === 'grc' || language === 'el' || language === 'greek') {
    if (!after || /\s$/.test(after)) return after;
    if (after === '—') return ' — ';
    return `${after} `;
  }
  if (language === 'heb' || language === 'hbo' || language === 'he' || language === 'hebrew') {
    switch (after) {
      case '׀':
        return ' ׀ ';
      case 'ס':
        return ' ס ';
      case 'פ':
        return ' פ ';
      case '׃ס':
        return '׃ ס';
      case '׃פ':
        return '׃ פ';
      default:
        return after;
    }
  }
  return after;
}
