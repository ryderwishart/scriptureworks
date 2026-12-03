#!/usr/bin/env node
/**
 * Initialize cryptographic signing keys for ScriptureWorks live updates:
 *  1. OTA Ed25519 keypair (.keys/ota.key + apps/desktop/src-tauri/ota-pubkey.txt)
 *     Signs `manifest.json` -> `manifest.json.sig` for UI bundles & .spack packs.
 *  2. Tauri native updater minisign keypair (.keys/tauri-updater.key + .pub)
 *     Signs native macOS .app.tar.gz artifacts and updates tauri.conf.json pubkey.
 *
 * Private keys stay strictly in .keys/ (gitignored, mode 0600).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const keysDir = path.join(rootDir, '.keys');
const tauriDir = path.join(rootDir, 'apps/desktop/src-tauri');
const tauriConfPath = path.join(tauriDir, 'tauri.conf.json');
const otaPubTarget = path.join(tauriDir, 'ota-pubkey.txt');

fs.mkdirSync(keysDir, { recursive: true, mode: 0o700 });

// 1. OTA Ed25519 keypair (PKCS#8 PEM private + raw 32-byte base64 public key)
const otaKeyPath = path.join(keysDir, 'ota.key');
const otaPubPath = path.join(keysDir, 'ota.pub');

if (!fs.existsSync(otaKeyPath)) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  // SPKI DER for Ed25519 is 44 bytes: 12-byte ASN.1 header + 32-byte raw key
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const rawPub = spkiDer.subarray(spkiDer.length - 32);
  const rawPubB64 = rawPub.toString('base64');

  fs.writeFileSync(otaKeyPath, privPem, { mode: 0o600 });
  fs.writeFileSync(otaPubPath, rawPubB64 + '\n', { mode: 0o644 });
  fs.writeFileSync(otaPubTarget, rawPubB64 + '\n', { mode: 0o644 });
  console.log('[ok] Generated OTA Ed25519 keypair:');
  console.log(`     private: ${path.relative(rootDir, otaKeyPath)} (gitignored)`);
  console.log(`     public:  ${rawPubB64}`);
} else {
  const rawPubB64 = fs.readFileSync(otaPubPath, 'utf8').trim();
  fs.writeFileSync(otaPubTarget, rawPubB64 + '\n', { mode: 0o644 });
  console.log(`[skip] Existing OTA keypair reused (${rawPubB64})`);
}

// 2. Tauri native updater minisign keypair
const tauriKeyPath = path.join(keysDir, 'tauri-updater.key');
const tauriPubPath = path.join(keysDir, 'tauri-updater.key.pub');
const tauriBin = path.join(rootDir, 'apps/desktop/node_modules/.bin/tauri');

if (!fs.existsSync(tauriKeyPath)) {
  execFileSync(
    tauriBin,
    ['signer', 'generate', '--ci', '-w', tauriKeyPath, '--force'],
    { cwd: path.join(rootDir, 'apps/desktop'), stdio: 'inherit' }
  );
  fs.chmodSync(tauriKeyPath, 0o600);
  console.log('[ok] Generated Tauri native updater minisign keypair in .keys/tauri-updater.key');
} else {
  console.log('[skip] Existing Tauri native updater keypair reused');
}

if (fs.existsSync(tauriPubPath)) {
  const pubkey = fs.readFileSync(tauriPubPath, 'utf8').trim();
  const conf = JSON.parse(fs.readFileSync(tauriConfPath, 'utf8'));
  conf.bundle = conf.bundle || {};
  conf.bundle.createUpdaterArtifacts = true;
  conf.plugins = conf.plugins || {};
  conf.plugins.updater = {
    ...(conf.plugins.updater || {}),
    pubkey,
    endpoints:
      conf.plugins.updater?.endpoints?.length
        ? conf.plugins.updater.endpoints
        : ['https://scriptureworks.app/updates/native/latest.json'],
  };
  fs.writeFileSync(tauriConfPath, JSON.stringify(conf, null, 2) + '\n');
  console.log('[ok] Wired Tauri updater pubkey & endpoint into apps/desktop/src-tauri/tauri.conf.json');
}
