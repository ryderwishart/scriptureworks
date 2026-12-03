use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::time::Instant;

use scriptureworks_core::canon::VerseId;
use scriptureworks_core::tools::WordListFilter;
use scriptureworks_core::{DisplayOptions, Engine};

struct BenchSpec<'a> {
    name: &'a str,
    budget_ms: f64,
    iters: usize,
    run: Box<dyn Fn() + 'a>,
}

fn load_all_packs() -> Option<(Engine, f64, usize)> {
    let packs_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../apps/web/public/packs");
    if !packs_dir.join("n1904.spack").exists() {
        return None;
    }

    let t0 = Instant::now();
    let mut engine = Engine::new();
    let mut count = 0usize;

    let mut files: Vec<PathBuf> = fs::read_dir(&packs_dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("spack"))
        .collect();
    files.sort();

    for path in files {
        let compressed = fs::read(&path).expect("read .spack");
        let raw = if compressed.starts_with(b"SPK1") {
            compressed
        } else {
            zstd::decode_all(compressed.as_slice()).expect("decompress .spack")
        };
        engine.load_pack_bytes(&raw).expect("load pack into engine");
        count += 1;
    }

    Some((engine, t0.elapsed().as_secs_f64() * 1000.0, count))
}

fn measure_ms(iters: usize, f: &dyn Fn()) -> (f64, f64, f64) {
    // Warmup
    f();
    let mut samples = Vec::with_capacity(iters);
    for _ in 0..iters {
        let t0 = Instant::now();
        f();
        samples.push(t0.elapsed().as_secs_f64() * 1000.0);
    }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let p50 = samples[samples.len() / 2];
    let p95 = samples[((samples.len() as f64) * 0.95) as usize % samples.len()];
    let max = *samples.last().unwrap();
    (p50, p95, max)
}

#[test]
fn perf_budget_harness() {
    let Some((engine, load_ms, pack_count)) = load_all_packs() else {
        eprintln!("[perf_harness] Skipping: compiled .spack files not found in apps/web/public/packs/");
        return;
    };

    let jhn316 = VerseId::new(43, 3, 16);
    let gen11 = VerseId::new(1, 1, 1);
    let presets = Engine::gse_presets();
    let granville = presets.iter().find(|p| p.id == "granville-sharp").unwrap().query.clone();
    let heb_inf_abs = presets.iter().find(|p| p.id == "heb-inf-abs").unwrap().query.clone();

    let n1904_j316_tid = engine
        .get_verse("N1904", jhn316, &DisplayOptions::default())
        .unwrap()
        .tokens[2]
        .token_id;
    let wlc_g11_tid = engine
        .get_verse("WLC", gen11, &DisplayOptions::default())
        .unwrap()
        .tokens[2]
        .token_id;
    let lxx_g11_tid = engine
        .get_verse("LXX", gen11, &DisplayOptions::default())
        .map(|v| v.tokens[2].token_id);

    let parallel_codes: Vec<String> = vec!["N1904".into(), "SRGNT".into(), "BSB".into(), "WEB".into(), "KJV".into()];
    let diff_opts = DisplayOptions { diff_against_first: true, ..DisplayOptions::default() };

    let mut specs: Vec<BenchSpec<'_>> = vec![
        BenchSpec {
            name: "hover_inspect_greek",
            budget_ms: 0.60,
            iters: 40,
            run: Box::new(|| { let _ = engine.inspect("N1904", n1904_j316_tid, 60); }),
        },
        BenchSpec {
            name: "hover_inspect_hebrew",
            budget_ms: 1.00,
            iters: 40,
            run: Box::new(|| { let _ = engine.inspect("WLC", wlc_g11_tid, 60); }),
        },
        BenchSpec {
            name: "search_greek_and",
            budget_ms: 1.00,
            iters: 40,
            run: Box::new(|| { let _ = engine.search("N1904", ".agapaw kosmos", None, 200); }),
        },
        BenchSpec {
            name: "search_greek_morph_lemma",
            budget_ms: 1.00,
            iters: 40,
            run: Box::new(|| { let _ = engine.search("N1904", ".pisteuw@vpa*", None, 200); }),
        },
        BenchSpec {
            name: "search_greek_morph_fullscan",
            budget_ms: 2.50,
            iters: 25,
            run: Box::new(|| { let _ = engine.search("N1904", ".*@vpa*", None, 200); }),
        },
        BenchSpec {
            name: "search_hebrew_morph_fullscan",
            budget_ms: 4.50,
            iters: 20,
            run: Box::new(|| { let _ = engine.search("WLC", ".*@vqp3ms", None, 200); }),
        },
        BenchSpec {
            name: "search_english_proximity",
            budget_ms: 2.00,
            iters: 30,
            run: Box::new(|| { let _ = engine.search("BSB", ".faith works;4", None, 200); }),
        },
        BenchSpec {
            name: "search_english_phrase",
            budget_ms: 4.00,
            iters: 25,
            run: Box::new(|| { let _ = engine.search("BSB", "'son of man", None, 200); }),
        },
        BenchSpec {
            name: "search_english_wildcard",
            budget_ms: 5.00,
            iters: 20,
            run: Box::new(|| { let _ = engine.search("BSB", ".shepherd*", None, 200); }),
        },
        BenchSpec {
            name: "gse_granville_sharp",
            budget_ms: 6.00,
            iters: 15,
            run: Box::new(|| { let _ = engine.run_gse(&granville, 200); }),
        },
        BenchSpec {
            name: "gse_hebrew_inf_abs",
            budget_ms: 12.00,
            iters: 10,
            run: Box::new(|| { let _ = engine.run_gse(&heb_inf_abs, 200); }),
        },
        BenchSpec {
            name: "wlm_romans_extract",
            budget_ms: 3.00,
            iters: 25,
            run: Box::new(|| {
                let _ = engine.extract_word_list("N1904", &WordListFilter {
                    books: Some(vec![45]),
                    chapter: None,
                    verse_ids: None,
                    min_freq: None,
                    max_freq: None,
                    max_corpus_freq: None,
                    pos_code: None,
                    limit: 500,
                });
            }),
        },
        BenchSpec {
            name: "related_verses_tfidf",
            budget_ms: 3.00,
            iters: 25,
            run: Box::new(|| { let _ = engine.get_related_verses("N1904", jhn316, 20); }),
        },
        BenchSpec {
            name: "verse_hub_full_hydration",
            budget_ms: 1.50,
            iters: 40,
            run: Box::new(|| {
                let _ = engine.get_parallel_verse(&parallel_codes, jhn316, &diff_opts);
                let _ = engine.get_cross_refs(jhn316, "BSB", 20);
                let _ = engine.get_commentaries(jhn316, None);
                let _ = engine.get_entities_for_verse(jhn316);
                let _ = engine.get_variants(jhn316);
            }),
        },
    ];

    if let Some(tid) = lxx_g11_tid {
        let eng = &engine;
        specs.insert(2, BenchSpec {
            name: "hover_inspect_lxx",
            budget_ms: 1.20,
            iters: 30,
            run: Box::new(move || { let _ = eng.inspect("LXX", tid, 60); }),
        });
        specs.insert(6, BenchSpec {
            name: "search_lxx_morph_fullscan",
            budget_ms: 5.00,
            iters: 15,
            run: Box::new(move || { let _ = eng.search("LXX", ".*@viaa3s", None, 200); }),
        });
    }

    let baseline_path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../perf-baseline.json");
    let baseline: BTreeMap<String, f64> = fs::read_to_string(&baseline_path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();

    let mut current_results: BTreeMap<String, f64> = BTreeMap::new();
    let mut warnings: Vec<String> = Vec::new();

    println!("\n╔══════════════════════════════════════════════════════════════════════════════╗");
    println!("║ ScriptureWorks Performance Harness ({:2} packs loaded in {:6.1} ms)          ║", pack_count, load_ms);
    println!("╠══════════════════════════════╦════════╦════════╦════════╦════════╦══════════╣");
    println!("║ Workload                     ║  p50   ║  p95   ║  max   ║ Budget ║ Status   ║");
    println!("╠══════════════════════════════╬════════╬════════╬════════╬════════╬══════════╣");

    for spec in &specs {
        let (p50, p95, max) = measure_ms(spec.iters, spec.run.as_ref());
        current_results.insert(spec.name.to_string(), (p50 * 1000.0).round() / 1000.0);

        let over_budget = p50 > spec.budget_ms;
        let regressed = baseline
            .get(spec.name)
            .is_some_and(|&base| p50 > base * 1.35 && (p50 - base) > 0.25);

        let status = if over_budget {
            warnings.push(format!("{} p50 {:.2}ms exceeded budget {:.2}ms", spec.name, p50, spec.budget_ms));
            "WARN ⚠"
        } else if regressed {
            warnings.push(format!("{} p50 {:.2}ms regressed >35% vs baseline {:.2}ms", spec.name, p50, baseline[spec.name]));
            "REGR ⚠"
        } else {
            "PASS ✓"
        };

        println!(
            "║ {:28} ║ {:5.2}m ║ {:5.2}m ║ {:5.2}m ║ {:5.2}m ║ {:8} ║",
            spec.name, p50, p95, max, spec.budget_ms, status
        );
    }
    println!("╚══════════════════════════════╩════════╩════════╩════════╩════════╩══════════╝");

    if std::env::var("UPDATE_PERF_BASELINE").ok().as_deref() == Some("1") || !baseline_path.exists() {
        let _ = fs::write(&baseline_path, serde_json::to_string_pretty(&current_results).unwrap());
        println!("[perf_harness] Saved performance baseline to {}", baseline_path.display());
    }

    if !warnings.is_empty() {
        eprintln!("\n⚠ PERFORMANCE WARNINGS:");
        for w in &warnings {
            eprintln!("  - {w}");
        }
        if std::env::var("STRICT_PERF").ok().as_deref() == Some("1") {
            panic!("STRICT_PERF=1 enabled and {} performance warning(s) triggered", warnings.len());
        }
    }
}
