# ScriptureWorks — Mac App Store Submission & ASO Kit

Copy-paste-ready metadata optimized for Bible study, sermon preparation, original-language exegesis, and former BibleWorks users on the Mac App Store.

## 1. App Record & Identifiers
- **Platform:** macOS (Apple Silicon + Intel, macOS 12.0+)
- **Bundle ID:** `com.ryderwishart.scriptureworks`
- **SKU:** `scriptureworks-macos`
- **Primary Category:** Reference (`public.app-category.reference`)
- **Secondary Category:** Education
- **Price:** Free (\$0.00) — no in-app purchases, no subscriptions, no ads
- **Age Rating:** 4+
- **License:** MIT Open Source (`https://github.com/ryderwishart/scriptureworks`)
- **Copyright:** `© 2026 Ryder Wishart`

## 2. ASO Listing Copy (Character-Count Verified)

### App Name (30 / 30 chars)
```
ScriptureWorks: Bible Exegesis
```

### Subtitle (27 / 30 chars)
```
Greek, Hebrew & Sermon Prep
```

### Keywords (99 / 100 chars — zero overlap with Name/Subtitle)
```
bibleworks,lexicon,seminary,pastor,septuagint,lxx,interlinear,morphology,commentary,offline,study,nt
```
*(Targets: Bible, exegesis, Greek, Hebrew, sermon, prep, BibleWorks, lexicon, seminary, pastor, Septuagint, LXX, interlinear, morphology, commentary, offline, study, NT)*

### Promotional Text (166 / 170 chars)
```
Remember BibleWorks? Study the Greek NT, Hebrew OT, and Septuagint completely free and 100% offline—with BDB, LSJ, UBS lexicons, syntax trees, and Church Fathers.
```

### Full Description
```
Remember BibleWorks? Meet ScriptureWorks — a 100% free, open-source, offline-friendly original-language Bible exegesis workbench crafted for pastors, seminary students, translators, and anyone who wants to study Scripture seriously.

No subscriptions. No paywalls. No user accounts. Just fast, distraction-free access to the biblical text.

BUILT FOR SPEED & EXEGESIS
• BibleWorks-Style Command Line (Esc): Jump to any verse (jn 3:16), run Greek & Hebrew lemma queries (.agapaw), morphological wildcard masks (.pisteuw@vpa*, .*@vqp3ms), proximity searches (.faith works;4), or limit scope (l rom) in sub-millisecond Rust speed.
• Instant Hover Parsing & Shift-Freeze: Hover any Greek or Hebrew word for instant morphology, glosses, lexicons, and corpus occurrences. Hold Shift to freeze the Analysis Window while moving your cursor.
• Single, Parallel & Interlinear Browse Modes: Compare original languages side-by-side with live parallel diff highlighting and morphology color coding.

19 SCHOLARLY PACKS INCLUDED FREE & OFFLINE
• Original Languages: Nestle 1904 Greek NT + Clear-Bible MACULA (N1904), Westminster Leningrad Codex Hebrew/Aramaic OT + OSHB morphology (WLC), Rahlfs 1935 Septuagint + CATSS morphology (LXX), and CNTR Statistical Restoration Greek NT (SRGNT).
• Open English Translations: Berean Standard Bible (BSB), World English Bible (WEB), King James Version (KJV), American Standard Version (1901), and Young’s Literal Translation (YLT).
• 5 Scholarly Lexicons: UBS Semantic Dictionary of the Greek NT (SDGNT), UBS Semantic Dictionary of Biblical Hebrew (SDBH), Brown-Driver-Briggs Hebrew Lexicon (BDB), Liddell-Scott-Jones Classical & LXX Greek Lexicon (LSJ), and Abbott-Smith Manual Greek Lexicon (1922).
• Syntax, Apparatus & Ancient History: MACULA Greek LOWFAT & Hebrew Clause Syntax Trees, CNTR Early NT Manuscript Collation (P45–P75, א, B, A, C, D, W), 325,259 ranked Treasury of Scripture Knowledge cross-references, 68,993 Church Fathers commentary excerpts across 336 authors (AD 50–1300), and 4,263 STEPBible proper nouns.

SERMON PREP & STUDY POWER TOOLS
• Graphical Search Engine (GSE): Visual multi-node syntax builder with presets for Granville Sharp, Genitive Absolute, Aorist Participle + Imperative, and Hebrew Infinitive Absolute.
• Phrasing & Arcing Studio: Auto-seeded from MACULA syntax trees — indent clauses, tag logical relations, and export SVG slides or Markdown.
• Exegetical Markdown Dossier: Generate a complete passage brief in one click for Obsidian, Notion, or sermon manuscripts.
• Word List & Verse List Managers + Flashcards: Extract passage vocabulary, find hapax legomena, compare books with set algebra, and drill Greek & Hebrew vocabulary.
• Deep-Zoom Manuscripts (IIIF) & Offline Biblical Atlas: Synced detached windows for multi-monitor study.

100% PRIVATE, OFFLINE & OPEN SOURCE
ScriptureWorks runs entirely on your Mac with zero telemetry and zero tracking. Source code is MIT-licensed and created by Ryder Wishart (ryderwishart.com) as a free gift to the church and academy.

ScriptureWorks is an independent open-source tribute inspired by BibleWorks (1992–2018) and is not affiliated with BibleWorks, LLC.
```

## 3. Required App Store Connect URLs
- **Marketing URL:** `https://scriptureworks.app/`
- **Support URL:** `https://scriptureworks.app/support/`
- **Privacy Policy URL:** `https://scriptureworks.app/privacy/`

## 4. App Privacy ("Nutrition Label")
- Select **No, we do not collect data from this app** → **Data Not Collected**.
- Export Compliance: `ITSAppUsesNonExemptEncryption` is already set to `false` in `apps/desktop/src-tauri/Info.plist`.

## 5. App Review Notes
```
ScriptureWorks is a 100% free, open-source (MIT) offline Bible exegesis desktop application.
- No login, account, or subscription is required.
- All 19 primary-source biblical datasets are bundled offline inside the app bundle.
- To test: launch the app, press Esc to focus the Command Line, type ".agapaw" or "rom 8:1", and hover over any Greek/Hebrew word to see instant morphological analysis and lexicons.
- Optional outbound network access (com.apple.security.network.client) is used solely when a user opens the Deep-Zoom IIIF Manuscript viewer (loading public manuscript folios from DigiVatLib / Cambridge Digital Library) or clicks an external share/website link.
```

## 6. Submitting Your First Mac App Store Build (2 Manual Apple Steps)
Your keychain currently has `Developer ID Application` & `Developer ID Installer` (for direct signed DMG distribution). To publish on the **Mac App Store**:

1. **Create App ID & Certificates** (Apple Developer Portal / Xcode → Settings → Accounts → Manage Certificates):
   - Register App ID `com.ryderwishart.scriptureworks` (macOS).
   - Create **Apple Distribution** (or **3rd Party Mac Developer Application**) and **3rd Party Mac Developer Installer** certificates.
   - Create & download a **Mac App Store** provisioning profile for `com.ryderwishart.scriptureworks`.
   - Create the new macOS App record in [App Store Connect](https://appstoreconnect.apple.com) using the metadata above.
2. **Build, Sandbox-Sign & Upload**:
   ```bash
   PROVISION_PROFILE="$HOME/Downloads/ScriptureWorks_AppStore.provisionprofile" \
   ./scripts/build-macos-appstore.sh
   ```
   Then upload `target/release/bundle/ScriptureWorks-MacAppStore.pkg` via **Transporter.app** (or pass `ASC_API_KEY` + `ASC_API_ISSUER` to upload directly from CLI).
3. Once approved, update `APP_STORE_REVIEW_URL` in `apps/web/src/components/ShareReviewModal.tsx` and `/download/` with your numeric App Store ID (`https://apps.apple.com/app/id<YOUR_ID>?action=write-review`).
