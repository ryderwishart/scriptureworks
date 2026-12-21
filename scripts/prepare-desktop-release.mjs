import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';

// Stamp only the runner's checkout. Tauri reads this for app.package_info(),
// installer metadata and filenames, and the custom DMG step reads it too.
const configPath = new URL('../apps/desktop/src-tauri/tauri.conf.json', import.meta.url);
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const tag = process.env.INPUT_TAG || (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME);
if (tag) {
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) {
    throw new Error('Desktop release tags must use vMAJOR.MINOR.PATCH');
  }
  config.version = tag.slice(1);
  writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
}
appendFileSync(process.env.GITHUB_ENV, `SW_UI_VERSION=${config.version}\n`);
console.log(`Building ScriptureWorks ${config.version}`);
