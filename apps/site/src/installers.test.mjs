import assert from 'node:assert/strict';
import test from 'node:test';
import { selectInstallers } from './installers.mjs';

const exe = 'ScriptureWorks_0.1.3_x64-setup.exe';
const dmg = 'ScriptureWorks_0.1.3_aarch64.dmg';
const msi = 'ScriptureWorks_0.1.3_x64_en-US.msi';
function release(tag_name, ...names) {
  return { tag_name, assets: names.map(name => ({ name, state: 'uploaded' })) };
}

test('resolve each installer independently, including historical filenames', () => {
  const selected = selectInstallers([
    release('v0.1.9', exe, dmg, msi),
    release('v0.1.14', exe, msi, dmg + '.sig'),
    { ...release('v0.1.15', dmg), prerelease: true },
    { ...release('v0.1.16', exe), draft: true },
    release('ancient-packs-v1', dmg),
  ]);
  assert.deepEqual(selected.history.map(row => row.tag), ['v0.1.14', 'v0.1.9']);
  assert.equal(selected.history[0].dmg, undefined);
  assert.equal(selected.history[1].dmg, selected.dmg.url);
  assert.equal(selected.exe.tag, 'v0.1.14');
  assert.equal(selected.msi.tag, 'v0.1.14');
  assert.equal(selected.dmg.tag, 'v0.1.9');
  assert.ok(selected.dmg.url.endsWith('/v0.1.9/' + dmg));
});

test('prefer a corrected build on the same tag and ignore incomplete assets', () => {
  const corrected = 'ScriptureWorks_0.1.14_x64-setup.exe';
  const latest = release('v0.1.14', exe, corrected, dmg);
  latest.assets[2].state = 'starter';
  const selected = selectInstallers([latest]);
  assert.ok(selected.exe.url.endsWith('/' + corrected));
  assert.equal(selected.dmg, undefined);
});
