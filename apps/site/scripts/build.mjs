import { loadInstallers } from '../src/installers.mjs';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CREATOR_URL,
  GITHUB_URL,
  SITE_URL,
  SUPPORT_EMAIL,
  buildPages,
} from '../src/pages.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(siteRoot, '../..');
const webDist = path.join(repoRoot, 'apps/web/dist');
const outDir = path.join(siteRoot, 'dist');

// Keep cached scripts and styles in sync with the generated HTML.
const assetVersion = createHash('sha256')
  .update(fs.readFileSync(path.join(siteRoot, 'src/styles.css')))
  .update(fs.readFileSync(path.join(siteRoot, 'src/site.js')))
  .digest('hex').slice(0, 12);

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyDir(src, dest) {
  ensureDir(dest);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderLayout(page, allPages, installers) {
  const fallback = page.slug === 'download' ? GITHUB_URL + '/releases' : '/download/';
  const canonical = page.slug ? `${SITE_URL}/${page.slug}/` : `${SITE_URL}/`;
  const navItems = [
    { key: 'home', href: '/', label: '<u>H</u>ome' },
    { key: 'bibleworks', href: '/bibleworks-alternative/', label: '<u>B</u>ibleWorks Tribute' },
    { key: 'exegesis', href: '/greek-hebrew-exegesis/', label: '<u>G</u>reek & Hebrew' },
    { key: 'sermon', href: '/sermon-prep-tools/', label: '<u>S</u>ermon Prep' },
    { key: 'guide', href: '/command-line-guide/', label: '<u>C</u>ommand Line' },
    { key: 'features', href: '/features/', label: '<u>2</u>5 Packs' },
    { key: 'download', href: '/download/', label: '<u>D</u>ownload' },
    { key: 'support', href: '/support/', label: 'He<u>l</u>p' },
  ];

  const jsonLdTags = (page.jsonLd || [])
    .map((obj) => `<script type="application/ld+json">${JSON.stringify(obj)}</script>`)
    .join('\n  ');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(page.title)}</title>
  <meta name="description" content="${escapeHtml(page.description)}">
  <link rel="canonical" href="${canonical}">
  <meta name="theme-color" content="#008080">
  <meta name="author" content="Ryder Wishart">
  <meta name="robots" content="index, follow, max-image-preview:large">

  <!-- Open Graph / Twitter Card -->
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="ScriptureWorks">
  <meta property="og:title" content="${escapeHtml(page.title)}">
  <meta property="og:description" content="${escapeHtml(page.description)}">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${SITE_URL}/og-image.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(page.title)}">
  <meta name="twitter:description" content="${escapeHtml(page.description)}">
  <meta name="twitter:image" content="${SITE_URL}/og-image.png">

  <link rel="icon" href="/icons/icon-192.png" type="image/png">
  <link rel="apple-touch-icon" href="/icons/icon-192.png">
  <link rel="manifest" href="/manifest.webmanifest">

  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cardo:ital,wght@0,400;0,700;1,400&family=Ezra+SIL:wght@400;700&family=JetBrains+Mono:wght@400;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/site.css?v=${assetVersion}">
  ${jsonLdTags}
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to main content</a>

  <div class="desktop-shell">
    <!-- Classic Win98 Desktop Shortcut Icons -->
    <aside class="desktop-icons" aria-label="Quick shortcuts">
      <a class="desk-icon" href="/app/">
        <span class="desk-icon-box pop-holo-box" aria-hidden="true">⚡<span class="desk-icon-badge">WEB</span></span>
        <span>ScriptureWorks.exe</span>
      </a>
      <a class="desk-icon" href="/bibleworks-alternative/">
        <span class="desk-icon-box" aria-hidden="true">💾</span>
        <span>BibleWorks.txt</span>
      </a>
      <a class="desk-icon" href="/greek-hebrew-exegesis/">
        <span class="desk-icon-box" aria-hidden="true">🏛</span>
        <span>Greek_Heb.hlp</span>
      </a>
      <a class="desk-icon" href="/sermon-prep-tools/">
        <span class="desk-icon-box" aria-hidden="true">✍</span>
        <span>SermonPrep.doc</span>
      </a>
      <a class="desk-icon" data-format="exe" title="Download the Windows installer" href="${installers.exe?.url ?? fallback}">
        <span class="desk-icon-box" aria-hidden="true">🪟<span class="desk-icon-badge">WIN</span></span>
        <span>Setup_Win.exe</span>
      </a>
      <a class="desk-icon" data-format="dmg" title="Download for Mac with Apple silicon" href="${installers.dmg?.url ?? fallback}">
        <span class="desk-icon-box" aria-hidden="true">💿<span class="desk-icon-badge">MAC</span></span>
        <span>Install_Mac.dmg</span>
      </a>
      <a class="desk-icon" href="${GITHUB_URL}" target="_blank" rel="noopener noreferrer">
        <span class="desk-icon-box" aria-hidden="true">⌘</span>
        <span>MIT_Source.url</span>
      </a>
    </aside>

    <div class="windows-stack">
      <!-- Top Win98 Browser Chrome Header -->
      <header class="w98-window">
        <div class="w98-titlebar">
          <div class="w98-title-left">
            <img class="w98-title-icon" src="/icons/icon-192.png" alt="" width="16" height="16">
            <span class="w98-title-text">${escapeHtml(page.windowTitle)}</span>
          </div>
          <div class="w98-win-controls" aria-hidden="true">
            <span class="w98-ctrl-btn">_</span>
            <span class="w98-ctrl-btn">□</span>
            <span class="w98-ctrl-btn">×</span>
          </div>
        </div>
        <nav class="w98-menubar" aria-label="Primary navigation">
          ${navItems
            .map(
              (item) =>
                `<a href="${item.href}"${item.key === page.navKey ? ' aria-current="page"' : ''}>${item.label}</a>`
            )
            .join('\n          ')}
          <span class="menu-spacer"></span>
          <a href="/app/" style="background:#dcff4a;color:#000;border:1px solid #000;font-weight:700;">⚡ Open Web App ✦</a>
        </nav>
        <div class="w98-addressbar">
          <span class="w98-address-label">Address</span>
          <div class="w98-address-input">${escapeHtml(page.address)}</div>
          <a class="w98-btn sm" href="/app/">Go ▸</a>
        </div>
      </header>

      <main id="main-content" class="windows-stack">
        ${page.body}
      </main>

      <!-- Site Footer Window -->
      <footer class="w98-window">
        <div class="w98-body" style="padding:10px 14px;">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;align-items:center;font-size:12.5px;">
            <div>
              <strong>ScriptureWorks</strong> · Free, offline-friendly BibleWorks tribute · MIT Open Source ·
              Created by <a href="${CREATOR_URL}" target="_blank" rel="noopener noreferrer"><strong>Ryder Wishart</strong></a>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:12px;">
              <a href="/app/">Web App</a>
              <a href="/download/">Download</a>
              <a href="/privacy/">Privacy</a>
              <a href="/support/">Support</a>
              <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>
              <a href="${GITHUB_URL}" target="_blank" rel="noopener noreferrer">GitHub</a>
            </div>
          </div>
        </div>
      </footer>
    </div>
  </div>

  <!-- Classic Win98 Start Menu -->
  <nav id="start-menu" class="start-menu" hidden aria-label="Start Menu">
    <div class="start-menu-rail" aria-hidden="true">ScriptureWorks 98 ✦</div>
    <ul class="start-menu-list">
      <li><a href="/app/"><strong>⚡ Launch Web App</strong><span>▸</span></a></li>
      <li><a href="/download/">💿 Download for Mac &amp; Windows<span>▸</span></a></li>
      <li class="start-menu-sep" aria-hidden="true"></li>
      ${allPages
        .map((p) => {
          const href = p.slug ? `/${p.slug}/` : '/';
          const shortTitle = p.windowTitle.split('—')[0].trim();
          return `<li><a href="${href}">${escapeHtml(shortTitle)}<span>▸</span></a></li>`;
        })
        .join('\n      ')}
      <li class="start-menu-sep" aria-hidden="true"></li>
      <li><a href="${CREATOR_URL}" target="_blank" rel="noopener noreferrer">Creator: ryderwishart.com<span>↗</span></a></li>
      <li><a href="${GITHUB_URL}" target="_blank" rel="noopener noreferrer">MIT Source on GitHub<span>↗</span></a></li>
    </ul>
  </nav>

  <!-- Fixed Win98 Taskbar -->
  <div class="w98-taskbar" role="region" aria-label="Taskbar">
    <button id="start-btn" type="button" class="start-btn" aria-expanded="false" aria-controls="start-menu">
      <span class="start-sparkle-dot" aria-hidden="true"></span>
      Start
    </button>
    <span class="taskbar-divider" aria-hidden="true"></span>
    <div class="taskbar-tabs">
      <a class="taskbar-tab ${page.navKey === 'home' ? 'active' : ''}" href="/">📖 ScriptureWorks</a>
      <a class="taskbar-tab" href="/app/">⚡ Launch Web App</a>
      <a class="taskbar-tab hide-mobile ${page.navKey === 'bibleworks' ? 'active' : ''}" href="/bibleworks-alternative/">💾 BibleWorks Tribute</a>
      <a class="taskbar-tab hide-mobile ${page.navKey === 'download' ? 'active' : ''}" href="/download/">💿 Mac &amp; Win</a>
    </div>
    <div class="taskbar-tray">
      <span title="100% Free &amp; Offline">✦ \$0</span>
      <span id="w98-clock">12:00 PM</span>
    </div>
  </div>

  <script defer src="/site.js?v=${assetVersion}"></script>
</body>
</html>`;
}

function generateOgSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="titleGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#000080"/>
      <stop offset="65%" stop-color="#1084d0"/>
      <stop offset="100%" stop-color="#b842b5"/>
    </linearGradient>
    <linearGradient id="holo" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ff79d8"/>
      <stop offset="35%" stop-color="#c8a2ff"/>
      <stop offset="68%" stop-color="#72f0ff"/>
      <stop offset="100%" stop-color="#dcff4a"/>
    </linearGradient>
  </defs>
  <!-- Win98 Teal Desktop -->
  <rect width="1200" height="630" fill="#008080"/>
  <!-- Drop shadow -->
  <rect x="74" y="54" width="1064" height="516" fill="#000000" opacity="0.35"/>
  <!-- Classic Win98 Window Frame -->
  <rect x="64" y="44" width="1064" height="516" fill="#c0c0c0" stroke="#ffffff" stroke-width="3"/>
  <rect x="68" y="48" width="1056" height="508" fill="#c0c0c0" stroke="#404040" stroke-width="2"/>
  <!-- Title Bar -->
  <rect x="74" y="54" width="1044" height="44" fill="url(#titleGrad)"/>
  <text x="94" y="83" fill="#ffffff" font-family="Tahoma, sans-serif" font-size="22" font-weight="700">ScriptureWorks.exe — Free Offline Bible Exegesis Workbench</text>
  <!-- Window Controls -->
  <rect x="1038" y="64" width="24" height="24" fill="#c0c0c0" stroke="#000"/>
  <rect x="1066" y="64" width="24" height="24" fill="#c0c0c0" stroke="#000"/>
  <rect x="1094" y="64" width="24" height="24" fill="#c0c0c0" stroke="#000"/>
  <!-- Inner White Paper Well -->
  <rect x="86" y="114" width="1020" height="428" fill="#ffffff" stroke="#808080" stroke-width="2"/>
  <!-- Gen-Z Y2K Stickers -->
  <g transform="translate(116, 138) rotate(-2)">
    <rect width="176" height="36" rx="18" fill="#dcff4a" stroke="#000" stroke-width="2.5"/>
    <text x="88" y="24" text-anchor="middle" font-family="Tahoma, sans-serif" font-size="16" font-weight="800" fill="#000">✦ FREE 4EVER</text>
  </g>
  <g transform="translate(310, 142) rotate(1.5)">
    <rect width="176" height="36" rx="18" fill="#72f0ff" stroke="#000" stroke-width="2.5"/>
    <text x="88" y="24" text-anchor="middle" font-family="Tahoma, sans-serif" font-size="16" font-weight="800" fill="#000">100% OFFLINE</text>
  </g>
  <g transform="translate(504, 136) rotate(-1)">
    <rect width="212" height="36" rx="18" fill="#ff6ad5" stroke="#000" stroke-width="2.5"/>
    <text x="106" y="24" text-anchor="middle" font-family="Tahoma, sans-serif" font-size="16" font-weight="800" fill="#000">MIT OPEN SOURCE</text>
  </g>
  <g transform="translate(736, 140) rotate(1.5)">
    <rect width="236" height="36" rx="18" fill="url(#holo)" stroke="#000" stroke-width="2.5"/>
    <text x="118" y="24" text-anchor="middle" font-family="Tahoma, sans-serif" font-size="16" font-weight="800" fill="#000">BIBLEWORKS TRIBUTE</text>
  </g>
  <!-- Headline -->
  <text x="116" y="254" fill="#000080" font-family="Tahoma, sans-serif" font-size="56" font-weight="800">Remember BibleWorks?</text>
  <text x="116" y="316" fill="#111111" font-family="Tahoma, sans-serif" font-size="38" font-weight="700">Meet ScriptureWorks. ✦</text>
  <text x="116" y="366" fill="#333333" font-family="Tahoma, sans-serif" font-size="22">Greek NT · Hebrew OT · LXX · 11 Lexicons · SFL Lexical Profile · 1,518 Bibles</text>
  <!-- Dark Command Bar Preview -->
  <rect x="116" y="400" width="960" height="58" fill="#101424" stroke="#000" stroke-width="2"/>
  <text x="138" y="437" fill="#dcff4a" font-family="Courier New, monospace" font-size="24" font-weight="700">&gt; .pisteuw@vpa*   |   25 Offline Packs · 0.2ms Rust Engine</text>
  <!-- Footer -->
  <text x="116" y="508" fill="#000080" font-family="Tahoma, sans-serif" font-size="24" font-weight="700">scriptureworks.app</text>
  <text x="1076" y="508" text-anchor="end" fill="#4a4a4a" font-family="Tahoma, sans-serif" font-size="20">macOS · Windows · Web App · by ryderwishart.com</text>
  <!-- Taskbar -->
  <rect x="0" y="586" width="1200" height="44" fill="#c0c0c0" stroke="#ffffff" stroke-width="2"/>
  <rect x="10" y="593" width="96" height="30" fill="#c0c0c0" stroke="#000" stroke-width="1.5"/>
  <text x="58" y="614" text-anchor="middle" font-family="Tahoma, sans-serif" font-size="16" font-weight="700" fill="#000">✦ Start</text>
</svg>`;
}

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  ensureDir(outDir);

  // 1. Copy built Web App into /app/ and hoist /packs/, /icons/, /sw.js, /manifest.webmanifest to root
  if (!fs.existsSync(webDist)) {
    throw new Error(`Missing built web app at ${webDist}. Run npm run build:web first.`);
  }
  const webIndexHtml = fs.readFileSync(path.join(webDist, 'index.html'), 'utf8');
  if (!webIndexHtml.includes('/app/assets/')) {
    throw new Error(
      `apps/web/dist/index.html was not built with VITE_BASE_PATH=/app/. Run "npm run build" in apps/site.`
    );
  }
  const appOutDir = path.join(outDir, 'app');
  copyDir(webDist, appOutDir);

  for (const rootItem of ['packs', 'icons', 'sw.js', 'manifest.webmanifest']) {
    const from = path.join(appOutDir, rootItem);
    const to = path.join(outDir, rootItem);
    if (fs.existsSync(from)) {
      fs.renameSync(from, to);
    }
  }

  // 2. Copy static site CSS & JS
  fs.copyFileSync(path.join(siteRoot, 'src/styles.css'), path.join(outDir, 'site.css'));
  fs.copyFileSync(path.join(siteRoot, 'src/site.js'), path.join(outDir, 'site.js'));
  // Homepage tour video + poster (versioned filenames, cached immutably by the worker)
  copyDir(path.join(siteRoot, 'src/media'), path.join(outDir, 'media'));

  // 2b. Copy signed OTA updates directory (updates-dist -> dist/updates) if present
  const updatesDist = path.join(repoRoot, 'updates-dist');
  if (fs.existsSync(updatesDist)) {
    copyDir(updatesDist, path.join(outDir, 'updates'));
  }

  // 3. Render all SEO HTML pages
  // Preserve direct links without JavaScript or during a release API outage.
  const installers = await loadInstallers(process.env.GH_TOKEN).catch(error => {
    console.warn('No installer snapshot available:', error.message);
    return {};
  });
  const pages = buildPages(installers);
  for (const page of pages) {
    const html = renderLayout(page, pages, installers);
    const dest = path.join(outDir, page.file);
    ensureDir(path.dirname(dest));
    fs.writeFileSync(dest, html, 'utf8');
  }

  // 4. Custom 404 page
  const notFoundHtml = renderLayout(
    {
      slug: '404',
      file: '404.html',
      navKey: '',
      windowTitle: 'Error 404 — Page Not Found',
      address: 'https://scriptureworks.app/404',
      title: 'Page Not Found — ScriptureWorks',
      description: 'The requested page could not be found on ScriptureWorks.',
      jsonLd: [],
      body: `<section class="w98-window"><div class="w98-titlebar"><div class="w98-title-left"><span>⚠️</span><span class="w98-title-text">404 — File Not Found</span></div></div><div class="w98-body"><div class="w98-paper"><h1>This page wasn’t found on C:\\ScriptureWorks</h1><p>Try heading back to the homepage or launching the live exegesis workbench.</p><div class="btn-row"><a class="w98-btn primary" href="/app/">⚡ Launch Web App</a><a class="w98-btn" href="/">🏠 Home</a></div></div></div></section>`,
    },
    pages,
    installers
  );
  fs.writeFileSync(path.join(outDir, '404.html'), notFoundHtml, 'utf8');

  // 5. Generate OG SVG (and copy pre-rendered PNG if present)
  fs.writeFileSync(path.join(outDir, 'og-image.svg'), generateOgSvg(), 'utf8');
  const staticOgPng = path.join(siteRoot, 'src/og-image.png');
  if (fs.existsSync(staticOgPng)) {
    fs.copyFileSync(staticOgPng, path.join(outDir, 'og-image.png'));
  }

  // 6. Generate sitemap.xml
  const today = new Date().toISOString().slice(0, 10);
  const sitemapUrls = [
    ...pages.map((p) => ({
      loc: p.slug ? `${SITE_URL}/${p.slug}/` : `${SITE_URL}/`,
      priority: p.slug === '' ? '1.0' : p.slug === 'bibleworks-alternative' || p.slug === 'download' ? '0.9' : '0.8',
    })),
    { loc: `${SITE_URL}/app/`, priority: '0.95' },
  ];
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls
  .map(
    (u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${today}</lastmod>
    <priority>${u.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>
`;
  fs.writeFileSync(path.join(outDir, 'sitemap.xml'), sitemapXml, 'utf8');

  // 7. Generate robots.txt
  const robotsTxt = `User-agent: *
Allow: /
Disallow: /packs/history-globe-articles.json

Sitemap: ${SITE_URL}/sitemap.xml
`;
  fs.writeFileSync(path.join(outDir, 'robots.txt'), robotsTxt, 'utf8');

  // 8. Generate llms.txt for AI search engines
  const llmsTxt = `# ScriptureWorks

> A 100% free, MIT open-source, offline-friendly original-language Bible exegesis workbench for macOS, Windows, and the Web — an independent tribute to BibleWorks (1992–2018), created by Ryder Wishart (https://ryderwishart.com).

## Live App & Downloads
- Live Offline Web App: ${SITE_URL}/app/
- Download for Windows, macOS & Offline PWA: ${SITE_URL}/download/
- Source Code (MIT License): ${GITHUB_URL}
- Contact: ${SUPPORT_EMAIL}

## Highlights
- 25 compiled offline .spack scholarly datasets (~60 MB total) indexed with Rust RoaringBitmaps
- 11 offline Greek & Hebrew lexicons (BDB, LSJ, STEPBible LSJ, Thayer, UBS SDGNT/SDBH, STEPBible TBESG/TBESH, Abbott-Smith, Dodson, OpenScriptures Strong's)
- Corpus-Driven SFL & Monosemic Lexical Profile + Interactive Thematic Graph Studio (Barr / Porter / Wishart linguistics)
- 1,518 edge-cached Free Use Bible API translations & 26 classic commentaries alongside 68,993 Church Fathers quotes
- 1-click Accordance (BDAG/HALOT), Logos, Logeion & Sefaria deep-links
- Ed25519-signed automatic live updates with instant Update / Ignore controls

## Key Pages
- Home: ${SITE_URL}/
- BibleWorks Alternative & Tribute: ${SITE_URL}/bibleworks-alternative/
- Greek NT, Hebrew OT & Septuagint Exegesis: ${SITE_URL}/greek-hebrew-exegesis/
- Sermon Prep & Pastor Study Tools: ${SITE_URL}/sermon-prep-tools/
- BibleWorks Command Line Cheat Sheet: ${SITE_URL}/command-line-guide/
- All 25 Offline Scholarly Packs: ${SITE_URL}/features/
- Privacy Policy (Zero Telemetry): ${SITE_URL}/privacy/
- Support & FAQ: ${SITE_URL}/support/
`;
  fs.writeFileSync(path.join(outDir, 'llms.txt'), llmsTxt, 'utf8');

  console.log(`Built ScriptureWorks unified site + web app (${pages.length} SEO pages + /app/ + /packs/) -> ${outDir}`);
}

await main();
