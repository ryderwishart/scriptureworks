#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RAW="$ROOT_DIR/data-raw"
mkdir -p "$RAW"

echo "Downloading real open-licensed biblical primary datasets into $RAW ..."

fetch() {
  local url="$1"
  local dest="$2"
  if [ -s "$dest" ]; then
    echo "  [cached] $(basename "$dest")"
  else
    echo "  [fetch]  $(basename "$dest")"
    curl -fsSL "$url" -o "$dest.tmp" && mv "$dest.tmp" "$dest"
  fi
}

# Core original-language texts & UBS semantic dictionaries
fetch "https://raw.githubusercontent.com/Clear-Bible/macula-greek/main/Nestle1904/tsv/macula-greek-Nestle1904.tsv" \
      "$RAW/macula-greek-Nestle1904.tsv" &
fetch "https://media.githubusercontent.com/media/Clear-Bible/macula-hebrew/main/WLC/tsv/macula-hebrew.tsv" \
      "$RAW/macula-hebrew.tsv" &
fetch "https://raw.githubusercontent.com/Center-for-New-Testament-Restoration/SR/main/SR.tsv" \
      "$RAW/cntr-SR.tsv" &
fetch "https://raw.githubusercontent.com/ubsicap/ubs-open-license/main/dictionaries/greek/JSON/UBSGreekNTDic-v1.0-en.JSON" \
      "$RAW/UBSGreekNTDic-v1.0-en.JSON" &
fetch "https://raw.githubusercontent.com/ubsicap/ubs-open-license/main/dictionaries/hebrew/JSON/UBSHebrewDic-v0.9.4-en.JSON" \
      "$RAW/UBSHebrewDic-v0.9.4-en.JSON" &
fetch "https://raw.githubusercontent.com/translatable-exegetical-tools/Abbott-Smith/master/abbott-smith.tei_lemma.xml" \
      "$RAW/abbott-smith.tei_lemma.xml" &

# Septuagint (Rahlfs 1935 with morphology, lexemes, glosses)
fetch "https://raw.githubusercontent.com/eliranwong/LXX-Rahlfs-1935/master/01_wordlist_unicode/text_accented.csv" \
      "$RAW/lxx-text.csv" &
fetch "https://raw.githubusercontent.com/eliranwong/LXX-Rahlfs-1935/master/12-Marvel.Bible/09-lexemes.csv" \
      "$RAW/lxx-lexemes.csv" &
fetch "https://raw.githubusercontent.com/eliranwong/LXX-Rahlfs-1935/master/03a_morphology_with_JTauber_patches/patched_623693.csv" \
      "$RAW/lxx-morph.csv" &
fetch "https://raw.githubusercontent.com/eliranwong/LXX-Rahlfs-1935/master/12-Marvel.Bible/06-gloss.csv" \
      "$RAW/lxx-gloss.csv" &
fetch "https://raw.githubusercontent.com/eliranwong/LXX-Rahlfs-1935/master/12-Marvel.Bible/00-versification_original.csv" \
      "$RAW/lxx-versification.csv" &
fetch "https://raw.githubusercontent.com/eliranwong/LXX-Rahlfs-1935/master/08_versification/book_maps.csv" \
      "$RAW/lxx-book-maps.csv" &

# Open English translations (HelloAO / eBible.org)
fetch "https://bible.helloao.org/api/BSB/complete.simple.json" "$RAW/bsb.simple.json" &
fetch "https://bible.helloao.org/api/ENGWEBP/complete.simple.json" "$RAW/web.simple.json" &
fetch "https://bible.helloao.org/api/eng_kjv/complete.simple.json" "$RAW/kjv.simple.json" &
fetch "https://bible.helloao.org/api/eng_asv/complete.simple.json" "$RAW/asv.simple.json" &
fetch "https://bible.helloao.org/api/eng_ylt/complete.simple.json" "$RAW/ylt.simple.json" &

# Ranked Cross-References (OpenBible / TSK) & Patristic Commentaries (HistoricalChristianFaith) & STEPBible TIPNR
fetch "https://a.openbible.info/data/cross-references.zip" "$RAW/cross-references.zip" &
fetch "https://github.com/HistoricalChristianFaith/Commentaries-Database/releases/download/latest/commentaries.sqlite" \
      "$RAW/commentaries.sqlite" &
fetch "https://raw.githubusercontent.com/STEPBible/STEPBible-Data/master/Proper%20Nouns/TIPNR%20-%20Translators%20Individualised%20Proper%20Names%20with%20all%20References%20-%20STEPBible.org%20CC%20BY.txt" \
      "$RAW/tipnr.txt" &

wait

if [ -s "$RAW/cross-references.zip" ] && [ ! -s "$RAW/cross_references.txt" ]; then
  unzip -oq "$RAW/cross-references.zip" -d "$RAW"
fi

echo "All datasets ready:"
ls -lh "$RAW"
