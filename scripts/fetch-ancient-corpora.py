#!/usr/bin/env python3
"""
Harvest, lemmatize, gloss, and normalize 10 Ancient Original-Language Corpus Packs
across all 3 historical phases for ScriptureWorks (PackKind::AncientCorpus / Tag 7u8).

Outputs `<stem>.jsonl` + `<stem>.meta.json` under `data-raw/ancient/`.
Run `cargo run --release -p scriptureworks-compiler --bin compile_ancient` afterwards.
"""

from __future__ import annotations

import concurrent.futures
import csv
import json
import os
import re
import sys
import unicodedata
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_RAW = ROOT / "data-raw"
OUT_DIR = DATA_RAW / "ancient"
CACHE_DIR = DATA_RAW / "ancient_cache"
GLAUX_LOCAL_DIR = Path("/Users/ryderwishart/prototypes/thematic-formations/data/glaux")

USER_AGENT = "ScriptureWorks-AncientHarvester/1.0"
GITHUB_RELEASE_BASE = "https://github.com/ryderwishart/scriptureworks/releases/download/ancient-packs-v1"


# ─────────────────────────────────────────────────────────────────────────────
# Normalization & HTTP / Cache Helpers
# ─────────────────────────────────────────────────────────────────────────────

def norm_grc(s: str) -> str:
    nfd = unicodedata.normalize("NFD", s)
    stripped = "".join(c for c in nfd if unicodedata.category(c) != "Mn")
    return "".join(c for c in stripped.lower().replace("ς", "σ") if c.isalpha())


def norm_heb(s: str) -> str:
    return "".join(c for c in s if "\u05d0" <= c <= "\u05ea")


def norm_syr(s: str) -> str:
    return "".join(c for c in s if "\u0710" <= c <= "\u072f")


def fetch_bytes(url: str, cache_rel: str | None = None, timeout: float = 35.0) -> bytes:
    if cache_rel:
        cp = CACHE_DIR / cache_rel
        if cp.is_file() and cp.stat().st_size > 0:
            return cp.read_bytes()
    last_err: Exception | None = None
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = resp.read()
            if cache_rel and data:
                cp = CACHE_DIR / cache_rel
                cp.parent.mkdir(parents=True, exist_ok=True)
                cp.write_bytes(data)
            return data
        except Exception as exc:
            last_err = exc
    raise RuntimeError(f"Failed fetching {url}: {last_err}")


def fetch_text(url: str, cache_rel: str | None = None, timeout: float = 35.0) -> str:
    return fetch_bytes(url, cache_rel=cache_rel, timeout=timeout).decode("utf-8", "replace")


def fetch_json(url: str, cache_rel: str | None = None, timeout: float = 35.0) -> Any:
    return json.loads(fetch_text(url, cache_rel=cache_rel, timeout=timeout))


def clean_gloss(raw: str) -> str:
    if not raw:
        return ""
    g = raw.strip().replace("_", " ")
    g = re.sub(r"\[([^\]]+)\]", r"\1", g)
    g = g.split(";")[0].split("/")[0].strip()
    if len(g) > 36:
        g = g[:35].rstrip() + "…"
    return g


def clean_wordnet_sense(sense: str) -> str:
    if not sense:
        return ""
    # e.g. "lawgiver.n.01" -> "lawgiver"
    base = sense.split(".")[0].replace("_", " ").strip()
    return base


# ─────────────────────────────────────────────────────────────────────────────
# Local Greek & Hebrew Dictionaries (N1904 + LXX + WLC + GLAUx)
# ─────────────────────────────────────────────────────────────────────────────

def build_local_lex_dicts() -> tuple[
    dict[str, tuple[str, str]],  # grc_norm_lemma -> (lemma, gloss)
    dict[str, tuple[str, str]],  # grc_norm_surface -> (lemma, gloss)
    dict[str, tuple[str, str]],  # heb_norm_lemma -> (lemma, gloss)
    dict[str, tuple[str, str]],  # heb_norm_surface -> (lemma, gloss)
    dict[str, str],              # verse_key ("43:1:1") -> concatenated English gloss keywords
    dict[str, str],              # ot_verse_key ("1:1:1") -> concatenated English gloss keywords
]:
    grc_lem: dict[str, tuple[str, str]] = {}
    grc_surf: dict[str, tuple[str, str]] = {}
    heb_lem: dict[str, tuple[str, str]] = {}
    heb_surf: dict[str, tuple[str, str]] = {}
    nt_verse_gloss: dict[str, list[str]] = {}
    ot_verse_gloss: dict[str, list[str]] = {}

    book_usfm_to_id = {
        "MAT": 40, "MRK": 41, "LUK": 42, "JHN": 43, "ACT": 44, "ROM": 45, "1CO": 46, "2CO": 47,
        "GAL": 48, "EPH": 49, "PHP": 50, "COL": 51, "1TH": 52, "2TH": 53, "1TI": 54, "2TI": 55,
        "TIT": 56, "PHM": 57, "HEB": 58, "JAS": 59, "1PE": 60, "2PE": 61, "1JN": 62, "2JN": 63,
        "3JN": 64, "JUD": 65, "REV": 66,
        "GEN": 1, "EXO": 2, "LEV": 3, "NUM": 4, "DEU": 5, "JOS": 6, "JDG": 7, "RUT": 8,
        "1SA": 9, "2SA": 10, "1KI": 11, "2KI": 12, "1CH": 13, "2CH": 14, "EZR": 15, "NEH": 16,
        "EST": 17, "JOB": 18, "PSA": 19, "PRO": 20, "ECC": 21, "SNG": 22, "ISA": 23, "JER": 24,
        "LAM": 25, "EZK": 26, "DAN": 27, "HOS": 28, "JOL": 29, "AMO": 30, "OBA": 31, "JON": 32,
        "MIC": 33, "NAM": 34, "HAB": 35, "ZEP": 36, "HAG": 37, "ZEC": 38, "MAL": 39,
    }

    # 1. MACULA Greek N1904
    n1904_tsv = DATA_RAW / "macula-greek-Nestle1904.tsv"
    if n1904_tsv.is_file():
        with n1904_tsv.open(encoding="utf-8") as f:
            reader = csv.DictReader(f, delimiter="\t")
            for row in reader:
                lem = (row.get("lemma") or "").strip()
                surf = (row.get("text") or "").strip()
                gl = clean_gloss(row.get("gloss") or row.get("english") or "")
                nl = norm_grc(lem)
                ns = norm_grc(surf)
                if nl and gl and nl not in grc_lem:
                    grc_lem[nl] = (lem, gl)
                if ns and lem and ns not in grc_surf:
                    grc_surf[ns] = (lem, gl)
                ref = (row.get("ref") or "").split("!")[0].strip()
                parts = ref.split()
                if len(parts) == 2 and ":" in parts[1]:
                    bid = book_usfm_to_id.get(parts[0])
                    if bid:
                        vk = f"{bid}:{parts[1]}"
                        if gl:
                            nt_verse_gloss.setdefault(vk, []).append(gl)

    # 2. LXX lexemes & glosses
    lxx_lex = DATA_RAW / "lxx-lexemes.csv"
    lxx_gl = DATA_RAW / "lxx-gloss.csv"
    lxx_txt = DATA_RAW / "lxx-text.csv"
    if lxx_lex.is_file() and lxx_gl.is_file():
        with lxx_lex.open(encoding="utf-8") as fl, lxx_gl.open(encoding="utf-8") as fg:
            for line_l, line_g in zip(fl, fg):
                pl = line_l.rstrip("\n").split("\t", 1)
                pg = line_g.rstrip("\n").split("\t", 1)
                if len(pl) == 2 and len(pg) == 2:
                    lem = pl[1].strip()
                    gl = clean_gloss(pg[1])
                    nl = norm_grc(lem)
                    if nl and gl and nl not in grc_lem:
                        grc_lem[nl] = (lem, gl)
        if lxx_txt.is_file():
            with lxx_txt.open(encoding="utf-8") as ft, lxx_lex.open(encoding="utf-8") as fl:
                for line_t, line_l in zip(ft, fl):
                    pt = line_t.rstrip("\n").split("\t", 1)
                    pl = line_l.rstrip("\n").split("\t", 1)
                    if len(pt) == 2 and len(pl) == 2:
                        ns = norm_grc(pt[1])
                        lem = pl[1].strip()
                        nl = norm_grc(lem)
                        if ns and ns not in grc_surf and nl in grc_lem:
                            grc_surf[ns] = grc_lem[nl]

    # 3. Enrich Greek senses from local GLAUx XMLs
    if GLAUX_LOCAL_DIR.is_dir():
        for xml_path in sorted(GLAUX_LOCAL_DIR.glob("*.xml"))[:80]:
            try:
                for _, elem in ET.iterparse(xml_path, events=("end",)):
                    if elem.tag == "word":
                        lem = elem.attrib.get("lemma", "")
                        sense = clean_wordnet_sense(elem.attrib.get("sense", ""))
                        form = elem.attrib.get("form", "")
                        nl = norm_grc(lem)
                        ns = norm_grc(form)
                        if nl and sense and nl not in grc_lem:
                            grc_lem[nl] = (lem, sense)
                        if ns and lem and ns not in grc_surf:
                            gl = grc_lem.get(nl, (lem, sense))[1]
                            grc_surf[ns] = (lem, gl)
                        elem.clear()
            except Exception:
                pass

    # 4. MACULA Hebrew (WLC)
    wlc_tsv = DATA_RAW / "macula-hebrew.tsv"
    if wlc_tsv.is_file():
        with wlc_tsv.open(encoding="utf-8") as f:
            reader = csv.DictReader(f, delimiter="\t")
            for row in reader:
                lem = (row.get("lemma") or "").strip()
                surf = (row.get("text") or "").strip()
                gl = clean_gloss(row.get("gloss") or row.get("english") or "")
                nl = norm_heb(lem)
                ns = norm_heb(surf)
                if nl and gl and nl not in heb_lem:
                    heb_lem[nl] = (lem or nl, gl)
                if ns and nl and ns not in heb_surf:
                    heb_surf[ns] = (lem or nl, gl or heb_lem.get(nl, (nl, ""))[1])
                ref = (row.get("ref") or "").split("!")[0].strip()
                parts = ref.split()
                if len(parts) == 2 and ":" in parts[1]:
                    bid = book_usfm_to_id.get(parts[0])
                    if bid:
                        vk = f"{bid}:{parts[1]}"
                        if gl:
                            ot_verse_gloss.setdefault(vk, []).append(gl)

    # Common Greek function glosses
    for lem, gl in [
        ("ὁ", "the"), ("καί", "and"), ("δέ", "but"), ("γάρ", "for"), ("οὖν", "therefore"),
        ("ἀλλά", "but"), ("ὅτι", "that"), ("ἵνα", "so that"), ("εἰ", "if"), ("ἐάν", "if"),
        ("ἐν", "in"), ("εἰς", "into"), ("ἐκ", "out of"), ("ἀπό", "from"), ("πρός", "toward"),
        ("διά", "through"), ("κατά", "according to"), ("μετά", "with"), ("περί", "concerning"),
        ("ὑπέρ", "for"), ("ὑπό", "by"), ("παρά", "beside"), ("ἐπί", "upon"), ("σύν", "with"),
        ("οὐ", "not"), ("οὐκ", "not"), ("μή", "not"), ("οὐδείς", "no one"), ("μηδείς", "no one"),
        ("εἰμί", "be"), ("γίνομαι", "become"), ("ἔχω", "have"), ("λέγω", "say"), ("ποιέω", "do"),
    ]:
        nl = norm_grc(lem)
        grc_lem.setdefault(nl, (lem, gl))
        grc_surf.setdefault(nl, (lem, gl))

    nt_vk_str = {k: " ".join(v[:18]) for k, v in nt_verse_gloss.items()}
    ot_vk_str = {k: " ".join(v[:18]) for k, v in ot_verse_gloss.items()}
    print(
        f"[lex] Loaded dicts: grc_lem={len(grc_lem):,} grc_surf={len(grc_surf):,} "
        f"heb_lem={len(heb_lem):,} heb_surf={len(heb_surf):,}"
    )
    return grc_lem, grc_surf, heb_lem, heb_surf, nt_vk_str, ot_vk_str


# ─────────────────────────────────────────────────────────────────────────────
# Text-Fabric (.tf) Parser
# ─────────────────────────────────────────────────────────────────────────────

def parse_tf_feature(text: str) -> dict[int, str]:
    out: dict[int, str] = {}
    in_body = False
    cur_id = 0
    for line in text.splitlines():
        if not in_body:
            if line.strip() == "":
                in_body = True
            continue
        if line == "":
            continue
        if "\t" in line:
            head, val = line.split("\t", 1)
            if "-" in head:
                a_str, b_str = head.split("-", 1)
                if a_str.isdigit() and b_str.isdigit():
                    a, b = int(a_str), int(b_str)
                    for nid in range(a, b + 1):
                        out[nid] = val
                    cur_id = b
                    continue
            if head.isdigit():
                cur_id = int(head)
                out[cur_id] = val
                continue
        cur_id += 1
        out[cur_id] = line
    return out


def parse_tf_oslots(text: str) -> dict[int, list[int]]:
    raw = parse_tf_feature(text)
    out: dict[int, list[int]] = {}
    for nid, spec in raw.items():
        slots: list[int] = []
        for part in spec.replace(",", " ").split():
            if "-" in part:
                a_s, b_s = part.split("-", 1)
                if a_s.isdigit() and b_s.isdigit():
                    slots.extend(range(int(a_s), int(b_s) + 1))
            elif part.isdigit():
                slots.append(int(part))
        out[nid] = slots
    return out


def parse_otype_ranges(text: str) -> dict[str, tuple[int, int]]:
    raw = parse_tf_feature(text)
    ranges: dict[str, tuple[int, int]] = {}
    for nid, otype in raw.items():
        if otype not in ranges:
            ranges[otype] = (nid, nid)
        else:
            lo, hi = ranges[otype]
            ranges[otype] = (min(lo, nid), max(hi, nid))
    return ranges


def write_pack(
    stem: str,
    file_name: str,
    epoch: str,
    manifest: dict[str, Any],
    passages: list[dict[str, Any]],
) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    meta = {
        "file": file_name,
        "epoch": epoch,
        "fallback_url": f"{GITHUB_RELEASE_BASE}/{file_name}",
        "manifest": manifest,
    }
    (OUT_DIR / f"{stem}.meta.json").write_text(json.dumps(meta, indent=2, ensure_ascii=False), encoding="utf-8")
    with (OUT_DIR / f"{stem}.jsonl").open("w", encoding="utf-8") as f:
        for p in passages:
            f.write(json.dumps(p, ensure_ascii=False) + "\n")
    tot_tok = sum(len(p["tokens"]) for p in passages)
    print(f"[write] {stem}: {len(passages):,} passages, {tot_tok:,} tokens -> {file_name}")


# ─────────────────────────────────────────────────────────────────────────────
# Shared GLAUx / Treebank XML Passage Extractor
# ─────────────────────────────────────────────────────────────────────────────

def parse_treebank_xml(
    xml_bytes: bytes,
    grc_lem: dict[str, tuple[str, str]],
    work_title: str,
    ref_prefix: str,
    stratum: str,
    stratum_order: int,
    date_min: int,
    date_max: int,
    genre: str,
    max_tokens: int,
    use_filename_ref: bool = False,
) -> list[dict[str, Any]]:
    passages: list[dict[str, Any]] = []
    tot_tok = 0
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        return passages

    # Group sentences into crisp 1-3 sentence passages (or per document for papyri)
    for sent in root.iter("sentence"):
        if tot_tok >= max_tokens:
            break
        words = list(sent.iter("word"))
        if not words:
            continue

        # Build wid -> 0-based position map for head_delta
        id_to_idx: dict[str, int] = {}
        kept_words: list[tuple[int, ET.Element]] = []
        for w in words:
            form = (w.attrib.get("regularized") or w.attrib.get("form") or "").strip()
            postag = w.attrib.get("postag", "")
            if not form or postag.startswith("u"):
                continue
            wid = w.attrib.get("id", "")
            idx = len(kept_words)
            if wid:
                id_to_idx[wid] = idx
            kept_words.append((idx, w))

        if len(kept_words) < 3:
            continue

        toks: list[list[Any]] = []
        for idx, w in kept_words:
            surf = (w.attrib.get("regularized") or w.attrib.get("form") or "").strip()
            lem = (w.attrib.get("lemma") or surf).strip()
            postag = w.attrib.get("postag", "")
            rel = w.attrib.get("relation", "")
            head_id = w.attrib.get("head", "0")
            head_delta = 0
            if head_id and head_id != "0" and head_id in id_to_idx:
                hd = id_to_idx[head_id] - idx
                if -30000 <= hd <= 30000:
                    head_delta = hd

            nl = norm_grc(lem)
            gl = grc_lem.get(nl, ("", ""))[1]
            if not gl:
                gl = clean_wordnet_sense(w.attrib.get("sense", ""))
            toks.append([surf, lem, gl, postag, head_delta, rel])

        if not toks:
            continue

        s_genre = sent.attrib.get("genre") or genre
        dmin, dmax = date_min, date_max
        if "period_min" in sent.attrib and "period_max" in sent.attrib:
            try:
                pmin = int(sent.attrib["period_min"])
                pmax = int(sent.attrib["period_max"])
                # Papyri periods in duke-nlp are centuries (positive CE, negative BCE)
                dmin = (pmin - 1) * 100 if pmin > 0 else pmin * 100
                dmax = pmax * 100 if pmax > 0 else (pmax + 1) * 100
            except ValueError:
                pass

        if use_filename_ref:
            fn = sent.attrib.get("filename") or sent.attrib.get("document_id") or "pap"
            sid = sent.attrib.get("id", "")
            ref = f"{fn} #{sid}" if sid else fn
            wk = sent.attrib.get("genre") or work_title
        else:
            first_w = kept_words[0][1]
            ch = first_w.attrib.get("div_chapter") or ""
            sec = first_w.attrib.get("div_section") or sent.attrib.get("id") or ""
            ref = f"{ref_prefix} {ch}.{sec}".strip(".") if ch else f"{ref_prefix} #{sec}"
            wk = work_title

        passages.append({
            "ref": ref,
            "work": wk,
            "stratum": stratum,
            "stratum_order": stratum_order,
            "date_min": dmin,
            "date_max": dmax,
            "genre": s_genre,
            "tokens": toks,
        })
        tot_tok += len(toks)

    return passages


# ─────────────────────────────────────────────────────────────────────────────
# Pack 1: GLAUx Second Temple & Hellenistic Greek (Local)
# ─────────────────────────────────────────────────────────────────────────────

def build_second_temple_grc(grc_lem: dict[str, tuple[str, str]]) -> None:
    if not GLAUX_LOCAL_DIR.is_dir():
        print("[skip] Local GLAUx dir not found")
        return
    manifest_rows = list(csv.DictReader((GLAUX_LOCAL_DIR / "manifest.tsv").open(encoding="utf-8"), delimiter="\t"))

    # Curate representative Second Temple Jewish + Hellenistic philosophical/historical works (~340k tokens)
    allow_authors = {
        "Philo Judaeus": (130_000, "Second Temple · Philo", 4),
        "Flavius Josephus": (80_000, "Second Temple · Josephus", 4),
        "Epictetus": (45_000, "Hellenistic · Stoic", 4),
        "Septuaginta": (60_000, "LXX Deuterocanon", 4),
        "Polybius": (25_000, "Hellenistic History", 4),
    }
    # Specific LXX Deuterocanonical/Pseudepigraphal TLGs
    lxx_deut_tlgs = {
        "0527-020", "0527-021", "0527-022", "0527-023", "0527-024",
        "0527-034", "0527-035", "0527-050", "0527-052", "0527-053", "0527-054",
    }

    author_used: dict[str, int] = {}
    passages: list[dict[str, Any]] = []

    for row in manifest_rows:
        author = row["author"]
        if author not in allow_authors:
            continue
        tlg = row["tlg"].strip()
        if author == "Septuaginta" and tlg not in lxx_deut_tlgs:
            continue
        cap, stratum, sorder = allow_authors[author]
        used = author_used.get(author, 0)
        if used >= cap:
            continue
        xml_path = GLAUX_LOCAL_DIR / f"{tlg}.xml"
        if not xml_path.is_file():
            continue

        title = row["title"]
        dmin = int(row["start"] or -100)
        dmax = int(row["end"] or 100)
        genre = row["genre"] or "Treatise"
        take_cap = min(cap - used, 28_000)

        short_auth = author.split()[-1]
        short_title = title.split()[0][:14]
        ps = parse_treebank_xml(
            xml_path.read_bytes(),
            grc_lem,
            work_title=f"{author}: {title}",
            ref_prefix=f"{short_auth} {short_title}",
            stratum=stratum,
            stratum_order=sorder,
            date_min=dmin,
            date_max=dmax,
            genre=genre,
            max_tokens=take_cap,
        )
        passages.extend(ps)
        author_used[author] = used + sum(len(p["tokens"]) for p in ps)

    write_pack(
        stem="anc-second-temple-grc",
        file_name="anc-second-temple-grc.spack",
        epoch="Second Temple & Papyri",
        manifest={
            "id": "anc-second-temple-grc",
            "code": "GLAUX-2T",
            "title": "Second Temple & Hellenistic Greek (Philo, Josephus, Deuterocanon, Epictetus)",
            "kind": "AncientCorpus",
            "language": "grc",
            "is_rtl": False,
            "has_morphology": True,
            "license": "CC BY-SA 4.0 / CC BY-NC",
            "attribution": "GLAUx Corpus (Alek Keersmaekers, KU Leuven) — Philo, Josephus, LXX Deuterocanon, Epictetus, Polybius",
            "source_url": "https://github.com/alekkeersmaekers/glaux",
        },
        passages=passages,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Pack 2: Greek Documentary Papyri (duke-nlp)
# ─────────────────────────────────────────────────────────────────────────────

def build_papyri_grc(grc_lem: dict[str, tuple[str, str]]) -> None:
    files = [
        ("Papyri_Letters1.xml", "Documentary Letter", 70_000),
        ("Papyri_Contracts1.xml", "Contract / Petition", 50_000),
        ("Papyri_Declarations1.xml", "Official Declaration", 45_000),
        ("Papyri_Administration.xml", "Administration / Decree", 45_000),
        ("Papyri_Pronouncements.xml", "Pronouncement / Edict", 25_000),
    ]
    base = "https://raw.githubusercontent.com/alekkeersmaekers/duke-nlp/master/xml"

    def worker(item: tuple[str, str, int]) -> list[dict[str, Any]]:
        fname, genre, cap = item
        data = fetch_bytes(f"{base}/{fname}", cache_rel=f"duke-nlp/{fname}", timeout=60.0)
        return parse_treebank_xml(
            data,
            grc_lem,
            work_title=f"DDbDP ({fname.replace('.xml', '')})",
            ref_prefix="P.Doc",
            stratum="Documentary Papyri",
            stratum_order=5,
            date_min=-250,
            date_max=400,
            genre=genre,
            max_tokens=cap,
            use_filename_ref=True,
        )

    passages: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
        for ps in ex.map(worker, files):
            passages.extend(ps)

    write_pack(
        stem="anc-papyri-grc",
        file_name="anc-papyri-grc.spack",
        epoch="Second Temple & Papyri",
        manifest={
            "id": "anc-papyri-grc",
            "code": "PAPYRI-GRC",
            "title": "Greek Documentary Papyri (DDbDP / duke-nlp)",
            "kind": "AncientCorpus",
            "language": "grc",
            "is_rtl": False,
            "has_morphology": True,
            "license": "CC BY 3.0",
            "attribution": "Duke Databank of Documentary Papyri (papyri.info) & Alek Keersmaekers (duke-nlp)",
            "source_url": "https://github.com/alekkeersmaekers/duke-nlp",
        },
        passages=passages,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Pack 3: Dead Sea Scrolls (ETCBC/dss + ETCBC/extrabiblical)
# ─────────────────────────────────────────────────────────────────────────────

def build_dss_heb(
    heb_lem: dict[str, tuple[str, str]],
    heb_surf: dict[str, tuple[str, str]],
) -> None:
    base = "https://raw.githubusercontent.com/ETCBC/dss/master/tf/2.0"
    feat_names = [
        "otype.tf", "oslots.tf", "scroll.tf", "fragment.tf", "line.tf",
        "biblical.tf", "g_cons.tf", "lex_utf8_etcbc.tf", "sp.tf",
    ]
    fetched: dict[str, str] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {
            name: ex.submit(fetch_text, f"{base}/{name}", f"dss/{name}", 60.0)
            for name in feat_names
        }
        for name, fut in futs.items():
            fetched[name] = fut.result()

    otypes = parse_otype_ranges(fetched["otype.tf"])
    oslots = parse_tf_oslots(fetched["oslots.tf"])
    scroll_f = parse_tf_feature(fetched["scroll.tf"])
    frag_f = parse_tf_feature(fetched["fragment.tf"])
    line_f = parse_tf_feature(fetched["line.tf"])
    biblical_f = parse_tf_feature(fetched["biblical.tf"])
    g_cons = parse_tf_feature(fetched["g_cons.tf"])
    lex_utf8 = parse_tf_feature(fetched["lex_utf8_etcbc.tf"])
    sp_f = parse_tf_feature(fetched["sp.tf"])

    # Map sign slot -> word node id
    w_lo, w_hi = otypes["word"]
    slot_to_word: dict[int, int] = {}
    for wid in range(w_lo, w_hi + 1):
        for s in oslots.get(wid, []):
            slot_to_word[s] = wid

    # Group lines by scroll, skipping biblical manuscripts
    passages: list[dict[str, Any]] = []
    tot_tok = 0
    max_tok = 200_000

    sc_lo, sc_hi = otypes["scroll"]
    ln_lo, ln_hi = otypes["line"]

    # Map slot -> scroll name via scroll oslots
    slot_to_scroll: dict[int, str] = {}
    for sc_id in range(sc_lo, sc_hi + 1):
        sname = scroll_f.get(sc_id, f"Qumran-{sc_id}")
        for s in oslots.get(sc_id, []):
            slot_to_scroll[s] = sname

    # Collect lines in groups of 3 per scroll/fragment so passages have rich thematic context
    current_group: list[int] = []
    current_key = ""

    def flush_lines(lids: list[int], sname: str) -> None:
        nonlocal tot_tok
        if not lids or tot_tok >= max_tok:
            return
        seen_w: set[int] = set()
        toks: list[list[Any]] = []
        first_frag = frag_f.get(lids[0], "")
        first_ln = line_f.get(lids[0], "")
        last_ln = line_f.get(lids[-1], "")
        for lid in lids:
            for s in oslots.get(lid, []):
                wid = slot_to_word.get(s)
                if not wid or wid in seen_w:
                    continue
                seen_w.add(wid)
                if biblical_f.get(wid) == "1":
                    continue
                surf = (g_cons.get(wid) or "").strip()
                if not surf:
                    continue
                lem_raw = (lex_utf8.get(wid) or surf).strip().rstrip("/=[")
                pos = sp_f.get(wid, "")
                nl = norm_heb(lem_raw)
                ns = norm_heb(surf)
                gl = heb_lem.get(nl, ("", ""))[1] or heb_surf.get(ns, ("", ""))[1]
                toks.append([surf, lem_raw or nl, gl, pos, 0, ""])
        if len(toks) < 3:
            return
        ln_span = f"{first_ln}–{last_ln}" if last_ln and last_ln != first_ln else first_ln
        ref = f"{sname} {first_frag}:{ln_span}".strip(" :")
        passages.append({
            "ref": ref,
            "work": f"Qumran {sname}",
            "stratum": "Dead Sea Scrolls (Qumran)",
            "stratum_order": 4,
            "date_min": -200,
            "date_max": 68,
            "genre": "Qumran Scroll",
            "tokens": toks,
        })
        tot_tok += len(toks)

    for lid in range(ln_lo, ln_hi + 1):
        if tot_tok >= max_tok:
            break
        slots = oslots.get(lid, [])
        if not slots:
            continue
        sname = slot_to_scroll.get(slots[0], "DSS")
        frag = frag_f.get(lid, "")
        key = f"{sname}:{frag}"
        if key != current_key or len(current_group) >= 3:
            flush_lines(current_group, current_key.split(":")[0])
            current_group = [lid]
            current_key = key
        else:
            current_group.append(lid)
    flush_lines(current_group, current_key.split(":")[0])

    # Also add ETCBC/extrabiblical (Ben Sira / classical extra-biblical Hebrew)
    eb_base = "https://raw.githubusercontent.com/ETCBC/extrabiblical/master/tf/0.2"
    eb_names = ["otype.tf", "oslots.tf", "book.tf", "chapter.tf", "verse.tf", "g_word_utf8.tf", "lex_utf8.tf", "sp.tf"]
    eb_f: dict[str, str] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {n: ex.submit(fetch_text, f"{eb_base}/{n}", f"extrabib/{n}", 60.0) for n in eb_names}
        for n, fut in futs.items():
            eb_f[n] = fut.result()

    eb_otypes = parse_otype_ranges(eb_f["otype.tf"])
    eb_oslots = parse_tf_oslots(eb_f["oslots.tf"])
    eb_book = parse_tf_feature(eb_f["book.tf"])
    eb_ch = parse_tf_feature(eb_f["chapter.tf"])
    eb_vs = parse_tf_feature(eb_f["verse.tf"])
    eb_word = parse_tf_feature(eb_f["g_word_utf8.tf"])
    eb_lex = parse_tf_feature(eb_f["lex_utf8.tf"])
    eb_sp = parse_tf_feature(eb_f["sp.tf"])

    b_lo, b_hi = eb_otypes["book"]
    slot_book: dict[int, str] = {}
    for bid in range(b_lo, b_hi + 1):
        bn = eb_book.get(bid, "ExtraBib")
        for s in eb_oslots.get(bid, []):
            slot_book[s] = bn
    c_lo, c_hi = eb_otypes["chapter"]
    slot_ch: dict[int, str] = {}
    for cid in range(c_lo, c_hi + 1):
        cn = eb_ch.get(cid, "1")
        for s in eb_oslots.get(cid, []):
            slot_ch[s] = cn

    v_lo, v_hi = eb_otypes["verse"]
    for vid in range(v_lo, v_hi + 1):
        slots = eb_oslots.get(vid, [])
        if not slots:
            continue
        toks = []
        for wid in slots:
            surf = (eb_word.get(wid) or "").strip()
            if not surf:
                continue
            lem = (eb_lex.get(wid) or surf).strip().rstrip("/=[")
            nl = norm_heb(lem)
            ns = norm_heb(surf)
            gl = heb_lem.get(nl, ("", ""))[1] or heb_surf.get(ns, ("", ""))[1]
            toks.append([surf, lem or nl, gl, eb_sp.get(wid, ""), 0, ""])
        if len(toks) < 2:
            continue
        bn = slot_book.get(slots[0], "ExtraBib")
        ch = slot_ch.get(slots[0], "1")
        vs = eb_vs.get(vid, "1")
        passages.append({
            "ref": f"{bn} {ch}:{vs}",
            "work": f"Extra-Biblical Hebrew ({bn})",
            "stratum": "Second Temple Hebrew (Ben Sira / Inscr.)",
            "stratum_order": 4,
            "date_min": -200,
            "date_max": 100,
            "genre": "Wisdom / Inscription",
            "tokens": toks,
        })

    write_pack(
        stem="anc-dss-heb",
        file_name="anc-dss-heb.spack",
        epoch="Second Temple & Papyri",
        manifest={
            "id": "anc-dss-heb",
            "code": "DSS-QUMRAN",
            "title": "Dead Sea Scrolls & Extra-Biblical Hebrew (ETCBC)",
            "kind": "AncientCorpus",
            "language": "heb",
            "is_rtl": True,
            "has_morphology": True,
            "license": "CC BY-NC 4.0 / MIT",
            "attribution": "ETCBC Dead Sea Scrolls (Martin Abegg / Martijn Naaijer / Dirk Roorda) & ETCBC Extra-Biblical Hebrew",
            "source_url": "https://github.com/ETCBC/dss",
        },
        passages=passages,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Pack 4: Apostolic Fathers & Early Patristics (GLAUx Clement + First1KGreek)
# ─────────────────────────────────────────────────────────────────────────────

def parse_tei_greek_passages(
    xml_bytes: bytes,
    grc_lem: dict[str, tuple[str, str]],
    grc_surf: dict[str, tuple[str, str]],
    work_title: str,
    ref_prefix: str,
    date_min: int,
    date_max: int,
    max_tokens: int,
) -> list[dict[str, Any]]:
    passages: list[dict[str, Any]] = []
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError:
        return passages

    tot_tok = 0
    # Gather text from TEI <body> <p> or <div type="textpart">
    body = None
    for el in root.iter():
        if el.tag.endswith("}body") or el.tag == "body":
            body = el
            break
    if body is None:
        return passages

    # Collect units from leaf div[@type='textpart'] or <p>
    units: list[tuple[str, str]] = []
    for div in body.iter():
        tag = div.tag.split("}")[-1]
        if tag == "div" and div.attrib.get("type") == "textpart":
            # Only leaf textparts (no child div textpart)
            has_child_tp = any(
                c.tag.split("}")[-1] == "div" and c.attrib.get("type") == "textpart"
                for c in div
            )
            if not has_child_tp:
                n = div.attrib.get("n") or str(len(units) + 1)
                txt = " ".join("".join(div.itertext()).split())
                if txt:
                    units.append((n, txt))

    if not units:
        for idx, p_el in enumerate(body.iter()):
            if p_el.tag.split("}")[-1] == "p":
                txt = " ".join("".join(p_el.itertext()).split())
                if txt:
                    units.append((str(idx + 1), txt))

    for sec, txt in units:
        if tot_tok >= max_tokens:
            break
        raw_words = re.findall(r"[\u0370-\u03ff\u1f00-\u1fff]+", txt)
        if len(raw_words) < 3:
            continue
        toks = []
        for surf in raw_words[:180]:
            ns = norm_grc(surf)
            if ns in grc_surf:
                lem, gl = grc_surf[ns]
            elif ns in grc_lem:
                lem, gl = grc_lem[ns]
            else:
                lem, gl = surf.lower(), ""
            toks.append([surf, lem, gl, "", 0, ""])
        passages.append({
            "ref": f"{ref_prefix} {sec}",
            "work": work_title,
            "stratum": "Apostolic Fathers & Patristics",
            "stratum_order": 9,
            "date_min": date_min,
            "date_max": date_max,
            "genre": "Patristic / Apostolic",
            "tokens": toks,
        })
        tot_tok += len(toks)
    return passages


def build_patristic_grc(
    grc_lem: dict[str, tuple[str, str]],
    grc_surf: dict[str, tuple[str, str]],
) -> None:
    passages: list[dict[str, Any]] = []

    # 1. Local GLAUx Clement of Alexandria (full dependency parses!)
    if GLAUX_LOCAL_DIR.is_dir():
        manifest_rows = list(csv.DictReader((GLAUX_LOCAL_DIR / "manifest.tsv").open(encoding="utf-8"), delimiter="\t"))
        clem_toks = 0
        for row in manifest_rows:
            if row["author"] != "Clemens Alexandrinus":
                continue
            if clem_toks >= 90_000:
                break
            tlg = row["tlg"].strip()
            xml_path = GLAUX_LOCAL_DIR / f"{tlg}.xml"
            if not xml_path.is_file():
                continue
            title = row["title"]
            ps = parse_treebank_xml(
                xml_path.read_bytes(),
                grc_lem,
                work_title=f"Clement of Alexandria: {title}",
                ref_prefix=f"Clem {title.split()[0][:10]}",
                stratum="Apostolic Fathers & Patristics",
                stratum_order=9,
                date_min=180,
                date_max=215,
                genre="Patristic Theology",
                max_tokens=min(30_000, 90_000 - clem_toks),
            )
            passages.extend(ps)
            clem_toks += sum(len(p["tokens"]) for p in ps)

    # 2. Apostolic Fathers + Justin Martyr from OpenGreekAndLatin/First1KGreek
    f1k_works = [
        ("tlg1311", "tlg001", "tlg1311.tlg001.1st1K-grc1.xml", "Didache", "Did", 80, 120, 10_000),
        ("tlg1271", "tlg001", "tlg1271.tlg001.1st1K-grc1.xml", "1 Clement", "1 Clem", 90, 100, 20_000),
        ("tlg1271", "tlg002", "tlg1271.tlg002.1st1K-grc1.xml", "2 Clement", "2 Clem", 120, 150, 10_000),
        ("tlg1443", "tlg001", "tlg1443.tlg001.1st1K-grc1.xml", "Ignatius Epistles", "Ign", 105, 115, 20_000),
        ("tlg1622", "tlg001", "tlg1622.tlg001.1st1K-grc1.xml", "Polycarp Philippians", "Pol Phil", 110, 135, 8_000),
        ("tlg1216", "tlg001", "tlg1216.tlg001.1st1K-grc1.xml", "Epistle of Barnabas", "Barn", 90, 130, 15_000),
        ("tlg1419", "tlg001", "tlg1419.tlg001.1st1K-grc1.xml", "Shepherd of Hermas", "Herm", 110, 150, 35_000),
        ("tlg0646", "tlg004", "tlg0646.tlg004.1st1K-grc1.xml", "Epistle to Diognetus", "Diogn", 130, 200, 8_000),
        ("tlg0645", "tlg001", "tlg0645.tlg001.1st1K-grc1.xml", "Justin Martyr: First Apology", "Justin 1 Apol", 150, 160, 25_000),
        ("tlg0645", "tlg003", "tlg0645.tlg003.1st1K-grc1.xml", "Justin Martyr: Dialogue with Trypho", "Justin Dial", 155, 165, 35_000),
    ]
    f1k_base = "https://raw.githubusercontent.com/OpenGreekAndLatin/First1KGreek/master/data"

    def fetch_f1k(item: tuple[str, str, str, str, str, int, int, int]) -> list[dict[str, Any]]:
        tlg, sub, xml_name, title, ref_p, dmin, dmax, cap = item
        url = f"{f1k_base}/{tlg}/{sub}/{xml_name}"
        try:
            data = fetch_bytes(url, cache_rel=f"first1k/{xml_name}", timeout=30.0)
        except Exception:
            # Try discovering actual filename in directory
            try:
                dir_items = fetch_json(
                    f"https://api.github.com/repos/OpenGreekAndLatin/First1KGreek/contents/data/{tlg}/{sub}",
                    cache_rel=f"first1k/{tlg}_{sub}_dir.json",
                )
                grc_xml = next((x["name"] for x in dir_items if "grc" in x["name"] and x["name"].endswith(".xml")), None)
                if not grc_xml:
                    return []
                data = fetch_bytes(f"{f1k_base}/{tlg}/{sub}/{grc_xml}", cache_rel=f"first1k/{grc_xml}", timeout=30.0)
            except Exception:
                return []
        return parse_tei_greek_passages(data, grc_lem, grc_surf, title, ref_p, dmin, dmax, cap)

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        for ps in ex.map(fetch_f1k, f1k_works):
            passages.extend(ps)

    write_pack(
        stem="anc-apostolic-patristic-grc",
        file_name="anc-apostolic-patristic-grc.spack",
        epoch="Post-Biblical",
        manifest={
            "id": "anc-apostolic-patristic-grc",
            "code": "PATRISTIC-GRC",
            "title": "Apostolic Fathers & Early Patristics (Didache, Clement, Ignatius, Hermas, Justin)",
            "kind": "AncientCorpus",
            "language": "grc",
            "is_rtl": False,
            "has_morphology": True,
            "license": "CC BY-SA 4.0",
            "attribution": "Open Greek and Latin (First1KGreek) & GLAUx Corpus (Clement of Alexandria)",
            "source_url": "https://github.com/OpenGreekAndLatin/First1KGreek",
        },
        passages=passages,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Pack 5: Classical Syriac (ETCBC/syrnt + ETCBC/peshitta + Digital Syriac Corpus)
# ─────────────────────────────────────────────────────────────────────────────

def build_syriac(nt_vk_str: dict[str, str], ot_vk_str: dict[str, str]) -> None:
    syrnt_book_map = {
        "Mt": ("Matt", 40), "Mk": ("Mark", 41), "Lk": ("Luke", 42), "Jn": ("John", 43),
        "Ac": ("Acts", 44), "Rm": ("Rom", 45), "1Co": ("1Cor", 46), "2Co": ("2Cor", 47),
        "Ga": ("Gal", 48), "Ep": ("Eph", 49), "Php": ("Phil", 50), "Col": ("Col", 51),
        "1Th": ("1Thess", 52), "2Th": ("2Thess", 53), "1Tm": ("1Tim", 54), "2Tm": ("2Tim", 55),
        "Tt": ("Titus", 56), "Phm": ("Phlm", 57), "Heb": ("Heb", 58), "Jas": ("Jas", 59),
        "1Pe": ("1Pet", 60), "2Pe": ("2Pet", 61), "1Jn": ("1John", 62), "2Jn": ("2John", 63),
        "3Jn": ("3John", 64), "Jude": ("Jude", 65), "Re": ("Rev", 66),
    }

    base = "https://raw.githubusercontent.com/ETCBC/syrnt/master/tf/0.1"
    feats = ["otype.tf", "oslots.tf", "book.tf", "chapter.tf", "verse.tf", "word.tf", "lexeme.tf", "sp.tf"]
    fmap: dict[str, str] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {n: ex.submit(fetch_text, f"{base}/{n}", f"syrnt/{n}", 40.0) for n in feats}
        for n, fut in futs.items():
            fmap[n] = fut.result()

    otypes = parse_otype_ranges(fmap["otype.tf"])
    oslots = parse_tf_oslots(fmap["oslots.tf"])
    book_f = parse_tf_feature(fmap["book.tf"])
    ch_f = parse_tf_feature(fmap["chapter.tf"])
    vs_f = parse_tf_feature(fmap["verse.tf"])
    word_f = parse_tf_feature(fmap["word.tf"])
    lex_f = parse_tf_feature(fmap["lexeme.tf"])
    sp_f = parse_tf_feature(fmap["sp.tf"])

    slot_book: dict[int, str] = {}
    b_lo, b_hi = otypes["book"]
    for bid in range(b_lo, b_hi + 1):
        bn = book_f.get(bid, "SyrNT")
        for s in oslots.get(bid, []):
            slot_book[s] = bn

    slot_ch: dict[int, str] = {}
    c_lo, c_hi = otypes["chapter"]
    for cid in range(c_lo, c_hi + 1):
        cn = ch_f.get(cid, "1")
        for s in oslots.get(cid, []):
            slot_ch[s] = cn

    passages: list[dict[str, Any]] = []
    v_lo, v_hi = otypes.get("verse") or otypes["v"]
    for vid in range(v_lo, v_hi + 1):
        slots = oslots.get(vid, [])
        if not slots:
            continue
        bk = slot_book.get(slots[0], "Syr")
        ch = slot_ch.get(slots[0], "1")
        vs = vs_f.get(vid, "1")
        short_bk, bnum = syrnt_book_map.get(bk, (bk, 0))
        vk = f"{bnum}:{ch}:{vs}" if bnum else ""
        aligned_gl = nt_vk_str.get(vk, "")
        toks = []
        for idx, wid in enumerate(slots):
            surf = (word_f.get(wid) or "").strip()
            lem = (lex_f.get(wid) or surf).strip()
            if not surf:
                continue
            # Attach aligned English keywords on the first token so cross-lingual ITF matches passage topics
            gl = aligned_gl if (idx == 0 and aligned_gl) else ""
            toks.append([surf, lem, gl, sp_f.get(wid, ""), 0, ""])
        if toks:
            passages.append({
                "ref": f"Peshitta {short_bk} {ch}:{vs}",
                "work": f"Syriac NT ({short_bk})",
                "stratum": "Syriac NT (Peshitta)",
                "stratum_order": 10,
                "date_min": 150,
                "date_max": 420,
                "genre": "Syriac Translation",
                "tokens": toks,
            })

    # Also pull Genesis & Isaiah from ETCBC/peshitta
    p_base = "https://raw.githubusercontent.com/ETCBC/peshitta/master/tf/0.2"
    p_feats = ["otype.tf", "oslots.tf", "book.tf", "chapter.tf", "verse.tf", "word.tf"]
    pmap: dict[str, str] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {n: ex.submit(fetch_text, f"{p_base}/{n}", f"peshitta/{n}", 40.0) for n in p_feats}
        for n, fut in futs.items():
            pmap[n] = fut.result()

    potypes = parse_otype_ranges(pmap["otype.tf"])
    poslots = parse_tf_oslots(pmap["oslots.tf"])
    pbook_f = parse_tf_feature(pmap["book.tf"])
    pch_f = parse_tf_feature(pmap["chapter.tf"])
    pvs_f = parse_tf_feature(pmap["verse.tf"])
    pword_f = parse_tf_feature(pmap["word.tf"])

    pslot_b: dict[int, str] = {}
    for bid in range(potypes["book"][0], potypes["book"][1] + 1):
        bn = pbook_f.get(bid, "")
        for s in poslots.get(bid, []):
            pslot_b[s] = bn
    pslot_c: dict[int, str] = {}
    for cid in range(potypes["chapter"][0], potypes["chapter"][1] + 1):
        cn = pch_f.get(cid, "1")
        for s in poslots.get(cid, []):
            pslot_c[s] = cn

    pesh_ot_map = {"Genesis": 1, "Psalms": 19, "Isaiah": 23}
    ot_toks = 0
    pv_lo, pv_hi = potypes.get("verse") or potypes["v"]
    for vid in range(pv_lo, pv_hi + 1):
        if ot_toks >= 50_000:
            break
        slots = poslots.get(vid, [])
        if not slots:
            continue
        bn = pslot_b.get(slots[0], "")
        if bn not in pesh_ot_map:
            continue
        ch = pslot_c.get(slots[0], "1")
        vs = pvs_f.get(vid, "1")
        aligned_gl = ot_vk_str.get(f"{pesh_ot_map[bn]}:{ch}:{vs}", "")
        toks = []
        for idx, wid in enumerate(slots):
            surf = (pword_f.get(wid) or "").strip()
            if not surf:
                continue
            gl = aligned_gl if (idx == 0 and aligned_gl) else ""
            toks.append([surf, surf, gl, "", 0, ""])
        if toks:
            passages.append({
                "ref": f"Peshitta {bn[:3]} {ch}:{vs}",
                "work": f"Syriac OT ({bn})",
                "stratum": "Syriac OT (Peshitta)",
                "stratum_order": 10,
                "date_min": 150,
                "date_max": 350,
                "genre": "Syriac Translation",
                "tokens": toks,
            })
            ot_toks += len(toks)

    write_pack(
        stem="anc-syriac",
        file_name="anc-syriac.spack",
        epoch="Post-Biblical",
        manifest={
            "id": "anc-syriac",
            "code": "SYRIAC",
            "title": "Classical Syriac Peshitta NT & OT (ETCBC / SEDRA)",
            "kind": "AncientCorpus",
            "language": "syr",
            "is_rtl": True,
            "has_morphology": True,
            "license": "MIT / CC BY-NC",
            "attribution": "ETCBC Syriac NT (George A. Kiraz / SEDRA / Dirk Roorda) & ETCBC Peshitta OT",
            "source_url": "https://github.com/ETCBC/syrnt",
        },
        passages=passages,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Pack 6: Coptic Scriptorium (AP, Acts of Pilate, Besa, Sahidic corpora)
# ─────────────────────────────────────────────────────────────────────────────

def build_coptic() -> None:
    dirs = [
        ("AP/apophthegmata.patrum_CONLLU", "Apophthegmata Patrum", 300, 450, "Monastic Sayings", 65_000),
        ("acts-pilate/acts.pilate_CONLLU", "Acts of Pilate (Coptic)", 350, 500, "Apocryphal Acts", 35_000),
        ("besa-letters/besa.letters_CONLLU", "Besa: Monastic Letters", 430, 475, "Monastic Letters", 25_000),
    ]

    def fetch_conllu_dir(spec: tuple[str, str, int, int, str, int]) -> list[dict[str, Any]]:
        sub, work_title, dmin, dmax, genre, cap = spec
        try:
            items = fetch_json(
                f"https://api.github.com/repos/CopticScriptorium/corpora/contents/{sub}",
                cache_rel=f"coptic/{sub.replace('/', '_')}_dir.json",
            )
        except Exception:
            return []
        files = [x["name"] for x in items if x["name"].endswith(".conllu")][:55]
        base = f"https://raw.githubusercontent.com/CopticScriptorium/corpora/master/{sub}"

        def one_file(fname: str) -> str:
            return fetch_text(f"{base}/{urllib.parse.quote(fname)}", cache_rel=f"coptic/{fname}", timeout=30.0)

        out: list[dict[str, Any]] = []
        tot = 0
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
            for fname, txt in zip(files, ex.map(one_file, files)):
                if tot >= cap:
                    break
                cur_en = ""
                cur_id = ""
                raw_rows: list[tuple[int, str, str, str, int, str]] = []

                def flush_sent() -> None:
                    nonlocal tot
                    if len(raw_rows) < 3 or tot >= cap:
                        return
                    tid_to_idx = {r[0]: i for i, r in enumerate(raw_rows)}
                    toks = []
                    for i, (tid, surf, lem, upos, head_id, deprel) in enumerate(raw_rows):
                        hd = (tid_to_idx[head_id] - i) if (head_id in tid_to_idx and head_id != 0) else 0
                        gl = cur_en if (i == 0 and cur_en) else ""
                        toks.append([surf, lem, gl, upos, hd, deprel])
                    ref_short = fname.replace(".conllu", "")
                    if cur_id:
                        ref_short = f"{ref_short} #{cur_id.split('_')[-1]}"
                    out.append({
                        "ref": ref_short,
                        "work": work_title,
                        "stratum": "Coptic Scriptorium (Sahidic)",
                        "stratum_order": 10,
                        "date_min": dmin,
                        "date_max": dmax,
                        "genre": genre,
                        "tokens": toks,
                    })
                    tot += len(toks)

                for line in txt.splitlines():
                    if line.startswith("# sent_id"):
                        cur_id = line.split("=", 1)[-1].strip()
                    elif line.startswith("# text_en"):
                        cur_en = line.split("=", 1)[-1].strip()
                    elif not line.strip():
                        flush_sent()
                        raw_rows = []
                        cur_en = ""
                        cur_id = ""
                    elif not line.startswith("#"):
                        cols = line.split("\t")
                        if len(cols) >= 8 and cols[0].isdigit():
                            tid = int(cols[0])
                            surf = cols[1].strip()
                            lem = cols[2].strip() if cols[2] != "_" else surf
                            upos = cols[3].strip()
                            if upos == "PUNCT":
                                continue
                            head_id = int(cols[6]) if cols[6].isdigit() else 0
                            deprel = cols[7].strip() if cols[7] != "_" else ""
                            raw_rows.append((tid, surf, lem, upos, head_id, deprel))
                flush_sent()
        return out

    passages: list[dict[str, Any]] = []
    for spec in dirs:
        passages.extend(fetch_conllu_dir(spec))

    write_pack(
        stem="anc-coptic",
        file_name="anc-coptic.spack",
        epoch="Post-Biblical",
        manifest={
            "id": "anc-coptic",
            "code": "COPTIC",
            "title": "Coptic Scriptorium (Apophthegmata, Acts of Pilate, Besa)",
            "kind": "AncientCorpus",
            "language": "cop",
            "is_rtl": False,
            "has_morphology": True,
            "license": "CC BY 4.0",
            "attribution": "Coptic Scriptorium (Caroline T. Schroeder, Amir Zeldes et al.)",
            "source_url": "https://github.com/CopticScriptorium/corpora",
        },
        passages=passages,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Pack 7: Rabbinic Hebrew & Aramaic (Sefaria API — Mishnah & Targum Onkelos)
# ─────────────────────────────────────────────────────────────────────────────

def strip_html(s: str) -> str:
    return re.sub(r"<[^>]+>", " ", s)


def build_rabbinic(
    heb_lem: dict[str, tuple[str, str]],
    heb_surf: dict[str, tuple[str, str]],
) -> None:
    # Public Domain / CC0 / CC BY-NC tracts from Sefaria API
    refs = [
        ("Pirkei_Avot", "Mishnah Avot", "Mishnah", 50, 220, "Rabbinic Ethics", 1, 6),
        ("Mishnah_Berakhot", "Mishnah Berakhot", "Mishnah", 50, 220, "Halakhah / Prayer", 1, 9),
        ("Mishnah_Sanhedrin", "Mishnah Sanhedrin", "Mishnah", 50, 220, "Halakhah / Courts", 1, 11),
        ("Mishnah_Shabbat", "Mishnah Shabbat", "Mishnah", 50, 220, "Halakhah", 1, 12),
        ("Onkelos_Genesis", "Targum Onkelos (Genesis)", "Targum Onkelos", 100, 350, "Aramaic Targum", 1, 20),
        ("Onkelos_Exodus", "Targum Onkelos (Exodus)", "Targum Onkelos", 100, 350, "Aramaic Targum", 1, 20),
        ("Onkelos_Deuteronomy", "Targum Onkelos (Deuteronomy)", "Targum Onkelos", 100, 350, "Aramaic Targum", 1, 20),
    ]

    passages: list[dict[str, Any]] = []
    tot_tok = 0
    max_tok = 140_000

    def fetch_chapter(args: tuple[str, int]) -> tuple[str, int, Any]:
        slug, ch = args
        url = f"https://www.sefaria.org/api/v3/texts/{slug}.{ch}?version=hebrew"
        try:
            data = fetch_json(url, cache_rel=f"sefaria/{slug}_{ch}.json", timeout=25.0)
            return slug, ch, data
        except Exception:
            return slug, ch, None

    jobs: list[tuple[str, int]] = []
    meta_by_slug: dict[str, tuple[str, str, int, int, str]] = {}
    for slug, work, stratum, dmin, dmax, genre, c_start, c_end in refs:
        meta_by_slug[slug] = (work, stratum, dmin, dmax, genre)
        for ch in range(c_start, c_end + 1):
            jobs.append((slug, ch))

    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        for slug, ch, data in ex.map(fetch_chapter, jobs):
            if tot_tok >= max_tok or not data:
                continue
            versions = data.get("versions") or []
            if not versions:
                continue
            # Respect license: prefer Public Domain / CC0 / CC-BY / CC-BY-SA / CC-BY-NC
            chosen = None
            for v in versions:
                lic = (v.get("license") or "").upper()
                if any(k in lic for k in ("PUBLIC DOMAIN", "CC0", "CC-BY", "CC BY")):
                    chosen = v
                    break
            if not chosen:
                chosen = versions[0]
            text_list = chosen.get("text") or []
            if isinstance(text_list, str):
                text_list = [text_list]

            work, stratum, dmin, dmax, genre = meta_by_slug[slug]
            for v_idx, raw_line in enumerate(text_list, start=1):
                if tot_tok >= max_tok or not isinstance(raw_line, str):
                    break
                clean = strip_html(raw_line)
                words = re.findall(r"[\u0590-\u05ff]+", clean)
                if len(words) < 3:
                    continue
                toks = []
                for w in words[:150]:
                    nw = norm_heb(w)
                    if not nw:
                        continue
                    if nw in heb_surf:
                        lem, gl = heb_surf[nw]
                    elif nw in heb_lem:
                        lem, gl = heb_lem[nw]
                    else:
                        lem, gl = nw, ""
                    toks.append([w, lem, gl, "", 0, ""])
                if toks:
                    short_work = work.replace("Mishnah ", "m.").replace("Targum Onkelos (", "Tg. Onq. ").rstrip(")")
                    passages.append({
                        "ref": f"{short_work} {ch}:{v_idx}",
                        "work": work,
                        "stratum": stratum,
                        "stratum_order": 10,
                        "date_min": dmin,
                        "date_max": dmax,
                        "genre": genre,
                        "tokens": toks,
                    })
                    tot_tok += len(toks)

    write_pack(
        stem="anc-rabbinic-heb",
        file_name="anc-rabbinic-heb.spack",
        epoch="Post-Biblical",
        manifest={
            "id": "anc-rabbinic-heb",
            "code": "RABBINIC",
            "title": "Rabbinic Mishnah & Targum Onkelos (Sefaria Open Texts)",
            "kind": "AncientCorpus",
            "language": "heb",
            "is_rtl": True,
            "has_morphology": True,
            "license": "Public Domain / CC0 / CC BY-NC",
            "attribution": "Sefaria Open Text Library (Mishnah & Targum Onkelos)",
            "source_url": "https://github.com/Sefaria/Sefaria-Export",
        },
        passages=passages,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Pack 8: Archaic & Classical Greek (GLAUx Remote XMLs)
# ─────────────────────────────────────────────────────────────────────────────

def build_classical_grc(grc_lem: dict[str, tuple[str, str]]) -> None:
    works = [
        ("0012-001", "Homer: Iliad", "Hom. Il.", -800, -700, "Epic Poetry", 45_000),
        ("0020-001", "Hesiod: Theogony", "Hes. Th.", -750, -650, "Theogonic Epic", 12_000),
        ("0020-002", "Hesiod: Works and Days", "Hes. Op.", -750, -650, "Didactic Epic", 12_000),
        ("0011-002", "Sophocles: Antigone", "Soph. Ant.", -445, -440, "Tragedy", 14_000),
        ("0011-004", "Sophocles: Oedipus Tyrannus", "Soph. OT", -435, -425, "Tragedy", 15_000),
        ("0059-002", "Plato: Apology", "Plat. Apol.", -400, -385, "Dialogue", 16_000),
        ("0059-006", "Plato: Phaedo", "Plat. Phaed.", -390, -370, "Dialogue", 30_000),
        ("0059-030", "Plato: Republic (Sel.)", "Plat. Resp.", -385, -365, "Philosophy", 45_000),
        ("0059-031", "Plato: Timaeus", "Plat. Tim.", -365, -350, "Cosmology", 35_000),
        ("0086-010", "Aristotle: Nicomachean Ethics", "Arist. EN", -350, -322, "Ethics", 40_000),
    ]
    base = "https://raw.githubusercontent.com/alekkeersmaekers/glaux/main/xml"

    def fetch_one(item: tuple[str, str, str, int, int, str, int]) -> list[dict[str, Any]]:
        tlg, title, ref_p, dmin, dmax, genre, cap = item
        try:
            data = fetch_bytes(f"{base}/{tlg}.xml", cache_rel=f"glaux_remote/{tlg}.xml", timeout=45.0)
            return parse_treebank_xml(
                data, grc_lem, title, ref_p, "Archaic & Classical Greek", 1, dmin, dmax, genre, cap
            )
        except Exception as exc:
            print(f"[warn] glaux classical {tlg}: {exc}")
            return []

    passages: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
        for ps in ex.map(fetch_one, works):
            passages.extend(ps)

    write_pack(
        stem="anc-classical-grc",
        file_name="anc-classical-grc.spack",
        epoch="Pre-Biblical",
        manifest={
            "id": "anc-classical-grc",
            "code": "CLASSICAL-GRC",
            "title": "Archaic & Classical Greek (Homer, Hesiod, Sophocles, Plato, Aristotle)",
            "kind": "AncientCorpus",
            "language": "grc",
            "is_rtl": False,
            "has_morphology": True,
            "license": "CC BY-SA 4.0",
            "attribution": "GLAUx Corpus & Perseus / Pedalion Dependency Treebanks",
            "source_url": "https://github.com/alekkeersmaekers/glaux",
        },
        passages=passages,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Pack 9: Pre-Biblical ANE (Ugaritic CUC + Old Babylonian + ORAEC Egyptian)
# ─────────────────────────────────────────────────────────────────────────────

def ugaritic_to_heb(ug: str) -> str:
    # Map Ugaritic consonantal transliteration to Northwest Semitic Hebrew consonants for cognate glossing
    tbl = {
        "ʾ": "א", "ả": "א", "ỉ": "א", "ủ": "א", "'": "א",
        "b": "ב", "g": "ג", "d": "ד", "ḏ": "ז", "h": "ה", "w": "ו", "z": "ז",
        "ḥ": "ח", "ḫ": "ח", "ṭ": "ט", "y": "י", "k": "כ", "l": "ל", "m": "מ",
        "n": "נ", "s": "ס", "ś": "ש", "ʿ": "ע", "ġ": "ע", "p": "פ", "ṣ": "צ",
        "ẓ": "צ", "q": "ק", "r": "ר", "š": "ש", "ṯ": "ש", "t": "ת",
    }
    out = "".join(tbl.get(c, "") for c in ug.lower())
    return out


def build_ane_semitic(
    heb_lem: dict[str, tuple[str, str]],
    heb_surf: dict[str, tuple[str, str]],
) -> None:
    passages: list[dict[str, Any]] = []

    # 1. Ugaritic Corpus (DT-UCPH/cuc)
    cuc_base = "https://raw.githubusercontent.com/DT-UCPH/cuc/main/tf/0.4.0"
    cuc_names = ["otype.tf", "oslots.tf", "ktu.tf", "line.tf", "g_cons.tf", "tablet_info.tf"]
    cmap: dict[str, str] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {n: ex.submit(fetch_text, f"{cuc_base}/{n}", f"cuc/{n}", 40.0) for n in cuc_names}
        for n, fut in futs.items():
            cmap[n] = fut.result()

    c_otypes = parse_otype_ranges(cmap["otype.tf"])
    c_oslots = parse_tf_oslots(cmap["oslots.tf"])
    c_ktu = parse_tf_feature(cmap["ktu.tf"])
    c_line = parse_tf_feature(cmap["line.tf"])
    c_gcons = parse_tf_feature(cmap["g_cons.tf"])
    c_tinfo = parse_tf_feature(cmap["tablet_info.tf"])

    slot_to_word: dict[int, int] = {}
    for wid in range(c_otypes["word"][0], c_otypes["word"][1] + 1):
        for s in c_oslots.get(wid, []):
            slot_to_word[s] = wid

    slot_to_ktu: dict[int, tuple[str, str]] = {}
    for tid in range(c_otypes["tablet"][0], c_otypes["tablet"][1] + 1):
        ktu = c_ktu.get(tid, f"KTU-{tid}")
        tinfo = c_tinfo.get(tid, "Ugaritic Tablet")
        for s in c_oslots.get(tid, []):
            slot_to_ktu[s] = (ktu, tinfo)

    ug_tok = 0
    ug_group: list[int] = []
    ug_cur_ktu = ""
    ug_cur_info = ""

    def flush_ug(lids: list[int], ktu: str, tinfo: str) -> None:
        nonlocal ug_tok
        if not lids or ug_tok >= 45_000:
            return
        seen_w: set[int] = set()
        toks = []
        ln1 = c_line.get(lids[0], "")
        ln2 = c_line.get(lids[-1], "")
        for lid in lids:
            for s in c_oslots.get(lid, []):
                wid = slot_to_word.get(s)
                if not wid or wid in seen_w:
                    continue
                seen_w.add(wid)
                surf = (c_gcons.get(wid) or "").strip()
                if not surf or surf in ("x", "X", "---"):
                    continue
                hcog = ugaritic_to_heb(surf)
                gl = ""
                if hcog:
                    gl = heb_lem.get(hcog, ("", ""))[1] or heb_surf.get(hcog, ("", ""))[1]
                toks.append([surf, surf.lower(), gl, "ug", 0, ""])
        if len(toks) < 3:
            return
        span_ln = f"{ln1}–{ln2}" if ln2 and ln2 != ln1 else ln1
        passages.append({
            "ref": f"{ktu} {span_ln}".strip(),
            "work": f"Ugaritic ({tinfo[:36]})",
            "stratum": "Ugaritic (KTU)",
            "stratum_order": 0,
            "date_min": -1400,
            "date_max": -1185,
            "genre": "Canaanite Myth / Ritual",
            "tokens": toks,
        })
        ug_tok += len(toks)

    for lid in range(c_otypes["line"][0], c_otypes["line"][1] + 1):
        if ug_tok >= 45_000:
            break
        slots = c_oslots.get(lid, [])
        if not slots:
            continue
        ktu, tinfo = slot_to_ktu.get(slots[0], ("KTU", "Ugarit"))
        if ktu != ug_cur_ktu or len(ug_group) >= 3:
            flush_ug(ug_group, ug_cur_ktu, ug_cur_info)
            ug_group = [lid]
            ug_cur_ktu = ktu
            ug_cur_info = tinfo
        else:
            ug_group.append(lid)
    flush_ug(ug_group, ug_cur_ktu, ug_cur_info)

    # 2. Old Babylonian Akkadian (Nino-cunei/oldbabylonian)
    ob_base = "https://raw.githubusercontent.com/Nino-cunei/oldbabylonian/master/tf/1.0.6"
    ob_names = ["otype.tf", "oslots.tf", "pnumber.tf", "lnno.tf", "reading.tf", "translation@en.tf", "genre.tf"]
    obmap: dict[str, str] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        futs = {n: ex.submit(fetch_text, f"{ob_base}/{n}", f"oldbab/{n}", 40.0) for n in ob_names}
        for n, fut in futs.items():
            obmap[n] = fut.result()

    ob_otypes = parse_otype_ranges(obmap["otype.tf"])
    ob_oslots = parse_tf_oslots(obmap["oslots.tf"])
    ob_pnum = parse_tf_feature(obmap["pnumber.tf"])
    ob_lnno = parse_tf_feature(obmap["lnno.tf"])
    ob_read = parse_tf_feature(obmap["reading.tf"])
    ob_trans = parse_tf_feature(obmap["translation@en.tf"])
    ob_genre = parse_tf_feature(obmap["genre.tf"])

    ob_slot_word: dict[int, int] = {}
    for wid in range(ob_otypes["word"][0], ob_otypes["word"][1] + 1):
        for s in ob_oslots.get(wid, []):
            ob_slot_word[s] = wid
    ob_slot_doc: dict[int, tuple[str, str]] = {}
    for did in range(ob_otypes["document"][0], ob_otypes["document"][1] + 1):
        pn = ob_pnum.get(did, f"AbB-{did}")
        gn = ob_genre.get(did, "Letter")
        for s in ob_oslots.get(did, []):
            ob_slot_doc[s] = (pn, gn)

    ob_tok = 0
    for lid in range(ob_otypes["line"][0], ob_otypes["line"][1] + 1):
        if ob_tok >= 55_000:
            break
        slots = ob_oslots.get(lid, [])
        if not slots:
            continue
        pn, gn = ob_slot_doc.get(slots[0], ("AbB", "Letter"))
        ln = ob_lnno.get(lid, str(lid))
        en = (ob_trans.get(lid) or "").strip()
        seen_w: set[int] = set()
        toks = []
        for s in slots:
            wid = ob_slot_word.get(s)
            if not wid or wid in seen_w:
                continue
            seen_w.add(wid)
            w_signs = [ob_read.get(ws, "").strip() for ws in ob_oslots.get(wid, [])]
            surf = "-".join(x for x in w_signs if x)
            if not surf:
                continue
            gl = en if (not toks and en) else ""
            toks.append([surf, surf.lower(), gl, "akk", 0, ""])
        if len(toks) >= 2:
            passages.append({
                "ref": f"{pn} {ln}".strip(),
                "work": f"Old Babylonian ({pn})",
                "stratum": "Akkadian (Old Babylonian)",
                "stratum_order": 0,
                "date_min": -1900,
                "date_max": -1600,
                "genre": gn or "Letter",
                "tokens": toks,
            })
            ob_tok += len(toks)

    # 3. Ancient Egyptian (ORAEC)
    oraec_files = [f"oraec{i}.json" for i in range(1, 75)]
    oraec_base = "https://raw.githubusercontent.com/oraec/corpus_raw_data/main"
    de_to_en_ane = {
        "gott": "god", "könig": "king", "herr": "lord", "sohn": "son", "tochter": "daughter",
        "vater": "father", "mutter": "mother", "bruder": "brother", "haus": "house", "tempel": "temple",
        "name": "name", "herz": "heart", "auge": "eye", "hand": "hand", "wort": "word",
        "himmel": "heaven", "erde": "earth", "licht": "light", "leben": "life", "tod": "death",
        "wasser": "water", "brot": "bread", "geben": "give", "machen": "make", "sehen": "see",
        "hören": "hear", "sagen": "say", "sprechen": "speak", "gehen": "go", "kommen": "come",
        "lieben": "love", "groß": "great", "gut": "good", "ewig": "eternal", "ewigkeit": "eternity",
        "wahrheit": "truth", "gerechtigkeit": "righteousness", "friede": "peace", "volk": "people",
        "mensch": "human", "tag": "day", "jahr": "year", "weg": "way",
    }

    def fetch_oraec(fname: str) -> list[dict[str, Any]]:
        try:
            doc_map = fetch_json(f"{oraec_base}/{fname}", cache_rel=f"oraec/{fname}", timeout=25.0)
        except Exception:
            return []
        out: list[dict[str, Any]] = []
        for doc_id, doc in doc_map.items():
            title = (doc.get("title") or doc_id).strip()[:52]
            sents = doc.get("sentences") or []
            for s_idx, sent in enumerate(sents[:25], start=1):
                tok_list = sent.get("token") or []
                if len(tok_list) < 3:
                    continue
                toks = []
                for t in tok_list:
                    surf = (t.get("written_form") or t.get("lemma_form") or "").strip()
                    lem = (t.get("lemma_form") or surf).strip()
                    pos = (t.get("pos") or "").strip()
                    cotext = (t.get("cotext_translation") or "").strip().lower()
                    en_gl = ""
                    for de_w, en_w in de_to_en_ane.items():
                        if de_w in cotext:
                            en_gl = en_w
                            break
                    if surf:
                        toks.append([surf, lem, en_gl or cotext[:24], pos, 0, ""])
                if len(toks) >= 3:
                    out.append({
                        "ref": f"{doc_id} #{s_idx}",
                        "work": f"Egyptian ({title})",
                        "stratum": "Ancient Egyptian (ORAEC)",
                        "stratum_order": 0,
                        "date_min": -2400,
                        "date_max": -400,
                        "genre": "Egyptian Text",
                        "tokens": toks,
                    })
        return out

    eg_tok = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
        for ps in ex.map(fetch_oraec, oraec_files):
            for p in ps:
                if eg_tok >= 45_000:
                    break
                passages.append(p)
                eg_tok += len(p["tokens"])

    write_pack(
        stem="anc-ane-semitic",
        file_name="anc-ane-semitic.spack",
        epoch="Pre-Biblical",
        manifest={
            "id": "anc-ane-semitic",
            "code": "ANE-SEMITIC",
            "title": "Pre-Biblical ANE (Ugaritic KTU, Old Babylonian Akkadian, Egyptian ORAEC)",
            "kind": "AncientCorpus",
            "language": "ane",
            "is_rtl": False,
            "has_morphology": True,
            "license": "CC BY-NC 4.0 / CC BY-SA 4.0",
            "attribution": "Copenhagen Ugarit Corpus (DT-UCPH/cuc), AbB Old Babylonian (Nino-cunei), ORAEC Egyptian",
            "source_url": "https://github.com/DT-UCPH/cuc",
        },
        passages=passages,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Pack 10: Levantine Epigraphy (Brown University IIP EpiDoc XML)
# ─────────────────────────────────────────────────────────────────────────────

def build_epigraphy_iip(
    grc_lem: dict[str, tuple[str, str]],
    grc_surf: dict[str, tuple[str, str]],
    heb_lem: dict[str, tuple[str, str]],
    heb_surf: dict[str, tuple[str, str]],
) -> None:
    dir_items = fetch_json(
        "https://api.github.com/repos/Brown-University-Library/iip-texts/contents/epidoc-files",
        cache_rel="iip/dir.json",
    )
    xml_names = [x["name"] for x in dir_items if x["name"].endswith(".xml") and x["name"] != "aaTestFile.xml"][:550]
    base = "https://raw.githubusercontent.com/Brown-University-Library/iip-texts/master/epidoc-files"

    def fetch_iip(fname: str) -> dict[str, Any] | None:
        try:
            data = fetch_bytes(f"{base}/{fname}", cache_rel=f"iip/{fname}", timeout=25.0)
            root = ET.fromstring(data)
        except Exception:
            return None

        ed_text = ""
        ed_lang = ""
        tr_text = ""
        for div in root.iter():
            tag = div.tag.split("}")[-1]
            if tag == "div":
                dt = div.attrib.get("type", "")
                if dt == "edition" and not ed_text:
                    ed_text = " ".join("".join(div.itertext()).split())
                    ed_lang = div.attrib.get("{http://www.w3.org/XML/1998/namespace}lang", "") or div.attrib.get("xml:lang", "")
                elif dt == "translation" and not tr_text:
                    tr_text = " ".join("".join(div.itertext()).split())

        if not ed_text:
            return None

        grc_words = re.findall(r"[\u0370-\u03ff\u1f00-\u1fff]+", ed_text)
        heb_words = re.findall(r"[\u0590-\u05ff]+", ed_text)

        toks = []
        if len(grc_words) >= len(heb_words) and len(grc_words) >= 2:
            for idx, w in enumerate(grc_words[:120]):
                ns = norm_grc(w)
                lem, gl = grc_surf.get(ns) or grc_lem.get(ns) or (w.lower(), "")
                if idx == 0 and tr_text and not gl:
                    gl = tr_text[:48]
                elif idx == 0 and tr_text:
                    gl = f"{gl}; {tr_text[:40]}"
                toks.append([w, lem, gl, "grc", 0, ""])
        elif len(heb_words) >= 2:
            for idx, w in enumerate(heb_words[:120]):
                nw = norm_heb(w)
                lem, gl = heb_surf.get(nw) or heb_lem.get(nw) or (nw, "")
                if idx == 0 and tr_text:
                    gl = f"{gl}; {tr_text[:40]}" if gl else tr_text[:48]
                toks.append([w, lem, gl, "heb", 0, ""])
        else:
            return None

        dmin, dmax = -200, 400
        for el in root.iter():
            if el.tag.split("}")[-1] == "origDate":
                nb = el.attrib.get("notBefore", "")
                na = el.attrib.get("notAfter", "")
                try:
                    if nb.lstrip("-").isdigit():
                        dmin = int(nb)
                    if na.lstrip("-").isdigit():
                        dmax = int(na)
                except ValueError:
                    pass
                break

        place = ""
        for el in root.iter():
            if el.tag.split("}")[-1] == "origPlace":
                place = " ".join("".join(el.itertext()).split())[:36]
                break

        idno = fname.replace(".xml", "").upper()
        return {
            "ref": f"IIP {idno}",
            "work": f"Inscriptions of Israel/Palestine ({place or idno})",
            "stratum": "Levantine Epigraphy (IIP)",
            "stratum_order": 5,
            "date_min": max(-1000, min(1500, dmin)),
            "date_max": max(-1000, min(1500, dmax)),
            "genre": f"Inscription ({ed_lang or 'Epigraphy'})",
            "tokens": toks,
        }

    passages: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for res in ex.map(fetch_iip, xml_names):
            if res:
                passages.append(res)

    write_pack(
        stem="anc-epigraphy-iip",
        file_name="anc-epigraphy-iip.spack",
        epoch="Second Temple & Papyri",
        manifest={
            "id": "anc-epigraphy-iip",
            "code": "EPIGRAPHY-IIP",
            "title": "Inscriptions of Israel/Palestine (Greek, Hebrew & Aramaic Epigraphy)",
            "kind": "AncientCorpus",
            "language": "grc",
            "is_rtl": False,
            "has_morphology": True,
            "license": "CC BY-NC 4.0",
            "attribution": "Inscriptions of Israel/Palestine (Michael Satlow / Brown University Library)",
            "source_url": "https://github.com/Brown-University-Library/iip-texts",
        },
        passages=passages,
    )


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    grc_lem, grc_surf, heb_lem, heb_surf, nt_vk_str, ot_vk_str = build_local_lex_dicts()

    # Phase 1
    build_second_temple_grc(grc_lem)
    build_papyri_grc(grc_lem)
    build_dss_heb(heb_lem, heb_surf)

    # Phase 2
    build_patristic_grc(grc_lem, grc_surf)
    build_syriac(nt_vk_str, ot_vk_str)
    build_coptic()
    build_rabbinic(heb_lem, heb_surf)

    # Phase 3
    build_classical_grc(grc_lem)
    build_ane_semitic(heb_lem, heb_surf)
    build_epigraphy_iip(grc_lem, grc_surf, heb_lem, heb_surf)

    print("Done harvesting all 10 ancient corpus packs.")


if __name__ == "__main__":
    main()
