export const SITE_URL = 'https://scriptureworks.app';
export const CREATOR_URL = 'https://ryderwishart.com';
export const GITHUB_URL = 'https://github.com/ryderwishart/scriptureworks';
export const SUPPORT_EMAIL = 'hello@scriptureworks.app';

export const PACKS_CATALOG = [
  { code: 'N1904', name: 'Nestle 1904 Greek NT + MACULA', kind: 'Greek NT', details: 'Full morphology, lemmas, BSB glosses, UBS semantic domains & syntax roles', license: 'CC BY 4.0' },
  { code: 'WLC', name: 'Westminster Leningrad Codex + MACULA Hebrew', kind: 'Hebrew/Aramaic OT', details: 'OSHB morphology, niqqud & cantillation toggles, Groves syntax & LXX links', license: 'CC BY 4.0' },
  { code: 'LXX', name: 'Rahlfs 1935 Septuagint + CATSS', kind: 'Greek OT (LXX)', details: 'UPenn CATSS morphology, lemmas, and NT-to-LXX lemma bridging', license: 'CC BY-NC-SA 4.0' },
  { code: 'SRGNT', name: 'Statistical Restoration Greek NT (CNTR)', kind: 'Critical Greek NT', details: 'Alan Bunning’s statistical restoration text with live variant diffs vs. N1904', license: 'CC BY 4.0' },
  { code: 'BSB', name: 'Berean Standard Bible', kind: 'English', details: 'Crisp, modern public-domain translation ideal for parallel reading & sermon prep', license: 'CC0 / Public Domain' },
  { code: 'WEB', name: 'World English Bible', kind: 'English', details: 'Modern English public-domain translation across all 66 books', license: 'Public Domain' },
  { code: 'KJV', name: 'King James Version', kind: 'English', details: 'Classic Authorized Version text for historical comparison & search', license: 'Public Domain' },
  { code: 'ASV', name: 'American Standard Version (1901)', kind: 'English', details: 'Formal-equivalence 1901 study translation', license: 'Public Domain' },
  { code: 'YLT', name: 'Young’s Literal Translation', kind: 'English', details: 'Ultra-literal tense-preserving English reference', license: 'Public Domain' },
  { code: 'UBS-GRC', name: 'UBS Semantic Dictionary of the Greek NT (SDGNT)', kind: 'Greek Lexicon', details: 'Contextual semantic domains & definitions for every NT Greek lemma', license: 'CC BY-SA 4.0' },
  { code: 'UBS-HEB', name: 'UBS Semantic Dictionary of Biblical Hebrew (SDBH)', kind: 'Hebrew Lexicon', details: 'Semantic domain definitions for Biblical Hebrew & Aramaic lemmas', license: 'CC BY-SA 4.0' },
  { code: 'BDB', name: 'Brown-Driver-Briggs Hebrew & Aramaic Lexicon', kind: 'Hebrew Lexicon', details: 'Classic 1906 scholarly Hebrew lexicon via OpenScriptures', license: 'CC BY 4.0 / PD' },
  { code: 'LSJ', name: 'Liddell-Scott-Jones Classical & LXX Greek Lexicon', kind: 'Greek Lexicon', details: 'Unicode LSJ entries covering Classical, Koine & Septuagint usage', license: 'CC BY-SA 4.0' },
  { code: 'ABBOTT', name: 'Abbott-Smith Manual Greek Lexicon (1922)', kind: 'Greek Lexicon', details: 'Concise NT Greek lexicon with Hebrew & Septuagint equivalents', license: 'Public Domain' },
  { code: 'THAYER', name: 'Thayer’s Greek-English Lexicon of the NT (1889)', kind: 'Greek Lexicon', details: '6,133 entries with detailed sense outlines, NT citations & synonym distinctions', license: 'Public Domain' },
  { code: 'LSJ-BIBLE', name: 'STEPBible Full Formatted LSJ Bible Lexicon', kind: 'Greek Lexicon', details: '11,033 entries covering POxy papyri, LXX, 1 Enoch & NT Greek', license: 'CC BY 4.0' },
  { code: 'STEP-GRC', name: 'STEPBible Extended Strong’s Greek Lexicon (TBESG)', kind: 'Greek Lexicon', details: '11,034 entries with LXX Hebrew equivalents & grammatical notes', license: 'CC BY 4.0' },
  { code: 'STEP-HEB', name: 'STEPBible Extended Strong’s Hebrew Lexicon (TBESH)', kind: 'Hebrew Lexicon', details: '11,291 entries with disambiguated Hebrew & Aramaic homonyms', license: 'CC BY 4.0' },
  { code: 'DODSON', name: 'Dodson Greek-English Lexicon', kind: 'Greek Lexicon', details: '5,410 concise entries synthesizing Abbott-Smith, Berry, Souter & Strong', license: 'CC0 1.0' },
  { code: 'STRONGS-H', name: 'OpenScriptures Strong’s Hebrew & Aramaic Dictionary', kind: 'Hebrew Lexicon', details: '8,674 entries with derivations, KJV renderings & root notes', license: 'CC BY-SA 4.0 / PD' },
  { code: 'SYNTAX', name: 'MACULA Greek LOWFAT & Hebrew Clause Syntax Trees', kind: 'Syntax Trees', details: 'Interactive clause, phrase, and participant structure trees', license: 'CC BY 4.0' },
  { code: 'CNTR-MSS', name: 'CNTR Early NT Manuscript Collation', kind: 'Apparatus', details: 'Witness transcriptions for 𝔓45–𝔓75, א (Sinaiticus), B (Vaticanus), A, C, D, W', license: 'CC BY-SA 4.0' },
  { code: 'XREFS', name: 'Treasury of Scripture Knowledge / OpenBible', kind: 'Cross-References', details: '325,259 vote-ranked cross-references linked to every verse', license: 'CC BY 4.0' },
  { code: 'FATHERS', name: 'Ancient Church Fathers & Patristic Catenae', kind: 'Commentaries', details: '68,993 patristic commentary excerpts across 336 authors (AD 50–1300)', license: 'Public Domain / Open' },
  { code: 'TIPNR', name: 'STEPBible Proper Nouns (People, Places & Atlas)', kind: 'Entities & Atlas', details: '4,263 biblical people, places & offline historical geography map', license: 'CC BY 4.0' },
  { code: 'HG-GEO', name: 'History Globe Historical Geography Data', kind: 'Atlas & Geography', details: '1,271 places, borders (3500 BC–AD 1300), 62 journeys, 329 events, 60 battles & 773 ancient writer notes (History Globe / OpenBible / STEPBible / Cliopatria / Itiner-e / RiverATLAS / Pleiades / Natural Earth)', license: 'CC BY 4.0' },
  { code: 'HG-TEXT', name: 'History Globe Place Articles & Answered Questions', kind: 'Historical Articles', details: '746 place articles & 200 answered questions by Vadym Arnaut — stored separately and displayed verbatim & unchanged (non-commercial; EU TDM reserved)', license: 'CC BY-NC-ND 4.0' },
];

export const SHARE_SECTION_HTML = `
<section class="w98-window" aria-labelledby="share-heading">
  <div class="w98-titlebar alt-y2k">
    <div class="w98-title-left">
      <span aria-hidden="true">📡</span>
      <span class="w98-title-text">Share.exe — Tell Another Pastor or Seminary Student</span>
    </div>
    <div class="w98-win-controls" aria-hidden="true">
      <span class="w98-ctrl-btn">_</span>
      <span class="w98-ctrl-btn">□</span>
      <span class="w98-ctrl-btn">×</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <h2 id="share-heading">Know someone who misses BibleWorks? <span class="sparkle" aria-hidden="true">✦</span></h2>
      <p>
        ScriptureWorks has zero ad budget, zero subscriptions, and zero paywalls. If it blesses your
        sermon prep or Greek &amp; Hebrew reading, share <code>scriptureworks.app</code> with your
        study group, seminary cohort, or pastor friends.
      </p>
      <div class="share-strip">
        <a class="w98-btn primary sm" href="https://x.com/intent/tweet?text=Remember%20BibleWorks%3F%20Check%20out%20ScriptureWorks%20%E2%80%94%20a%20100%25%20free%2C%20open-source%2C%20offline%20Greek%20%26%20Hebrew%20Bible%20exegesis%20app%20for%20Mac%2C%20Windows%20%26%20Web.&url=https%3A%2F%2Fscriptureworks.app" target="_blank" rel="noopener noreferrer">𝕏 Share on X</a>
        <a class="w98-btn sm" href="https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fscriptureworks.app" target="_blank" rel="noopener noreferrer">in Share on LinkedIn</a>
        <button type="button" class="w98-btn y2k-pink sm" data-copy-text="Remember BibleWorks? 📖✨ ScriptureWorks is a 100% free, offline-friendly Greek & Hebrew Bible exegesis workbench for Mac, Windows & the web (MIT open source) → https://scriptureworks.app" data-copy-msg="Copied Instagram caption + scriptureworks.app link!" data-status-id="share-live-status">IG Copy for Instagram</button>
        <a class="w98-btn sm" href="https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fscriptureworks.app" target="_blank" rel="noopener noreferrer">f Facebook</a>
        <a class="w98-btn sm" href="mailto:?subject=ScriptureWorks%20%E2%80%94%20Free%20Offline%20BibleWorks%20Tribute&body=Thought%20you%20might%20love%20this%3A%20ScriptureWorks%20is%20a%20100%25%20free%2C%20open-source%2C%20offline%20Greek%2C%20Hebrew%20%26%20LXX%20Bible%20exegesis%20app%20for%20Mac%2C%20Windows%2C%20and%20Web.%0A%0Ahttps%3A%2F%2Fscriptureworks.app">✉ Email a Friend</a>
        <button type="button" class="w98-btn sm" data-copy-text="https://scriptureworks.app" data-copy-msg="Copied https://scriptureworks.app to clipboard!" data-status-id="share-live-status">📋 Copy Link</button>
      </div>
      <div id="share-live-status" class="share-status" role="status" aria-live="polite"></div>
    </div>
  </div>
</section>
`;

export function buildPages({ history = [], ...installers } = {}) {
  function installerLink(format, label, primary = true) {
    const asset = installers[format];
    return `<a class="w98-btn ${primary ? 'primary' : ''}" data-format="${format}" data-label="${label}"
      href="${asset?.url ?? GITHUB_URL + '/releases'}">${asset ? label + ' · ' + asset.tag : 'Find .' + format + ' on GitHub'}</a>`;
  }

  const softwareJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'ScriptureWorks',
    alternateName: 'ScriptureWorks Bible Exegesis Workbench',
    url: SITE_URL,
    applicationCategory: 'ReferenceApplication',
    operatingSystem: 'macOS 12+, Windows 10/11, Web (Offline PWA)',
    softwareVersion: '0.1.3',
    license: 'https://opensource.org/licenses/MIT',
    isAccessibleForFree: true,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    author: {
      '@type': 'Person',
      name: 'Ryder Wishart',
      url: CREATOR_URL,
    },
    description:
      'A 100% free, MIT open-source, offline-friendly original-language Bible exegesis workbench inspired by BibleWorks, featuring 25 compiled offline packs, 11 Greek & Hebrew lexicons, a Corpus-Driven SFL & Monosemic Lexical Profile + Thematic Graph Studio, 1,518 cached Free Use Bible translations & 26 commentaries, syntax trees, Church Fathers, and TSK cross-references.',
    featureList: [
      'BibleWorks-style Command Line & sub-millisecond morphological search',
      'Nestle 1904 Greek NT, Westminster Leningrad Codex Hebrew OT, Rahlfs Septuagint LXX, SRGNT',
      '11 offline lexicons: BDB, LSJ, STEPBible LSJ, Thayer, UBS SDGNT & SDBH, STEPBible TBESG & TBESH, Abbott-Smith, Dodson, OpenScriptures Strong’s Hebrew',
      'Corpus-Driven SFL & Monosemic Lexical Profile + Interactive Thematic Graph Studio (grounded in Barr, Porter & Wishart)',
      '1,518 cached Free Use Bible API translations & 26 classic commentaries alongside 68,993 Church Fathers quotes',
      'One-click deep-links to Accordance (BDAG/HALOT), Logos, Logeion & Sefaria',
      'Graphical Search Engine (GSE) with Granville Sharp & Genitive Absolute presets',
      'MACULA Greek LOWFAT & Hebrew clause syntax trees + Phrasing/Arcing Studio',
      'Deep-Zoom IIIF Manuscripts (Vaticanus, Bezae, Sinaiticus) & Offline Biblical Atlas',
      'Ed25519-signed automatic live updates with instant Update or Ignore controls',
    ],
  };

  return [
    // =========================================================================
    // 1. HOME PAGE
    // =========================================================================
    {
      slug: '',
      file: 'index.html',
      navKey: 'home',
      windowTitle: 'ScriptureWorks 98.exe — Free Offline Bible Exegesis Workbench',
      address: 'https://scriptureworks.app/',
      title: 'ScriptureWorks — Remember BibleWorks? Free, Offline Greek & Hebrew Bible Exegesis App',
      description:
        'Remember BibleWorks? ScriptureWorks is a 100% free, MIT open-source, offline-friendly tribute app for original-language Bible exegesis on macOS, Windows & the Web. 25 offline packs, 11 Greek & Hebrew lexicons, SFL Lexical Profile, 1,518 cached Bibles, syntax trees & Church Fathers.',
      jsonLd: [
        softwareJsonLd,
        {
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          name: 'ScriptureWorks',
          url: SITE_URL,
          potentialAction: {
            '@type': 'SearchAction',
            target: `${SITE_URL}/app/?q={search_term_string}`,
            'query-input': 'required name=search_term_string',
          },
        },
        {
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: [
            {
              '@type': 'Question',
              name: 'Is ScriptureWorks really 100% free with no subscription?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'Yes. ScriptureWorks is completely free forever, MIT open source, with zero subscriptions, zero paywalls, zero user accounts, and zero telemetry.',
              },
            },
            {
              '@type': 'Question',
              name: 'Does ScriptureWorks work offline?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'Yes. Both the native desktop apps (macOS and Windows) and the web app (via Service Worker + OPFS local caching) store all 25 compiled scholarly packs locally so every Greek, Hebrew, LXX, 11-lexicon, SFL lexical profile, syntax tree, and Church Fathers search runs offline — and any of the 1,518 Free Use Bible API translations or 26 commentaries you read are cached locally too.',
              },
            },
            {
              '@type': 'Question',
              name: 'How does ScriptureWorks handle BDAG, HALOT, and TDNT?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'Proprietary works like BDAG, HALOT, and TDNT cannot be bundled in a free app, so ScriptureWorks ships 11 open scholarly lexicons offline (BDB, LSJ, STEPBible LSJ, Thayer, UBS SDGNT/SDBH, STEPBible TBESG/TBESH, Abbott-Smith, Dodson, OpenScriptures Strong’s), adds a Corpus-Driven SFL & Monosemic Lexical Profile + Thematic Graph Studio built on Barr/Porter/Wishart corpus linguistics to replace TDNT-style word-study fallacies, and includes one-click deep-links straight to your owned Accordance (BDAG/HALOT), Logos, Logeion, and Sefaria resources.',
              },
            },
            {
              '@type': 'Question',
              name: 'How is ScriptureWorks related to BibleWorks?',
              acceptedAnswer: {
                '@type': 'Answer',
                text: 'ScriptureWorks is an independent open-source tribute inspired by the speed, Command Line, live hover Analysis/Use workflow, and text-first discipline of BibleWorks (1992–2018). It is not affiliated with BibleWorks, LLC.',
              },
            },
          ],
        },
      ],
      body: `
<section class="w98-window" aria-labelledby="hero-h1">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <img class="w98-title-icon" src="/icons/icon-192.png" alt="" width="16" height="16">
      <span class="w98-title-text">ScriptureWorks — Original-Language Bible Exegesis Workbench (v0.1.3)</span>
    </div>
    <div class="w98-win-controls" aria-hidden="true">
      <span class="w98-ctrl-btn">_</span>
      <span class="w98-ctrl-btn">□</span>
      <span class="w98-ctrl-btn">×</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="y2k-marquee-bar">
      <span>✦ <strong>REMEMBER BIBLEWORKS?</strong> THIS IS A LOVE LETTER TO FAST, TEXT-FIRST EXEGESIS</span>
      <span>25 OFFLINE PACKS · 11 LEXICONS · 1,518 BIBLES · \$0 FOREVER</span>
    </div>

    <div class="w98-paper">
      <div class="sticker-row">
        <span class="pop-sticker lime">✦ Free 4ever</span>
        <span class="pop-sticker cyan">100% Offline</span>
        <span class="pop-sticker pink">No Subscription fr</span>
        <span class="pop-sticker lavender">MIT Open Source</span>
      </div>

      <div class="hero-grid">
        <div>
          <h1 id="hero-h1">Remember BibleWorks?<br>Meet ScriptureWorks. <span class="sparkle" aria-hidden="true">✦</span></h1>
          <p class="lead">
            A <strong>100% free</strong>, <strong>offline-friendly</strong>, open-source tribute to
            <strong>BibleWorks (1992–2018)</strong> — rebuilt from the ground up in Rust for
            <strong>macOS</strong>, <strong>Windows</strong>, and the <strong>Web</strong>.
          </p>
          <p class="lead">
            Type <code>jn 3:16</code>, <code>.agapaw</code>, or <code>.pisteuw@vpa*</code> in the
            Command Line, hover any Greek or Hebrew word for instant morphology, <strong>11 offline
            lexicons</strong> (BDB, LSJ, Thayer, UBS, STEPBible, Abbott-Smith, Dodson), a
            <strong>Corpus-Driven SFL Lexical Profile</strong>, <strong>1,518 cached translations &amp;
            26 commentaries</strong>, MACULA syntax trees, and 68,993 Church Fathers quotes —
            without paying \$1,000+ for bloated software.
          </p>
          <div class="btn-row">
            <a class="w98-btn primary" href="/app/">⚡ Launch Web App Now ✦</a>
            <a class="w98-btn" href="/download/">💿 Download for Mac &amp; Windows</a>
            <a class="w98-btn" href="${GITHUB_URL}" target="_blank" rel="noopener noreferrer">⌘ GitHub (MIT)</a>
          </div>
          <div class="callout-note">
            <strong>Zero catch, seriously:</strong> No account walls. No cloud lock-in. Runs natively
            on macOS (Apple Silicon &amp; Intel) and Windows 10/11, or offline in any modern browser. Created by
            <a href="${CREATOR_URL}" target="_blank" rel="noopener noreferrer">Ryder Wishart</a>
            as a free gift to pastors, translators, seminary students, and scholars everywhere.
          </div>
        </div>

        <div class="cmd-sim-window" aria-label="Interactive BibleWorks command line launcher">
          <div class="w98-titlebar alt-y2k">
            <div class="w98-title-left">
              <span aria-hidden="true">⌨</span>
              <span class="w98-title-text">Command Line — Try It Live in /app/</span>
            </div>
          </div>
          <div class="cmd-sim-body">
            <div style="margin-bottom:6px;color:#b9c7f8;">Type a BibleWorks command &amp; press Enter to open the live workbench:</div>
            <form id="cmd-sim-form" class="cmd-sim-form" action="/app/" method="GET">
              <label class="skip-link" for="cmd-sim-input">BibleWorks command</label>
              <input id="cmd-sim-input" name="q" class="cmd-sim-input" type="text" value=".agapaw" placeholder="jn 3:16, .agapaw, .pisteuw@vpa*">
              <button type="submit" class="w98-btn primary sm">Run ▸</button>
            </form>
            <div class="cmd-chip-row" aria-label="Example commands">
              <button type="button" class="cmd-chip" data-cmd-chip="jn 3:16">jn 3:16</button>
              <button type="button" class="cmd-chip" data-cmd-chip=".agapaw">.agapaw</button>
              <button type="button" class="cmd-chip" data-cmd-chip=".pisteuw@vpa*">.pisteuw@vpa*</button>
              <button type="button" class="cmd-chip" data-cmd-chip=".*@vqp3ms">.*@vqp3ms</button>
              <button type="button" class="cmd-chip" data-cmd-chip="gen 1:1">gen 1:1</button>
            </div>
            <div class="biblical-preview">
              <div>
                <span class="morph-pill">N1904 · JHN 3:16</span>
                <div class="greek-line" lang="grc">Οὕτως γὰρ <strong>ἠγάπησεν</strong> ὁ θεὸς τὸν κόσμον…</div>
                <div style="font-size:11.5px;color:#333;">
                  <strong>ἀγαπάω</strong> · <code>V-AAI-3S</code> · Aorist Active Indicative 3rd Sg · UBS Domain 25.43 (Love)
                </div>
              </div>
              <div style="border-top:1px dashed #ccc;padding-top:7px;">
                <span class="morph-pill">WLC · GEN 1:1</span>
                <div class="hebrew-line" lang="he">בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ</div>
                <div style="font-size:11.5px;color:#333;">
                  <strong>בָּרָא</strong> · <code>Vqp3ms</code> · Qal Perfect 3ms · BDB + UBS SDBH + LXX <em>ἐποίησεν</em>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="stat-strip">
        <div class="stat-box"><span class="stat-num">25</span><span class="stat-label">Offline .spack Datasets</span></div>
        <div class="stat-box"><span class="stat-num">11</span><span class="stat-label">Offline Lexicons + SFL Profile</span></div>
        <div class="stat-box"><span class="stat-num">1,518</span><span class="stat-label">Cached Free Bible Translations</span></div>
        <div class="stat-box"><span class="stat-num">68,993</span><span class="stat-label">Church Fathers + 26 Commentaries</span></div>
        <div class="stat-box"><span class="stat-num">\$0</span><span class="stat-label">Forever · MIT Open Source</span></div>
      </div>
    </div>
  </div>
  <div class="w98-statusbar">
    <span class="w98-status-well grow">Ready · Rust WASM + Native Tauri v2 · 100% Local Processing</span>
    <span class="w98-status-well">MIT License</span>
    <span class="w98-status-well">Offline Ready</span>
  </div>
</section>

<section class="w98-window tour-window" aria-labelledby="tour-h2">
  <div class="w98-titlebar alt-y2k">
    <div class="w98-title-left">
      <span aria-hidden="true">▶</span>
      <span class="w98-title-text" id="tour-h2">One verse, every angle — a 49-second tour of John 3:16</span>
    </div>
  </div>
  <div class="w98-body">
    <video class="tour-video" autoplay muted loop playsinline preload="auto" controls
      poster="/media/tour-v1.jpg" width="1280" height="720"
      aria-label="Silent 49-second screen tour: the Greek text of John 3:16, word study, thematic formations graph, Church Fathers, atlas, phrasing outline and instant search">
      <source src="/media/tour-v1.mp4" type="video/mp4">
    </video>
  </div>
</section>

<section class="w98-window" aria-labelledby="why-tribute-h2">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <span aria-hidden="true">📖</span>
      <span class="w98-title-text">Why_We_Built_This.txt — The Text-First Exegesis Philosophy</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <h2 id="why-tribute-h2">Built for serious exegesis, not upsell carousels <span class="sparkle" aria-hidden="true">✧</span></h2>
      <p>
        If you ever used <strong>BibleWorks</strong> in seminary or the pastor’s study, you remember why
        nothing else felt quite the same: instant boot, keyboard-first Command Line, hover-to-parse
        Analysis &amp; Use windows, <code>Shift</code>-to-freeze inspection, Graphical Search Engine,
        Word List Manager, and zero clutter between you and the Greek and Hebrew text.
      </p>
      <p>
        When BibleWorks closed in 2018, pastors and students were left choosing between heavy,
        subscription-driven library platforms or web apps that break the second your Wi-Fi drops.
        <strong>ScriptureWorks</strong> brings that disciplined, lightning-fast exegetical workflow back —
        powered by open-licensed scholarly scholarship and a native Rust engine.
      </p>
      <div class="card-grid">
        <article class="w98-groupbox white">
          <h3>⌨ BibleWorks Command Line</h3>
          <p>Hit <code>Esc</code> from anywhere. Search lemmas (<code>.agapaw</code>), morphology masks (<code>.pisteuw@vpa*</code>, <code>.*@vqp3ms</code>), proximity (<code>.faith works;4</code>), or limit scope (<code>l rom</code>).</p>
          <p><a href="/command-line-guide/">Read Command Line Guide →</a></p>
        </article>
        <article class="w98-groupbox white">
          <h3>🏛 Greek, Hebrew &amp; 11 Offline Lexicons</h3>
          <p>Nestle 1904 + MACULA Greek, WLC + MACULA Hebrew, Rahlfs 1935 Septuagint, SRGNT, plus 11 offline lexicons (BDB, LSJ, STEPBible LSJ, Thayer, UBS SDGNT/SDBH, TBESG/TBESH, Abbott-Smith, Dodson, Strong’s) — plus 1-click Accordance (BDAG/HALOT), Logos, Logeion &amp; Sefaria links.</p>
          <p><a href="/greek-hebrew-exegesis/">Explore Original Languages →</a></p>
        </article>
        <article class="w98-groupbox white">
          <h3>🧬 Corpus-Driven SFL Lexical Profile</h3>
          <p>A linguistically disciplined, Barr/Porter/Wishart-grounded alternative to theological word-study fallacies: instant corpus register distributions, collocations, co-text profiles, and an interactive <strong>Thematic Graph Studio</strong>.</p>
          <p><a href="/greek-hebrew-exegesis/#sfl-profile">See How SFL Profiling Works →</a></p>
        </article>
        <article class="w98-groupbox white">
          <h3>🌐 1,518 Translations &amp; 26 Commentaries</h3>
          <p>Edge-cached Free Use Bible API integration brings 1,518 global Bible translations and 26 classic commentaries (Matthew Henry, Calvin, Barnes, Gill, JFB &amp; more) right into your parallel column — cached locally for offline re-reading.</p>
          <p><a href="/app/">Open Translations &amp; Commentaries →</a></p>
        </article>
        <article class="w98-groupbox white">
          <h3>✍ Sermon Prep &amp; Phrasing Studio</h3>
          <p>Auto-seeded clause phrasing &amp; arcing from MACULA syntax trees, Exegetical Markdown Dossier export, 68,993 Church Fathers quotes, 325,259 TSK cross-references, and persistent local verse notes.</p>
          <p><a href="/sermon-prep-tools/">See Sermon Prep Tools →</a></p>
        </article>
        <article class="w98-groupbox white">
          <h3>📜 Manuscripts &amp; Biblical Atlas</h3>
          <p>CNTR early manuscript collation (𝔓45–𝔓75, א, B, A, C, D, W), deep-zoom IIIF folios (Codex Vaticanus &amp; Bezae), and an offline Biblical Atlas with 1,271 historical places, borders from 3500 BC to AD 1300, 62 journeys, ancient writers, and verbatim articles powered by History Globe (CC BY 4.0 / CC BY-NC-ND 4.0).</p>
          <p><a href="/features/">Browse All 25+ Packs →</a></p>
        </article>
      </div>
    </div>
  </div>
</section>

<section class="w98-window" aria-labelledby="faq-home-h2">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <span aria-hidden="true">❓</span>
      <span class="w98-title-text">FAQ.hlp — Quick Answers</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <h2 id="faq-home-h2">Frequently Asked Questions</h2>
      <div class="faq-list">
        <details class="w98-faq" name="home-faq" open>
          <summary>Is ScriptureWorks really free forever? Where’s the paywall?</summary>
          <div class="faq-answer">There is no paywall, no “Pro” tier, and no subscription. The source code is <a href="${GITHUB_URL}" target="_blank" rel="noopener noreferrer">MIT-licensed on GitHub</a>, and every bundled Bible text and lexicon comes from generous open-licensed and public-domain scholarly projects (Clear-Bible MACULA, UBS Open License, CNTR, OpenScriptures BDB, Logeion LSJ, STEPBible, OpenBible, and Historical Christian Faith).</div>
        </details>
        <details class="w98-faq" name="home-faq">
          <summary>How is this different from Logos, Accordance, or BibleWorks?</summary>
          <div class="faq-answer">ScriptureWorks is an independent tribute to <a href="/bibleworks-alternative/">BibleWorks (1992–2018)</a>. Instead of selling a \$1,500 digital bookstore, it focuses purely on primary-source exegesis speed: sub-millisecond Rust search, instant hover parsing, syntax trees, and 100% offline reliability on macOS, Windows, and the web.</div>
        </details>
        <details class="w98-faq" name="home-faq">
          <summary>What about BDAG, HALOT, and TDNT?</summary>
          <div class="faq-answer">Proprietary copyrighted lexicons like BDAG, HALOT, and TDNT can’t be bundled in a free open-source app. Instead, ScriptureWorks ships <strong>11 scholarly lexicons offline</strong> (BDB, LSJ, STEPBible LSJ, Thayer, UBS SDGNT/SDBH, STEPBible TBESG/TBESH, Abbott-Smith, Dodson, OpenScriptures Strong’s), builds a live <strong>Corpus-Driven SFL &amp; Monosemic Lexical Profile + Thematic Graph Studio</strong> (grounded in James Barr, Stanley Porter &amp; Ryder Wishart’s corpus linguistics rather than TDNT-era concept-word fallacies), and gives you <strong>1-click deep-links</strong> to open the active lemma directly in your owned Accordance (BDAG/HALOT), Logos, Logeion, or Sefaria.</div>
        </details>
        <details class="w98-faq" name="home-faq">
          <summary>Can I run ScriptureWorks offline on a plane or in my study?</summary>
          <div class="faq-answer">Yes! The native macOS and Windows desktop apps bundle all 25 <code>.spack</code> files inside the application, and the <a href="/app/">web app</a> caches the engine and all 25 packs locally in your browser’s OPFS + Service Worker cache (plus any Free Use Bible API translations or commentaries you open) so it keeps working even with Wi-Fi turned completely off.</div>
        </details>
        <details class="w98-faq" name="home-faq">
          <summary>Who created ScriptureWorks?</summary>
          <div class="faq-answer">ScriptureWorks was created by <a href="${CREATOR_URL}" target="_blank" rel="noopener noreferrer">Ryder Wishart</a> as a free, open-source gift for pastors, translators, seminary students, and anyone who wants to study Scripture seriously in the original languages.</div>
        </details>
      </div>
    </div>
  </div>
</section>
${SHARE_SECTION_HTML}
`,
    },

    // =========================================================================
    // 2. BIBLEWORKS ALTERNATIVE PAGE
    // =========================================================================
    {
      slug: 'bibleworks-alternative',
      file: 'bibleworks-alternative/index.html',
      navKey: 'bibleworks',
      windowTitle: 'Remember_BibleWorks.txt — Free BibleWorks Alternative for Mac, Windows & Web',
      address: 'https://scriptureworks.app/bibleworks-alternative/',
      title: 'Remember BibleWorks? Free, Offline BibleWorks Alternative for macOS, Windows & Web | ScriptureWorks',
      description:
        'Looking for a true BibleWorks alternative on Windows, macOS, or the web? ScriptureWorks is a free, MIT open-source tribute featuring the BibleWorks Command Line, Shift-freeze Analysis window, GSE, WLM, VLM, and offline Greek/Hebrew/LXX.',
      jsonLd: [
        softwareJsonLd,
        {
          '@context': 'https://schema.org',
          '@type': 'Article',
          headline: 'Remember BibleWorks? Meet ScriptureWorks, the Free Offline BibleWorks Alternative',
          author: { '@type': 'Person', name: 'Ryder Wishart', url: CREATOR_URL },
          publisher: { '@type': 'Organization', name: 'ScriptureWorks', url: SITE_URL },
          mainEntityOfPage: `${SITE_URL}/bibleworks-alternative/`,
        },
      ],
      body: `
<section class="w98-window" aria-labelledby="bw-h1">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <span aria-hidden="true">💾</span>
      <span class="w98-title-text">BibleWorks_Tribute.doc — A Modern Home for Classic BibleWorks Muscle Memory</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">BibleWorks Alternative</li></ol></nav>
      <div class="sticker-row">
        <span class="pop-sticker holo">✦ BibleWorks Tribute</span>
        <span class="pop-sticker lime">Apple Silicon Native</span>
        <span class="pop-sticker cyan">Zero Subscription</span>
      </div>
      <h1 id="bw-h1">Remember BibleWorks? You’re home.</h1>
      <p class="lead">
        For 26 years (1992–2018), <strong>BibleWorks</strong> set the gold standard for original-language
        Bible exegesis. Pastors, professors, and seminary students didn’t love it because of flashy
        marketing — they loved it because <strong>your fingers never had to leave the keyboard</strong>,
        and hovering over a Greek participle gave you parsing, lexicon, and every occurrence in the
        New Testament in less than a millisecond.
      </p>
      <p>
        Since classic BibleWorks retired in 2018 and macOS dropped 32-bit support, keeping BibleWorks
        running on modern Windows PCs and Apple Silicon Macs has meant aging installers, fragile VMs,
        or migrating to expensive subscription suites.
        <strong>ScriptureWorks</strong> is an independent, MIT-licensed tribute built to carry that
        exact text-first craft forward on Windows, macOS, and the web — completely free, forever.
      </p>

      <h2>Muscle-Memory Workflow Parity</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Classic BibleWorks Feature</th>
              <th>How ScriptureWorks Delivers It</th>
              <th>Works Offline?</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>Command Line (<code>Esc</code>)</strong></td>
              <td>Press <code>Esc</code> from anywhere to jump verses (<code>jn 3:16</code>), run lemma/morph searches (<code>.agapaw</code>, <code>.pisteuw@vpa*</code>, <code>.*@vqp3ms</code>), set scopes (<code>l rom</code>), or add parallel versions (<code>d lxx</code>).</td>
              <td>Yes (0.2ms Rust)</td>
            </tr>
            <tr>
              <td><strong>Browse + Analysis + Use Columns</strong></td>
              <td>Single, Parallel, and Interlinear browse modes with instant hover parsing, 11 offline lexicon tabs (UBS, BDB, LSJ, STEPBible LSJ, Thayer, TBESG/TBESH, Abbott-Smith, Dodson, Strong’s), a live Corpus-Driven SFL Lexical Profile, 1-click Accordance (BDAG/HALOT) / Logos / Logeion / Sefaria deep-links, and an optional 4th split inspector pane.</td>
              <td>Yes</td>
            </tr>
            <tr>
              <td><strong>Hold <code>Shift</code> to Freeze</strong></td>
              <td>Hold <code>Shift</code> while moving your mouse from the Greek/Hebrew text to the Analysis Window so the inspected word stays locked.</td>
              <td>Yes</td>
            </tr>
            <tr>
              <td><strong>Graphical Search Engine (GSE)</strong></td>
              <td>Multi-node visual syntax &amp; agreement builder (Case, Gender, Number, Lemma) with one-click presets: <em>Granville Sharp</em>, <em>Genitive Absolute</em>, <em>Aorist Participle + Imperative</em>, <em>Hebrew Infinitive Absolute</em>.</td>
              <td>Yes</td>
            </tr>
            <tr>
              <td><strong>Word List Manager (WLM) &amp; VLM</strong></td>
              <td>Extract chapter/book vocabulary, find <em>hapax legomena</em>, run Book A vs. Book B set algebra (<code>A − B</code>, <code>A ∩ B</code>, <code>A ∪ B</code>), export CSV, and launch Flashcards.</td>
              <td>Yes</td>
            </tr>
            <tr>
              <td><strong>Synopsis &amp; Parallel Diff</strong></td>
              <td>Synoptic Gospel &amp; OT-in-NT harmony (WLC + LXX + N1904 + BSB) plus live critical edition variant diffs (<code>N1904</code> vs. <code>SRGNT</code>).</td>
              <td>Yes</td>
            </tr>
            <tr>
              <td><strong>Manuscripts &amp; Syntax Diagrams</strong></td>
              <td>CNTR early manuscript collation, MACULA Greek LOWFAT &amp; Hebrew syntax trees, Phrasing/Arcing Studio, Thematic Graph Studio, and IIIF deep-zoom codex viewer (Vaticanus, Bezae).</td>
              <td>Trees, graphs &amp; collation offline</td>
            </tr>
            <tr>
              <td><strong>1,518 Translations &amp; 26 Commentaries</strong></td>
              <td>Edge-cached Free Use Bible API integration adds 1,518 global Bible translations and 26 classic commentaries alongside the 25 bundled <code>.spack</code> packs.</td>
              <td>Cached offline after first read</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="callout-note">
        <strong>Independent Tribute Notice:</strong> ScriptureWorks is an independent open-source project
        created by <a href="${CREATOR_URL}" target="_blank" rel="noopener noreferrer">Ryder Wishart</a>
        and is not affiliated with or endorsed by BibleWorks, LLC.
      </div>

      <div class="btn-row">
        <a class="w98-btn primary" href="/app/?q=.pisteuw@vpa*">⚡ Try a Morph Search in Web App ✦</a>
        <a class="w98-btn" href="/download/">💿 Download for Mac &amp; Windows</a>
        <a class="w98-btn" href="/command-line-guide/">⌨ View Command Line Cheat Sheet</a>
      </div>
    </div>
  </div>
</section>
${SHARE_SECTION_HTML}
`,
    },

    // =========================================================================
    // 3. GREEK & HEBREW EXEGESIS PAGE
    // =========================================================================
    {
      slug: 'greek-hebrew-exegesis',
      file: 'greek-hebrew-exegesis/index.html',
      navKey: 'exegesis',
      windowTitle: 'Greek_Hebrew_Exegesis.hlp — NT Greek, Biblical Hebrew & Septuagint',
      address: 'https://scriptureworks.app/greek-hebrew-exegesis/',
      title: 'Free Greek New Testament, Hebrew Old Testament & Septuagint Exegesis Software | ScriptureWorks',
      description:
        'Study the Greek New Testament (N1904, SRGNT), Hebrew Old Testament (WLC), and Septuagint (Rahlfs LXX) offline with 11 lexicons (BDB, LSJ, Thayer, UBS SDGNT/SDBH, STEPBible, Abbott-Smith, Dodson), a Corpus-Driven SFL & Monosemic Lexical Profile, Thematic Graph Studio, MACULA syntax trees, and CNTR manuscript collation.',
      jsonLd: [softwareJsonLd],
      body: `
<section class="w98-window" aria-labelledby="gh-h1">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <span aria-hidden="true">🏛</span>
      <span class="w98-title-text">Original_Languages.hlp — Greek NT, Biblical Hebrew &amp; LXX Exegesis</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">Greek &amp; Hebrew Exegesis</li></ol></nav>
      <div class="sticker-row">
        <span class="pop-sticker cyan">Koine Greek NT</span>
        <span class="pop-sticker lavender">Biblical Hebrew &amp; Aramaic</span>
        <span class="pop-sticker lime">Rahlfs 1935 LXX</span>
      </div>
      <h1 id="gh-h1">Original-Language Bible Exegesis Without the \$1,000 Price Tag</h1>
      <p class="lead">
        Whether you are parsing a Greek aorist participle in Romans 8, checking a Hebrew Qal imperfect
        in Isaiah 53, or tracing an Old Testament quotation through the Septuagint (LXX), ScriptureWorks
        puts scholarly primary texts and lexicons a single hover away — completely free and offline.
      </p>

      <div class="card-grid">
        <article class="w98-groupbox white">
          <h3>Greek New Testament (N1904 &amp; SRGNT)</h3>
          <p>Powered by <strong>Clear-Bible MACULA Greek</strong> (Nestle 1904) and the <strong>CNTR Statistical Restoration Greek NT</strong>. Hover any token for lemma, morphological parsing, Strong’s number, UBS semantic domain, and live critical variant differences.</p>
          <p><a href="/app/?q=rom+8:1">Open Romans 8:1 in N1904 →</a></p>
        </article>
        <article class="w98-groupbox white">
          <h3>Hebrew &amp; Aramaic OT (WLC + MACULA)</h3>
          <p><strong>Westminster Leningrad Codex</strong> with OSHB morphology, Groves syntax, instant toggles for Hebrew vowel points (niqqud) and cantillation marks, plus aligned Septuagint equivalents.</p>
          <p><a href="/app/?q=gen+1:1">Open Genesis 1:1 in WLC →</a></p>
        </article>
        <article class="w98-groupbox white">
          <h3>Septuagint Bridge (Rahlfs 1935 LXX)</h3>
          <p>Full Rahlfs LXX with UPenn CATSS morphology. Right-click any Greek NT word and select <strong>Bridge → Search Lemma in LXX</strong> to see how the Greek Old Testament uses the same lemma.</p>
          <p><a href="/app/?q=d+lxx">Add LXX Parallel in App →</a></p>
        </article>
        <article class="w98-groupbox white">
          <h3>11 Classic &amp; Modern Lexicons Offline</h3>
          <p>Instant side-by-side entries from <strong>UBS SDGNT</strong>, <strong>UBS SDBH</strong>, <strong>Brown-Driver-Briggs (BDB)</strong>, <strong>Liddell-Scott-Jones (LSJ)</strong>, <strong>STEPBible Full LSJ</strong>, <strong>Thayer (1889)</strong>, <strong>STEPBible TBESG &amp; TBESH</strong>, <strong>Abbott-Smith (1922)</strong>, <strong>Dodson</strong>, and <strong>OpenScriptures Strong’s Hebrew</strong> — plus 1-click Accordance (BDAG/HALOT), Logos, Logeion &amp; Sefaria bridges.</p>
          <p><a href="/features/">View All 25 Scholarly Packs →</a></p>
        </article>
        <article class="w98-groupbox white">
          <h3>MACULA Syntax Trees &amp; Discourse</h3>
          <p>Inspect Greek LOWFAT trees and Hebrew clause hierarchies with Subject, Verb, Object, and Adjunct color-coding, then send any verse straight to the interactive <strong>Phrasing &amp; Arcing Studio</strong>.</p>
        </article>
        <article class="w98-groupbox white">
          <h3>Manuscript Collation &amp; IIIF Deep-Zoom</h3>
          <p>Compare early NT witnesses (𝔓45–𝔓75, Sinaiticus א, Vaticanus B, Alexandrinus A, Ephraemi C, Bezae D, Washingtonianus W) and zoom directly into high-resolution IIIF folios.</p>
        </article>
      </div>

      <h2 id="sfl-profile" style="margin-top:20px;">Beyond TDNT Word-Study Fallacies: Corpus-Driven SFL &amp; Monosemic Lexical Profiles</h2>
      <p>
        Rather than packing theological concepts into isolated dictionary entries, ScriptureWorks computes a live
        <strong>Corpus-Driven SFL (Systemic Functional Linguistics) &amp; Monosemic Lexical Profile</strong>
        for every Greek and Hebrew lemma — inspired by James Barr’s critique of illegitimate totality transfer,
        Stanley Porter’s register &amp; discourse-level linguistics, and Ryder Wishart’s research on monosemy
        and lexical networks in the Greek New Testament.
      </p>
      <p>
        Inspect register &amp; genre distribution across the corpus, statistically ranked co-occurring lemmas
        (collocations), grammatical &amp; transitivity patterns, and launch the interactive
        <strong>Thematic Graph Studio</strong> to visualize lexical cohesion and semantic chains across any passage.
      </p>

      <div class="btn-row">
        <a class="w98-btn primary" href="/app/?q=.agapaw">⚡ Open Greek &amp; Hebrew Workbench ✦</a>
        <a class="w98-btn" href="/command-line-guide/">⌨ Morphological Search Syntax</a>
      </div>
    </div>
  </div>
</section>
${SHARE_SECTION_HTML}
`,
    },

    // =========================================================================
    // 4. SERMON PREP TOOLS PAGE
    // =========================================================================
    {
      slug: 'sermon-prep-tools',
      file: 'sermon-prep-tools/index.html',
      navKey: 'sermon',
      windowTitle: 'Sermon_Prep_Kit.doc — Free Exegesis & Sermon Prep Software',
      address: 'https://scriptureworks.app/sermon-prep-tools/',
      title: 'Free Sermon Preparation & Bible Study Software for Pastors & Seminary Students | ScriptureWorks',
      description:
        'Prepare faithful, text-driven sermons faster with free offline Bible study software: Exegetical Markdown Dossiers, Phrasing & Arcing Studio, 68,993 Church Fathers quotes, 325,259 TSK cross-references, and Biblical Atlas.',
      jsonLd: [softwareJsonLd],
      body: `
<section class="w98-window" aria-labelledby="sp-h1">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <span aria-hidden="true">✍</span>
      <span class="w98-title-text">Sermon_Prep_Studio.doc — From Raw Text to Sunday Morning</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">Sermon Prep Tools</li></ol></nav>
      <div class="sticker-row">
        <span class="pop-sticker lime">Built for Pastors</span>
        <span class="pop-sticker pink">Seminary Ready</span>
        <span class="pop-sticker cyan">Markdown Export</span>
      </div>
      <h1 id="sp-h1">Free Sermon Preparation Software That Keeps the Text Front &amp; Center</h1>
      <p class="lead">
        Good preaching starts by observing what the text actually says — its clauses, repeated lemmas,
        Old Testament echoes, and how the historic church read it. ScriptureWorks gives every pastor,
        bi-vocational elder, missionary, and seminary student a complete exegetical desk for \$0.
      </p>

      <div class="card-grid">
        <article class="w98-groupbox white">
          <h3>📄 One-Click Exegetical Dossier</h3>
          <p>Export a structured Markdown brief for your preaching passage — complete with Greek/Hebrew text, word-by-word parsing, UBS glosses, cross-references, syntax notes, and patristic excerpts — ready for Obsidian, Notion, or Word.</p>
        </article>
        <article class="w98-groupbox white">
          <h3>📐 Phrasing &amp; Arcing Studio</h3>
          <p>Seeded automatically from MACULA syntax trees so you can indent subordinate clauses, label logical relationships (Ground, Purpose, Inference, Contrast), and export crisp SVG slides or Markdown.</p>
        </article>
        <article class="w98-groupbox white">
          <h3>⛪ 68,993 Church Fathers + 26 Commentaries</h3>
          <p>Read Chrysostom, Augustine, Athanasius, Irenaeus, and 330+ patristic interpreters (AD 50–1300) offline, alongside 26 cached classic commentaries (Matthew Henry, Calvin, Barnes, Gill, Jamieson-Fausset-Brown &amp; more) and 1,518 global Bible translations.</p>
        </article>
        <article class="w98-groupbox white">
          <h3>🔗 325,259 Ranked Cross-References</h3>
          <p>Treasury of Scripture Knowledge + OpenBible vote-ranked cross-references plus TF-IDF Lexical Parallels that surface passages sharing rare Greek or Hebrew vocabulary.</p>
        </article>
        <article class="w98-groupbox white">
          <h3>🗺 Offline Biblical Atlas &amp; Entities</h3>
          <p>4,263 STEPBible proper nouns (people, places, groups) automatically linked to your active verse, paired with an offline vector map of the biblical world.</p>
        </article>
        <article class="w98-groupbox white">
          <h3>🎓 Chapter Vocab Flashcards</h3>
          <p>Keep your Greek and Hebrew sharp during sermon prep: generate frequency-filtered vocabulary lists for next Sunday’s pericope and drill them in built-in flashcards.</p>
        </article>
      </div>

      <div class="btn-row">
        <a class="w98-btn primary" href="/app/">⚡ Start Preaching Prep in Web App ✦</a>
        <a class="w98-btn" href="/download/">💿 Download Desktop App (Mac &amp; Windows)</a>
      </div>
    </div>
  </div>
</section>
${SHARE_SECTION_HTML}
`,
    },

    // =========================================================================
    // 5. COMMAND LINE GUIDE PAGE
    // =========================================================================
    {
      slug: 'command-line-guide',
      file: 'command-line-guide/index.html',
      navKey: 'guide',
      windowTitle: 'Command_Line_CheatSheet.hlp — BibleWorks Syntax Reference',
      address: 'https://scriptureworks.app/command-line-guide/',
      title: 'BibleWorks Command Line & Morphological Search Guide | ScriptureWorks',
      description:
        'Master the ScriptureWorks Command Line: instant verse navigation, Greek & Hebrew lemma search, morphological wildcards (@vpa*, @vqp3ms), proximity queries, scope limits, and Graphical Search Engine (GSE) presets.',
      jsonLd: [
        softwareJsonLd,
        {
          '@context': 'https://schema.org',
          '@type': 'HowTo',
          name: 'How to Run Greek and Hebrew Morphological Searches in ScriptureWorks',
          step: [
            { '@type': 'HowToStep', name: 'Focus the Command Line', text: 'Press Esc from anywhere in ScriptureWorks to jump straight to the Command Line.' },
            { '@type': 'HowToStep', name: 'Enter a lemma or morphology query', text: 'Prefix searches with a period, such as .agapaw for a lemma or .pisteuw@vpa* for aorist participles of pisteuo.' },
            { '@type': 'HowToStep', name: 'Freeze & inspect tokens', text: 'Hover any Greek or Hebrew word in the results and hold Shift to freeze the Analysis Window while reading lexicons.' },
          ],
        },
      ],
      body: `
<section class="w98-window" aria-labelledby="cmd-h1">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <span aria-hidden="true">⌨</span>
      <span class="w98-title-text">Command_Line_Reference.hlp — Keyboard-First Exegesis</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">Command Line Guide</li></ol></nav>
      <div class="sticker-row">
        <span class="pop-sticker lime">Press Esc</span>
        <span class="pop-sticker cyan">Cmd/Ctrl + K</span>
        <span class="pop-sticker lavender">Hold Shift to Freeze</span>
      </div>
      <h1 id="cmd-h1">BibleWorks-Style Command Line Cheat Sheet</h1>
      <p class="lead">
        Press <code>Esc</code> at any time inside ScriptureWorks to focus the Command Line. Click any
        command below to run it immediately in the live web app.
      </p>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Command</th>
              <th>What It Does</th>
              <th>Try Live</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><code>jn 3:16</code> / <code>gen 1:1</code> / <code>rom 8:28</code></td>
              <td>Jump immediately to any Bible book, chapter, and verse.</td>
              <td><a href="/app/?q=jn+3:16">Run ▸</a></td>
            </tr>
            <tr>
              <td><code>.agapaw</code></td>
              <td>Search every occurrence of Greek lemma ἀγαπάω (accepts Latin transliteration or Unicode Greek/Hebrew).</td>
              <td><a href="/app/?q=.agapaw">Run ▸</a></td>
            </tr>
            <tr>
              <td><code>.agapaw kosmos</code></td>
              <td>Boolean AND search: verses containing both ἀγαπάω and κόσμος.</td>
              <td><a href="/app/?q=.agapaw+kosmos">Run ▸</a></td>
            </tr>
            <tr>
              <td><code>.pisteuw@vpa*</code></td>
              <td>Morphological mask: lemma πιστεύω parsed as a Verb, Participle, Aorist (any voice/case/number).</td>
              <td><a href="/app/?q=.pisteuw@vpa*">Run ▸</a></td>
            </tr>
            <tr>
              <td><code>.*@vqp3ms</code></td>
              <td>Hebrew morphology search in WLC: any verb in Qal Perfect 3rd Masculine Singular.</td>
              <td><a href="/app/?q=.*@vqp3ms">Run ▸</a></td>
            </tr>
            <tr>
              <td><code>.faith works;4</code></td>
              <td>Proximity search: “faith” and “works” occurring within 4 words of each other.</td>
              <td><a href="/app/?q=.faith+works;4">Run ▸</a></td>
            </tr>
            <tr>
              <td><code>'son of man</code></td>
              <td>Exact phrase search across the active translation.</td>
              <td><a href="/app/?q='son+of+man">Run ▸</a></td>
            </tr>
            <tr>
              <td><code>d lxx</code> / <code>d wlc</code></td>
              <td>Add a version (such as Rahlfs Septuagint or WLC) to the parallel display column.</td>
              <td><a href="/app/?q=d+lxx">Run ▸</a></td>
            </tr>
            <tr>
              <td><code>l rom</code> / <code>l nt</code></td>
              <td>Limit search scope to a single book (Romans) or testament (NT), or type <code>l</code> to clear limits.</td>
              <td><a href="/app/?q=l+rom">Run ▸</a></td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2>Graphical Search Engine (GSE) One-Click Presets</h2>
      <p>
        Need grammatical agreement across multiple tokens? Open <strong>Tools → Graphical Search (GSE)</strong>
        for pre-built queries including <strong>Granville Sharp Constructions</strong>,
        <strong>Genitive Absolutes</strong>, <strong>Aorist Participle + Imperative</strong>, and
        <strong>Hebrew Infinitive Absolute + Cognate Finite Verb</strong>.
      </p>
    </div>
  </div>
</section>
${SHARE_SECTION_HTML}
`,
    },

    // =========================================================================
    // 6. FEATURES & 25 PACKS PAGE
    // =========================================================================
    {
      slug: 'features',
      file: 'features/index.html',
      navKey: 'features',
      windowTitle: 'Scholarly_Packs_25.xls — Complete Feature Matrix & Attributions',
      address: 'https://scriptureworks.app/features/',
      title: 'All 25 Free Scholarly Bible Packs, 11 Lexicons & Features | ScriptureWorks',
      description:
        'Explore all 25 compiled .spack datasets included free in ScriptureWorks: N1904, WLC, LXX, SRGNT, BSB, WEB, KJV, ASV, YLT, 11 offline Greek & Hebrew lexicons (UBS, BDB, LSJ, STEPBible, Thayer, Abbott-Smith, Dodson, Strong’s), MACULA syntax trees, CNTR manuscripts, TSK, Church Fathers & TIPNR — plus 1,518 cached Free Use Bible API translations & 26 commentaries.',
      jsonLd: [softwareJsonLd],
      body: `
<section class="w98-window" aria-labelledby="feat-h1">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <span aria-hidden="true">📦</span>
      <span class="w98-title-text">25_Compiled_Spacks.xls — 100% Open &amp; Public-Domain Scholarship</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">Features &amp; 25 Packs</li></ol></nav>
      <div class="sticker-row">
        <span class="pop-sticker lime">25 Offline Packs</span>
        <span class="pop-sticker cyan">11 Offline Lexicons</span>
        <span class="pop-sticker pink">1,518 Cached Bibles</span>
        <span class="pop-sticker lavender">Open Licenses</span>
      </div>
      <h1 id="feat-h1">Everything Inside ScriptureWorks (25 Offline Packs + Free Bible API)</h1>
      <p class="lead">
        Every primary text, lexicon, syntax tree, apparatus, and patristic catena inside ScriptureWorks is
        compiled into a compact binary <code>.spack</code> format indexed with RoaringBitmaps — giving you
        sub-millisecond search across <strong>25 packs (~60 MB total)</strong> completely offline, augmented by
        <strong>1,518 edge-cached translations &amp; 26 commentaries</strong> from the Free Use Bible API.
      </p>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Dataset</th>
              <th>Category</th>
              <th>What’s Included</th>
              <th>License</th>
            </tr>
          </thead>
          <tbody>
            ${PACKS_CATALOG.map(
              (p) => `<tr>
              <td><code>${p.code}</code></td>
              <td><strong>${p.name}</strong></td>
              <td>${p.kind}</td>
              <td>${p.details}</td>
              <td>${p.license}</td>
            </tr>`
            ).join('\n')}
          </tbody>
        </table>
      </div>

      <div class="btn-row">
        <a class="w98-btn primary" href="/app/">⚡ Explore All 25 Packs Live ✦</a>
        <a class="w98-btn" href="${GITHUB_URL}/blob/main/ATTRIBUTIONS.md" target="_blank" rel="noopener noreferrer">📜 Full ATTRIBUTIONS.md</a>
      </div>
    </div>
  </div>
</section>
${SHARE_SECTION_HTML}
`,
    },

    // =========================================================================
    // 7. DOWNLOAD & APP STORE PAGE
    // =========================================================================
    {
      slug: 'download',
      file: 'download/index.html',
      navKey: 'download',
      windowTitle: 'ScriptureWorks — Web app & desktop downloads',
      address: 'https://scriptureworks.app/download/',
      title: 'Download ScriptureWorks — Free Windows (.exe / .msi), macOS DMG & Offline Web App',
      description:
        'Download ScriptureWorks free for Windows 10/11 (.exe / .msi), macOS (Apple Silicon DMG), install the offline Web App (PWA), or build from MIT open-source code on GitHub.',
      jsonLd: [softwareJsonLd],
      body: `
<section class="w98-window" aria-labelledby="dl-h1">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <span aria-hidden="true">💿</span>
      <span class="w98-title-text">ScriptureWorks — Web app &amp; desktop downloads</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">Download</li></ol></nav>
      <div class="sticker-row">
        <span class="pop-sticker lime">✦ Free Download</span>
        <span class="pop-sticker cyan">Windows 10/11</span>
        <span class="pop-sticker cyan">macOS 12+</span>
        <span class="pop-sticker pink">Offline PWA</span>
        <span class="pop-sticker lavender">MIT Open Source</span>
      </div>
      <h1 id="dl-h1">Download ScriptureWorks</h1>

      <article class="web-launch" id="browser">
        <div>
          <h2>Web app <span class="pick" hidden></span></h2>
          <p>Start studying in your browser. No installation required.</p>
        </div>
        <a class="w98-btn primary" href="/app/">Open web app →</a>
      </article>

      <h2>Desktop installers</h2>
      <div class="installer-list">
        <article class="w98-groupbox white" id="windows">
          <div>
            <h3>Windows <span class="pick" hidden></span></h3>
            <p>Windows 10 or 11 · 64-bit (x64)</p>
          </div>
          <div class="btn-row">
            ${installerLink('exe', 'Download .exe')}
            ${installerLink('msi', 'MSI', false)}
          </div>
        </article>
        <article class="w98-groupbox white" id="app-store">
          <div>
            <h3>macOS <span class="pick" hidden></span></h3>
            <p>macOS 12 or later · Apple silicon (M-series)</p>
          </div>
          <div class="btn-row">${installerLink('dmg', 'Download .dmg')}</div>
        </article>
      </div>

      <details class="w98-faq download-archive">
        <summary>All downloads &amp; previous versions</summary>
        <div class="faq-answer">
          <p>These are full desktop installers. The interface and study data can update separately inside ScriptureWorks.
            Installing an older release may keep a newer interface.</p>
          <p id="in-app-versions" hidden></p>
          <div class="table-wrap" hidden>
            <table aria-label="Desktop installers by release">
              <thead><tr><th>Release</th><th>Windows x64</th><th>Mac (Apple silicon)</th></tr></thead>
              <tbody id="release-list" data-history='${JSON.stringify(history)}'></tbody>
            </table>
          </div>
          <a href="${GITHUB_URL}/releases">See all releases and notes on GitHub ↗</a>
        </div>
      </details>
      <p id="legacy-installers"${Object.values(installers).some(asset => !asset.url.includes('_' + asset.tag.slice(1) + '_')) ? '' : ' hidden'}>
        The buttons show release numbers. Older installers may still say 0.1.3.</p>
      <div class="faq-list">
        <details class="w98-faq">
          <summary>Which installer should I choose?</summary>
          <div class="faq-answer">On a Mac? Check <strong>Apple menu → About This Mac</strong> for your chip. If it says Intel, use the web app.
            On Windows, choose the .exe for personal use or the MSI for managed installations.</div>
        </details>
        <details class="w98-faq">
          <summary>Do I need to download again?</summary>
          <div class="faq-answer">For interface and study data updates, choose <strong>Update &amp; Restart</strong> in ScriptureWorks.
            To check your installed desktop app and interface versions, click the version number in the status bar.
            The interface can be newer than the desktop app.</div>
        </details>
      </div>
      <p>ScriptureWorks is open source under the MIT license. <a href="${GITHUB_URL}">View source code</a></p>

      <h2 id="review" style="margin-top:20px;">Love ScriptureWorks? Leave a Review or Star! <span class="sparkle" aria-hidden="true">✦</span></h2>
      <p>
        Reviews help pastors, seminary students, and missionaries discover free original-language tools
        when searching for Bible exegesis and sermon prep apps.
      </p>
      <div class="btn-row">
        <a class="w98-btn y2k-pink" href="${GITHUB_URL}" target="_blank" rel="noopener noreferrer">★ Star ScriptureWorks on GitHub</a>
        <a class="w98-btn" href="mailto:${SUPPORT_EMAIL}?subject=ScriptureWorks%20Feedback">✉ Send Feedback to Ryder</a>
      </div>
    </div>
  </div>
</section>
${SHARE_SECTION_HTML}
`,
    },

    // =========================================================================
    // 8. PRIVACY POLICY PAGE (Required for Apple App Store!)
    // =========================================================================
    {
      slug: 'privacy',
      file: 'privacy/index.html',
      navKey: 'privacy',
      windowTitle: 'Privacy_Policy.txt — Zero Telemetry, 100% Local',
      address: 'https://scriptureworks.app/privacy/',
      title: 'Privacy Policy — ScriptureWorks (Zero Telemetry, 100% Offline)',
      description:
        'ScriptureWorks collects zero personal data, requires no account, runs zero third-party analytics trackers, and stores all notes, highlights, and study history 100% locally on your device.',
      jsonLd: [softwareJsonLd],
      body: `
<section class="w98-window" aria-labelledby="priv-h1">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <span aria-hidden="true">🔒</span>
      <span class="w98-title-text">Privacy_Policy.txt — ScriptureWorks</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">Privacy Policy</li></ol></nav>
      <h1 id="priv-h1">Privacy Policy</h1>
      <p><em>Effective Date: December 3, 2026 · Creator: <a href="${CREATOR_URL}" target="_blank" rel="noopener noreferrer">Ryder Wishart</a></em></p>

      <h2>The Short Version</h2>
      <div class="callout-note">
        <strong>ScriptureWorks collects zero personal data.</strong> There are no accounts, no analytics
        trackers, no advertising SDKs, and no cloud sync servers reading your sermon notes or Bible study history.
      </div>

      <h2>1. Data Stored Locally on Your Device</h2>
      <p>
        All Scripture searches, highlights, verse lists, phrasing diagrams, study notes, and preferences
        are stored exclusively on your own device (via local filesystem vault / browser
        <code>localStorage</code> and OPFS cache). This data never leaves your machine unless you
        explicitly export or share it yourself.
      </p>

      <h2>2. Optional Network Requests</h2>
      <ul>
        <li><strong>Web App &amp; Live Updates:</strong> Fetches static application assets, open-licensed <code>.spack</code> packs, and Ed25519-signed update manifests from <code>scriptureworks.app</code> so the app stays current and works offline. No user identifiers or tracking cookies are sent.</li>
        <li><strong>Free Use Bible API Cache:</strong> When you browse optional translations or commentaries beyond the 25 bundled offline packs, ScriptureWorks fetches them through our privacy-preserving edge cache at <code>scriptureworks.app/api/freebible/</code> and stores them locally on your device for offline re-reading.</li>
        <li><strong>IIIF Manuscript Deep-Zoom Viewer:</strong> When you explicitly open high-resolution manuscript images (e.g., Codex Vaticanus via DigiVatLib or Codex Bezae via Cambridge Digital Library), your device requests those public IIIF image tiles directly from the hosting library.</li>
        <li><strong>Outbound Share / Lexicon Deep-Links:</strong> Clicking an optional share link or external lexicon bridge (Accordance, Logos, Logeion, Sefaria, X, LinkedIn, GitHub, or App Store) opens that external destination in your browser or local app.</li>
      </ul>

      <h2>3. Children’s Privacy</h2>
      <p>ScriptureWorks does not knowingly collect personal information from anyone, including children under 13.</p>

      <h2>4. Contact</h2>
      <p>
        Questions about this privacy policy? Email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>
        or open an issue on <a href="${GITHUB_URL}" target="_blank" rel="noopener noreferrer">GitHub</a>.
      </p>
    </div>
  </div>
</section>
`,
    },

    // =========================================================================
    // 9. SUPPORT & CONTACT PAGE (Required for Apple App Store!)
    // =========================================================================
    {
      slug: 'support',
      file: 'support/index.html',
      navKey: 'support',
      windowTitle: 'Support_Help.hlp — Contact, Bug Reports & FAQ',
      address: 'https://scriptureworks.app/support/',
      title: 'Support & Contact — ScriptureWorks Bible Exegesis App',
      description:
        'Get help with ScriptureWorks for Windows, macOS, and Web, report bugs, request Greek/Hebrew study features, or contact creator Ryder Wishart at hello@scriptureworks.app.',
      jsonLd: [softwareJsonLd],
      body: `
<section class="w98-window" aria-labelledby="sup-h1">
  <div class="w98-titlebar">
    <div class="w98-title-left">
      <span aria-hidden="true">🛟</span>
      <span class="w98-title-text">Support_Center.hlp — ScriptureWorks Help &amp; Contact</span>
    </div>
  </div>
  <div class="w98-body">
    <div class="w98-paper">
      <nav class="breadcrumbs" aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li aria-current="page">Support</li></ol></nav>
      <h1 id="sup-h1">Support &amp; Contact</h1>
      <p class="lead">
        Need help with ScriptureWorks on Windows, macOS, or the web, spotted a morphology quirk, or want to
        suggest a new exegetical tool? Reach out anytime.
      </p>

      <div class="card-grid">
        <article class="w98-groupbox white">
          <h3>✉ Email Support</h3>
          <p>Write directly to <a href="mailto:${SUPPORT_EMAIL}"><strong>${SUPPORT_EMAIL}</strong></a> (routes straight to creator <a href="${CREATOR_URL}" target="_blank" rel="noopener noreferrer">Ryder Wishart</a>).</p>
        </article>
        <article class="w98-groupbox white">
          <h3>🐞 Bug Reports &amp; Feature Requests</h3>
          <p>Open a public issue or pull request on <a href="${GITHUB_URL}/issues" target="_blank" rel="noopener noreferrer">GitHub Issues</a>. ScriptureWorks is MIT open source.</p>
        </article>
      </div>

      <h2 style="margin-top:18px;">Troubleshooting</h2>
      <div class="faq-list">
        <details class="w98-faq" name="sup-faq" open>
          <summary>How do I make the Web App work 100% offline?</summary>
          <div class="faq-answer">Open <a href="/app/">scriptureworks.app/app/</a> once while online and wait a few seconds until the bottom status bar shows all 25/25 packs ready. ScriptureWorks caches both the Rust WASM engine and every <code>.spack</code> file locally in your browser’s OPFS and Service Worker storage (along with any Free Use Bible API chapters you view). You can also click “Install App” / “Add to Dock” in Chrome, Edge, or Safari.</div>
        </details>
        <details class="w98-faq" name="sup-faq">
          <summary>How do automatic live updates work?</summary>
          <div class="faq-answer">Both the desktop app (macOS &amp; Windows) and the web app automatically check for cryptographically signed (Ed25519) updates from <code>scriptureworks.app/updates/manifest.json</code>. Whenever a new release is ready, a non-intrusive <strong>Update Ready</strong> bar lets you click <strong>Update</strong> to apply it immediately or <strong>Ignore</strong> to dismiss that version until a newer release arrives.</div>
        </details>
        <details class="w98-faq" name="sup-faq">
          <summary>How do I inspect a Greek or Hebrew word without losing focus when moving the mouse?</summary>
          <div class="faq-answer">Hold down the <code>Shift</code> key while moving your cursor over to the Analysis Window (just like classic BibleWorks!), or click the Pin/Freeze button in the top appearance menu.</div>
        </details>
        <details class="w98-faq" name="sup-faq">
          <summary>Where are my verse notes saved?</summary>
          <div class="faq-answer">In the Windows and macOS desktop apps, notes are saved as plain Markdown files in your chosen local vault folder. In the web app, notes persist locally in your browser storage and can be exported via the Exegetical Dossier generator.</div>
        </details>
      </div>
    </div>
  </div>
</section>
`,
    },
  ];
}
