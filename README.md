# ScriptureWorks

> A **100% free**, open-source, offline-first original-language Bible exegesis workbench for macOS, Windows & the Web — created by [Ryder Wishart](https://ryderwishart.com) as a gift to pastors, translators, seminary students, and scholars everywhere.
>
> *Remember BibleWorks? ScriptureWorks is an independent MIT-licensed tribute inspired by the speed, keyboard ergonomics, and text-first exegesis discipline of BibleWorks (1992–2018).*

- **Website:** [https://scriptureworks.app](https://scriptureworks.app)
- **Live Web App (Offline PWA):** [https://scriptureworks.app/app/](https://scriptureworks.app/app/)
- **Creator:** [Ryder Wishart](https://ryderwishart.com)
- **License:** [MIT License](./LICENSE) (source code; bundled scholarly texts retain their respective open/public-domain licenses in [ATTRIBUTIONS.md](./ATTRIBUTIONS.md))

## What’s Inside (19 Compiled `.spack` Primary Source Packs)
- **Original Languages & Ancient Texts:**
  - `N1904` (Nestle 1904 Greek NT + Clear-Bible MACULA morphology, glosses & UBS domains)
  - `WLC` (Westminster Leningrad Codex Hebrew/Aramaic OT + OSHB morphology + Groves syntax + aligned LXX links)
  - `LXX` (Rahlfs 1935 Septuagint + UPenn CATSS morphology)
  - `SRGNT` (CNTR Statistical Restoration Greek NT)
- **Open English Translations:** `BSB`, `WEB`, `KJV`, `ASV` (1901), `YLT` (Young’s Literal)
- **Scholarly Lexicons:**
  - **UBS Semantic Dictionary of the Greek NT (SDGNT)** & **UBS Semantic Dictionary of Biblical Hebrew (SDBH)**
  - **Brown-Driver-Briggs Hebrew & Aramaic Lexicon (BDB)**
  - **Liddell-Scott-Jones Classical & LXX Greek Lexicon (LSJ)**
  - **Abbott-Smith Manual Greek Lexicon (1922)** with Hebrew/LXX equivalents
- **Syntax, Manuscripts & Ancient Secondary Data:**
  - **MACULA Greek LOWFAT & Hebrew Clause Syntax Trees (`SYNTAX`)**
  - **CNTR Early NT Manuscript Collation (`CNTR-MSS`)** — 𝔓45–𝔓75, א, B, A, C, D, W
  - **325,259** ranked Treasury of Scripture Knowledge / OpenBible cross-references (`XREFS`)
  - **68,993** Church Fathers commentary excerpts across **336 patristic authors** (AD 50–1300) (`FATHERS`)
  - **4,263** STEPBible TIPNR biblical people, places & entities (`TIPNR`) + offline **Biblical Atlas & Historical Geography** (1,271 places, state borders 3500 BC–AD 1300, 62 journeys, 329 events, 60 battles, 773 ancient writer citations under CC BY 4.0 + 746 verbatim place articles & 200 answered questions under CC BY-NC-ND 4.0 from [History Globe](https://historyglobe.app) — see [ATTRIBUTIONS.md](./ATTRIBUTIONS.md))
  - Direct **IIIF / High-Res Manuscript Deep-Zoom Viewer** (Sinaiticus, Vaticanus, Bezae, 𝔓66, 𝔓46, Leningradensis, Dead Sea Scrolls, NTVMR)

## Power Tools & Shortcuts
- **`Esc`** — Jump straight to the BibleWorks Command Line (`jn 3:16`, `.agapaw kosmos`, `.pisteuw@vpa*`, `.*@vqp3ms`, `.faith works;4`, `'son of man`, `d lxx`, `l rom`)
- **`Cmd/Ctrl+K`** — Global Quick Finder across Books, Verses, Lexicons, People & Places, and Tools
- **`Shift` (hold)** — Freeze the 3rd & 4th Analysis columns while moving the mouse
- **Graphical Search Engine (`GSE`)** — Visual multi-node query builder with Case/Gender/Number/Lemma agreement & scholarly presets (*Granville Sharp*, *Genitive Absolute*, *Aorist Participle + Imperative*, *Hebrew Infinitive Absolute + Cognate Verb*)
- **Word List Manager (`WLM`)** — Passage vocab extraction, *hapax legomena*, Book A vs. Book B set operations (`A − B`, `A ∩ B`, `A ∪ B`), CSV export & Flashcard launcher
- **Verse List Manager (`VLM`)** — Save/combine verse lists with RoaringBitmap set operations
- **Synopsis Window** — Synoptic Gospel & OT-in-NT quotation harmony (WLC + LXX + N1904 + BSB)
- **Phrasing Studio (Arcing / Bracketing)**, **Syntax Tree Viewer**, **Biblical Atlas**, **Morphology Color Filters**, **Vocabulary Flashcards**, **Persistent Verse Notes**, and **Exegetical Markdown Dossier Generator**

## Performance Benchmarking & Pre-Commit Gate
Every search, hover lookup, GSE agreement query, and Verse Hub hydration executes in Rust — natively on macOS & Windows (Tauri v2) and in Rust WebAssembly inside a dedicated Web Worker on the web (zero main-thread blocking, cached locally in OPFS for 100% offline study).

```bash
# Install the git pre-commit hook (warns on performance or bundle regressions; STRICT_PERF=1 hard-fails)
./scripts/install-hooks.sh

# Run the 16-workload release benchmark test harness directly
./scripts/bench.sh

# Refresh perf-baseline.json after intentional architecture upgrades
UPDATE_PERF_BASELINE=1 ./scripts/bench.sh
```

## Full Build from Scratch
```bash
# 1. Fetch open scholarly sources & compile .spack files
./scripts/fetch-sources.sh
cargo run --release -p scriptureworks-compiler

# 2. Build Rust WASM bridge
wasm-pack build crates/wasm --target web --out-dir ../../apps/web/src/wasm --release

# 3. Run web app locally
cd apps/web && npm install && npm run dev

# 4. Build unified marketing site + web app for Cloudflare Workers
cd apps/site && npm install && npm run build

# 5. Build native macOS desktop app (Tauri v2)
cd apps/desktop && npm install && npm run build
```

## Windows Desktop Build & GitHub Actions Releases
Since compiled `.spack` files are gitignored, run `node scripts/download-packs.mjs` (or compile them locally) before packaging on Windows or in CI:

```powershell
# On Windows 10/11 (requires Rust MSVC toolchain + Node 20+ + WebView2)
pwsh -File scripts/build-windows.ps1
```

Or build installers directly after downloading packs:
```bash
node scripts/download-packs.mjs
cd apps/desktop && npm ci && npm run build:windows
```

After a successful deployment from `main`, GitHub Actions checks the entire push for changes to native code, desktop configuration or packaging. If needed, the same run builds **Windows** (NSIS EXE and WiX MSI) and **macOS** (app and DMG) from the deployed commit, using the UI version for the release tag. Changes limited to the website or UI skip the installer build. If the previous commit is unavailable, CI builds both platforms as a precaution.

The desktop workflow also supports `vMAJOR.MINOR.PATCH` tags and manual runs. For a manual rebuild of an existing release, select its original tag as the source. Run `bash scripts/test-desktop-changes.sh` to test the change detection locally.

## Live Updates & Over-the-Air (OTA) Publishing
ScriptureWorks Desktop supports 3-tier background updates hosted at `https://scriptureworks.app/updates/`:
1. **OTA UI Bundles (`.tar.zst`)** — Updates the SolidJS workbench without re-signing or replacing the macOS `.app` bundle, served via the local `swapp://` protocol with Ed25519 signature verification and automatic crash rollback.
2. **OTA `.spack` Data Packs** — Delta-synced per-file by SHA-256 into `app_data_dir()/ota/packs/` and overlaid onto bundled packs.
3. **Native Binary Fallback (`tauri-plugin-updater`)** — Used only when Rust engine or native macOS capabilities change.

```bash
# 1. Generate local Ed25519 + Tauri signing keys (stored in gitignored .keys/)
node scripts/init-update-keys.mjs

# 2. Publish an Over-the-Air UI update (no macOS re-signing required)
node scripts/publish-update.mjs --ui-version 0.1.1 --notes "UI improvements & bug fixes"

# 3. Publish UI + changed .spack packs (upload updates-dist/ to https://scriptureworks.app/updates/)
node scripts/publish-update.mjs --ui-version 0.1.2 --packs n1904.spack,bsb.spack --include-iiif

# 4. Test an OTA update locally against a local HTTP server
node scripts/publish-update.mjs --ui-version 0.1.1 --base-url http://127.0.0.1:4177 --serve 4177
```

## License & Attributions
ScriptureWorks is open-source software released under the [MIT License](./LICENSE).
All bundled ancient texts, translations, lexicons, and scholarly datasets remain governed by their respective open and public-domain licenses — see [ATTRIBUTIONS.md](./ATTRIBUTIONS.md).
