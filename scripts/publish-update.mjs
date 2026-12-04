#!/usr/bin/env node
/**
 * Package and sign ScriptureWorks Live Updates (OTA UI, OTA .spack packs, and/or Native Tauri bundle).
 *
 * Usage examples:
 *   # 1. Publish a fast Over-the-Air UI update (no macOS re-signing needed!):
 *   node scripts/publish-update.mjs --ui-version 0.1.1 --notes "Faster search highlights & UI polish"
 *
 *   # 2. Publish UI + specific changed .spack packs:
 *   node scripts/publish-update.mjs --ui-version 0.1.2 --packs n1904.spack,bsb.spack --notes "Updated N1904 & BSB glosses"
 *
 *   # 3. Publish ALL .spack packs + manuscript index (only changed files download on client via SHA-256 diff):
 *   node scripts/publish-update.mjs --ui-version 0.1.2 --packs all --include-iiif
 *
 *   # 4. Publish a Native signed macOS + Windows app update (after `tauri build` with TAURI_SIGNING_PRIVATE_KEY):
 *   node scripts/publish-update.mjs --native-version 0.2.0 \
 *     --native-platform darwin-aarch64=target/release/bundle/macos/ScriptureWorks.app.tar.gz \
 *     --native-platform windows-x86_64=target/release/bundle/nsis/ScriptureWorks_0.2.0_x64-setup.exe \
 *     --notes "Native Rust engine upgrade"
 *
 *   #    Or single platform shorthand:
 *   node scripts/publish-update.mjs --native-version 0.2.0 \
 *     --native-bundle target/release/bundle/macos/ScriptureWorks.app.tar.gz \
 *     --notes "Native Rust engine upgrade"
 *
 *   # 5. Test live locally (builds OTA bundle + starts local HTTP server on port 4177):
 *   node scripts/publish-update.mjs --ui-version 0.1.1 --base-url http://127.0.0.1:4177 --serve 4177
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const tauriConfPath = path.join(rootDir, 'apps/desktop/src-tauri/tauri.conf.json');
const webDir = path.join(rootDir, 'apps/web');
const packsDir = path.join(webDir, 'public/packs');
const defaultKeyPath = path.join(rootDir, '.keys/ota.key');

function parseArgs(argv) {
  const opts = {
    uiVersion: null,
    minNative: null,
    skipBuild: false,
    packs: null,
    includeIiif: false,
    nativeVersion: null,
    nativeBundle: null,
    nativeTarget: 'darwin-aarch64',
    nativePlatforms: [],
    baseUrl: 'https://scriptureworks.app/updates',
    outDir: path.join(rootDir, 'updates-dist'),
    notes: '',
    channel: 'stable',
    servePort: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--ui-version') opts.uiVersion = next();
    else if (a === '--min-native') opts.minNative = next();
    else if (a === '--skip-build') opts.skipBuild = true;
    else if (a === '--packs') opts.packs = next();
    else if (a === '--include-iiif') opts.includeIiif = true;
    else if (a === '--native-version') opts.nativeVersion = next();
    else if (a === '--native-bundle') opts.nativeBundle = next();
    else if (a === '--native-target') opts.nativeTarget = next();
    else if (a === '--native-platform') {
      const raw = next() || '';
      const eq = raw.indexOf('=');
      if (eq <= 0 || eq === raw.length - 1) {
        throw new Error(`Invalid --native-platform "${raw}". Expected <target>=<bundlePath>.`);
      }
      opts.nativePlatforms.push({
        target: raw.slice(0, eq).trim(),
        bundle: raw.slice(eq + 1).trim(),
      });
    }
    else if (a === '--base-url') opts.baseUrl = next().replace(/\/+$/, '');
    else if (a === '--out') opts.outDir = path.resolve(next());
    else if (a === '--notes') opts.notes = next();
    else if (a === '--channel') opts.channel = next();
    else if (a === '--serve') {
      const maybePort = argv[i + 1];
      if (maybePort && /^\d+$/.test(maybePort)) {
        opts.servePort = Number(next());
      } else {
        opts.servePort = 4177;
      }
    } else if (a === '--help' || a === '-h') {
      console.log('Usage: node scripts/publish-update.mjs [--ui-version X.Y.Z] [--packs all|file1,file2] [--include-iiif] [--native-version X.Y.Z [--native-bundle path --native-target target | --native-platform target=path ...]] [--base-url URL] [--notes "..."] [--out dir] [--serve [port]]');
      process.exit(0);
    }
  }
  return opts;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function sha256File(filePath) {
  return sha256Buffer(fs.readFileSync(filePath));
}

function loadOtaPrivateKey() {
  if (process.env.SW_OTA_PRIVATE_KEY) {
    return crypto.createPrivateKey(process.env.SW_OTA_PRIVATE_KEY);
  }
  const keyPath = process.env.SW_OTA_PRIVATE_KEY_PATH || defaultKeyPath;
  if (!fs.existsSync(keyPath)) {
    throw new Error(
      `Missing OTA signing key at ${keyPath}. Run \`node scripts/init-update-keys.mjs\` first.`
    );
  }
  return crypto.createPrivateKey(fs.readFileSync(keyPath, 'utf8'));
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const tauriConf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));
  const currentNativeVer = tauriConf.version || '0.1.0';
  const minNative = opts.minNative || currentNativeVer;

  if (!opts.uiVersion && !opts.packs && !opts.includeIiif && !opts.nativeVersion) {
    console.error('Error: Specify at least one of --ui-version, --packs, --include-iiif, or --native-version.');
    process.exit(1);
  }

  fs.mkdirSync(opts.outDir, { recursive: true });
  const publishedAt = new Date().toISOString();

  const manifest = {
    schemaVersion: 1,
    channel: opts.channel,
    publishedAt,
    notes: opts.notes,
    native: null,
    ui: null,
    packs: [],
    iiifIndex: null,
  };

  // 1. OTA UI Bundle (.tar.zst of apps/web/dist-desktop)
  if (opts.uiVersion) {
    if (!opts.skipBuild) {
      console.log(`[build] Building desktop UI v${opts.uiVersion}…`);
      execFileSync('npm', ['run', 'build:desktop'], {
        cwd: webDir,
        stdio: 'inherit',
        env: {
          ...process.env,
          TAURI_DESKTOP: '1',
          SW_UI_VERSION: opts.uiVersion,
        },
      });
    }

    const distDesktop = path.join(webDir, 'dist-desktop');
    if (!fs.existsSync(path.join(distDesktop, 'index.html'))) {
      throw new Error(`Missing ${distDesktop}/index.html`);
    }

    const uiOutDir = path.join(opts.outDir, 'ui');
    fs.mkdirSync(uiOutDir, { recursive: true });
    const archiveName = `${opts.uiVersion}.tar.zst`;
    const archivePath = path.join(uiOutDir, archiveName);

    const tarBuf = execFileSync('tar', ['-cf', '-', '-C', distDesktop, '.'], {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
      maxBuffer: 64 * 1024 * 1024,
    });
    const zstBuf = zlib.zstdCompressSync(tarBuf, {
      params: { [zlib.constants.ZSTD_c_compressionLevel]: 12 },
    });
    fs.writeFileSync(archivePath, zstBuf);

    const sha256 = sha256Buffer(zstBuf);
    manifest.ui = {
      version: opts.uiVersion,
      minNativeVersion: minNative,
      url: `${opts.baseUrl}/ui/${archiveName}`,
      sha256,
      size: zstBuf.length,
      notes: opts.notes || undefined,
    };
    console.log(
      `[ok] Packaged OTA UI v${opts.uiVersion} -> ${path.relative(rootDir, archivePath)} (${(
        zstBuf.length / 1024
      ).toFixed(1)} KB, sha256=${sha256.slice(0, 12)}…)`
    );
  }

  // 2. OTA .spack Data Packs (delta-synced by SHA-256 on client)
  if (opts.packs) {
    const indexEntries = JSON.parse(fs.readFileSync(path.join(packsDir, 'index.json'), 'utf8'));
    const requested =
      opts.packs === 'all'
        ? null
        : new Set(
            opts.packs
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          );

    const packsOutDir = path.join(opts.outDir, 'packs');
    fs.mkdirSync(packsOutDir, { recursive: true });

    for (const entry of indexEntries) {
      if (requested && !requested.has(entry.file) && !requested.has(entry.manifest?.code)) {
        continue;
      }
      const srcPath = path.join(packsDir, entry.file);
      if (!fs.existsSync(srcPath)) {
        console.warn(`[warn] Skipping missing pack ${entry.file}`);
        continue;
      }
      const dstPath = path.join(packsOutDir, entry.file);
      fs.copyFileSync(srcPath, dstPath);
      const stat = fs.statSync(dstPath);
      const sha256 = sha256File(dstPath);
      manifest.packs.push({
        file: entry.file,
        code: entry.manifest.code,
        title: entry.manifest.title,
        tier: entry.tier || 'core',
        version: publishedAt.slice(0, 10),
        url: `${opts.baseUrl}/packs/${entry.file}`,
        sha256,
        size: stat.size,
        manifest: entry.manifest,
      });
    }
    console.log(`[ok] Staged ${manifest.packs.length} .spack file(s) in ${path.relative(rootDir, packsOutDir)}`);
  }

  // 3. Optional IIIF Manuscript Index
  if (opts.includeIiif) {
    const srcIiif = path.join(packsDir, 'iiif-manuscripts.json');
    if (fs.existsSync(srcIiif)) {
      const packsOutDir = path.join(opts.outDir, 'packs');
      fs.mkdirSync(packsOutDir, { recursive: true });
      const dstIiif = path.join(packsOutDir, 'iiif-manuscripts.json');
      fs.copyFileSync(srcIiif, dstIiif);
      const stat = fs.statSync(dstIiif);
      manifest.iiifIndex = {
        file: 'iiif-manuscripts.json',
        url: `${opts.baseUrl}/packs/iiif-manuscripts.json`,
        sha256: sha256File(dstIiif),
        size: stat.size,
      };
      console.log('[ok] Staged iiif-manuscripts.json');
    }
  }

  // 4. Optional Native Signed Tauri Updater Bundle
  if (opts.nativeVersion) {
    const nativeOutDir = path.join(opts.outDir, 'native');
    fs.mkdirSync(nativeOutDir, { recursive: true });

    let latestJson = {
      version: opts.nativeVersion,
      notes: opts.notes || `ScriptureWorks v${opts.nativeVersion}`,
      pub_date: publishedAt,
      platforms: {},
    };

    const nativeBundles = [...opts.nativePlatforms];
    if (opts.nativeBundle) {
      nativeBundles.push({ target: opts.nativeTarget, bundle: opts.nativeBundle });
    }

    for (const { target, bundle } of nativeBundles) {
      const bundleSrc = path.resolve(bundle);
      if (!fs.existsSync(bundleSrc)) {
        throw new Error(`Native bundle not found for ${target}: ${bundleSrc}`);
      }
      const bundleFile = path.basename(bundleSrc);
      const bundleDst = path.join(nativeOutDir, bundleFile);
      fs.copyFileSync(bundleSrc, bundleDst);

      const sigSrc = `${bundleSrc}.sig`;
      let signature;
      if (fs.existsSync(sigSrc)) {
        signature = fs.readFileSync(sigSrc, 'utf8').trim();
      } else {
        const tauriBin = path.join(rootDir, 'apps/desktop/node_modules/.bin/tauri');
        const tauriKey = process.env.TAURI_SIGNING_PRIVATE_KEY_PATH || path.join(rootDir, '.keys/tauri-updater.key');
        execFileSync(tauriBin, ['signer', 'sign', '-k', tauriKey, bundleDst], {
          cwd: path.join(rootDir, 'apps/desktop'),
          stdio: 'inherit',
        });
        signature = fs.readFileSync(`${bundleDst}.sig`, 'utf8').trim();
      }

      latestJson.platforms[target] = {
        signature,
        url: `${opts.baseUrl}/native/${bundleFile}`,
      };
    }

    fs.writeFileSync(
      path.join(nativeOutDir, 'latest.json'),
      JSON.stringify(latestJson, null, 2) + '\n'
    );
    manifest.native = {
      version: opts.nativeVersion,
      manifestUrl: `${opts.baseUrl}/native/latest.json`,
      notes: opts.notes || undefined,
    };
    console.log(`[ok] Wrote native updater manifest -> ${path.relative(rootDir, path.join(nativeOutDir, 'latest.json'))}`);
  }

  // 5. Write manifest.json and sign exact raw bytes with Ed25519 -> manifest.json.sig
  const manifestPath = path.join(opts.outDir, 'manifest.json');
  const sigPath = path.join(opts.outDir, 'manifest.json.sig');
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.writeFileSync(manifestPath, manifestBytes);

  const privKey = loadOtaPrivateKey();
  const signature = crypto.sign(null, manifestBytes, privKey).toString('base64');
  fs.writeFileSync(sigPath, signature + '\n');

  console.log(`[ok] Signed manifest.json -> manifest.json.sig (Ed25519)`);
  console.log(`\nPublish directory ready: ${opts.outDir}`);
  console.log(`Upload its contents to:  ${opts.baseUrl}/`);

  if (opts.servePort) {
    startLocalServer(opts.outDir, opts.servePort);
  }
}

function startLocalServer(root, port) {
  const server = http.createServer((req, res) => {
    const cleanPath = (req.url || '/').split('?')[0].replace(/^\/+/, '');
    if (cleanPath.includes('..')) {
      res.writeHead(400);
      res.end('Bad path');
      return;
    }
    const target = path.join(root, cleanPath || 'manifest.json');
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(target).toLowerCase();
    const mime =
      ext === '.json'
        ? 'application/json; charset=utf-8'
        : ext === '.sig'
        ? 'text/plain; charset=utf-8'
        : 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    fs.createReadStream(target).pipe(res);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`\n[serve] Local OTA update server running at http://127.0.0.1:${port}/manifest.json`);
    console.log(`        Point ScriptureWorks at it via Live Updates -> Advanced Settings,`);
    console.log(`        or launch with: SW_UPDATE_MANIFEST_URL=http://127.0.0.1:${port}/manifest.json`);
  });
}

main();
