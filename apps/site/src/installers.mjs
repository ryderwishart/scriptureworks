const formats = {
  exe: /^ScriptureWorks_\d+\.\d+\.\d+_x64-setup\.exe$/,
  msi: /^ScriptureWorks_\d+\.\d+\.\d+_x64_en-US\.msi$/,
  dmg: /^ScriptureWorks_\d+\.\d+\.\d+_aarch64\.dmg$/,
};

export function selectInstallers(releases) {
  const installers = { history: [] };
  // Jobs publish independently. Older releases can also have a stale filename version.
  const stable = releases.filter(r => !r.draft && !r.prerelease && /^v\d+\.\d+\.\d+$/.test(r.tag_name));
  stable.sort((a, b) => b.tag_name.localeCompare(a.tag_name, 'en', { numeric: true }));
  for (const { tag_name, assets } of stable) {
    const row = { tag: tag_name };
    for (const [format, pattern] of Object.entries(formats)) {
      const matches = assets.filter(a => a.state === 'uploaded' && pattern.test(a.name));
      const asset = matches.find(a => a.name.startsWith(`ScriptureWorks_${tag_name.slice(1)}_`)) ?? matches[0];
      if (asset) {
        const url = `https://github.com/ryderwishart/scriptureworks/releases/download/${tag_name}/${asset.name}`;
        row[format] = url;
        installers[format] ??= { tag: tag_name, url };
      }
    }
    if (row.exe || row.msi || row.dmg) installers.history.push(row);
  }
  return installers;
}

export async function loadInstallers(token) {
  const response = await fetch('https://api.github.com/repos/ryderwishart/scriptureworks/releases?per_page=30', {
    headers: {
      'User-Agent': 'ScriptureWorks (https://scriptureworks.app)',
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(`GitHub releases returned ${response.status}`);
  return selectInstallers(await response.json());
}
