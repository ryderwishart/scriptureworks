#!/usr/bin/env node
/**
 * Verify or download compiled `.spack` datasets into `apps/web/public/packs/`.
 *
 * Usage:
 *   node scripts/download-packs.mjs
 *   node scripts/download-packs.mjs --check
 *   node scripts/download-packs.mjs --force
 *   node scripts/download-packs.mjs --base-url https://scriptureworks.app/packs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const packsDir = path.join(rootDir, 'apps/web/public/packs');
const indexPath = path.join(packsDir, 'index.json');

function parseArgs(argv) {
  const opts = {
    baseUrl: (process.env.SW_PACKS_BASE_URL || 'https://scriptureworks.app/packs').replace(/\/+$/, ''),
    checkOnly: false,
    force: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base-url') {
      opts.baseUrl = (argv[++i] || '').replace(/\/+$/, '');
    } else if (arg === '--check') {
      opts.checkOnly = true;
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/download-packs.mjs [--base-url URL] [--check] [--force]');
      process.exit(0);
    } else {
      console.error(`Unknown argument: ${arg}`);
      process.exit(1);
    }
  }
  return opts;
}

function hasValidPackMagic(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(4);
    const bytesRead = fs.readSync(fd, buf, 0, 4, 0);
    if (bytesRead < 4) return false;
    const isRawSpack = buf.toString('ascii') === 'SPK1';
    const isZstd = buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd;
    return isRawSpack || isZstd;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function isPackValid(filePath, expectedSize) {
  if (!fs.existsSync(filePath)) return false;
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) return false;
  if (typeof expectedSize === 'number' && expectedSize > 0 && stat.size !== expectedSize) {
    return false;
  }
  return hasValidPackMagic(filePath);
}

async function downloadFile(url, destPart, expectedSize) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'ScriptureWorks-PackDownloader/1.0' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPart, buf);

  if (typeof expectedSize === 'number' && expectedSize > 0 && buf.length !== expectedSize) {
    fs.rmSync(destPart, { force: true });
    throw new Error(`Size mismatch for ${url}: expected ${expectedSize} bytes, got ${buf.length}`);
  }
  if (!hasValidPackMagic(destPart)) {
    fs.rmSync(destPart, { force: true });
    throw new Error(`Invalid .spack magic header for ${url}`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Missing pack index at ${indexPath}`);
  }
  const entries = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error(`Empty or invalid pack index at ${indexPath}`);
  }

  let verified = 0;
  let downloaded = 0;
  const failures = [];

  for (const entry of entries) {
    const file = entry.file;
    const expectedSize = entry.size;
    const targetPath = path.join(packsDir, file);

    if (!opts.force && isPackValid(targetPath, expectedSize)) {
      verified++;
      continue;
    }

    if (opts.checkOnly) {
      const reason = !fs.existsSync(targetPath)
        ? 'missing'
        : `invalid size/magic (expected ${expectedSize} bytes)`;
      failures.push(`${file}: ${reason}`);
      continue;
    }

    const url = `${opts.baseUrl}/${encodeURIComponent(file)}`;
    const partPath = `${targetPath}.part`;
    console.log(`[download] ${file} (${((expectedSize || 0) / 1024 / 1024).toFixed(2)} MB)...`);
    try {
      await downloadFile(url, partPath, expectedSize);
    } catch (primaryErr) {
      if (entry.fallback_url) {
        console.log(`[fallback] ${file} -> ${entry.fallback_url}`);
        await downloadFile(entry.fallback_url, partPath, expectedSize);
      } else {
        throw primaryErr;
      }
    }
    if (fs.existsSync(targetPath)) {
      fs.rmSync(targetPath, { force: true });
    }
    fs.renameSync(partPath, targetPath);
    downloaded++;
  }

  if (failures.length > 0) {
    console.error(`[fail] ${failures.length} pack(s) failed verification:`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }

  console.log(
    `[ok] All ${entries.length} .spack packs ready (${verified} verified, ${downloaded} downloaded) in ${path.relative(rootDir, packsDir)}`
  );
}

main().catch((err) => {
  console.error(`[error] ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
