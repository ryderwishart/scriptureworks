// Lightweight progressive enhancement for ScriptureWorks Win98 × Gen-Z site
(() => {
  // 1. Live Taskbar Clock
  const clockEl = document.getElementById('w98-clock');
  const updateClock = () => {
    if (!clockEl) return;
    const now = new Date();
    clockEl.textContent = now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };
  updateClock();
  setInterval(updateClock, 30000);

  // 2. Start Menu Toggle
  const startBtn = document.getElementById('start-btn');
  const startMenu = document.getElementById('start-menu');
  if (startBtn && startMenu) {
    const setOpen = (open) => {
      startBtn.setAttribute('aria-expanded', String(open));
      startMenu.hidden = !open;
    };
    startBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setOpen(startMenu.hidden);
    });
    document.addEventListener('click', (e) => {
      if (!startMenu.hidden && !startMenu.contains(e.target) && e.target !== startBtn) {
        setOpen(false);
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !startMenu.hidden) {
        setOpen(false);
        startBtn.focus();
      }
    });
  }

  // 3. Interactive BibleWorks Command Line Launcher on Home & Guide pages
  const cmdForm = document.getElementById('cmd-sim-form');
  const cmdInput = document.getElementById('cmd-sim-input');
  if (cmdForm && cmdInput) {
    cmdForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = cmdInput.value.trim();
      const target = q ? `/app/?q=${encodeURIComponent(q)}` : '/app/';
      window.location.href = target;
    });
    document.querySelectorAll('[data-cmd-chip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.getAttribute('data-cmd-chip') || '';
        cmdInput.value = val;
        cmdInput.focus();
      });
    });
  }

  // 4. Accessible Copy & Instagram Share buttons (with live region & VoiceOver repeat-safe feedback)
  let lastAnnouncement = '';
  let resetTimer = null;

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const prev = document.activeElement;
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
      document.body.append(ta);
      ta.select();
      try {
        return document.execCommand('copy');
      } catch {
        return false;
      } finally {
        ta.remove();
        if (prev && typeof prev.focus === 'function') prev.focus({ preventScroll: true });
      }
    }
  }

  document.querySelectorAll('[data-copy-text]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.getAttribute('data-copy-text') || '';
      const msg = btn.getAttribute('data-copy-msg') || 'Copied!';
      const statusId = btn.getAttribute('data-status-id') || 'share-live-status';
      const statusEl = document.getElementById(statusId);
      const ok = await copyText(text);
      let out = ok ? msg : 'Copy failed — please copy manually.';
      if (out === lastAnnouncement) out += '\u00A0';
      lastAnnouncement = out;
      if (statusEl) {
        statusEl.textContent = out;
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          statusEl.textContent = '';
        }, 2800);
      }
    });
  });
})();

// Keep every format available even when the browser hides processor details.
if (document.querySelector('[data-format]')) {
  const list = document.getElementById('release-list');
  function showHistory(releases) {
    if (!releases?.length) return;
    list.replaceChildren();
    for (const release of releases) {
      const row = list.insertRow();
      row.insertCell().textContent = release.tag;
      for (const formats of [['exe', 'msi'], ['dmg']]) {
        const cell = row.insertCell();
        for (const format of formats) {
          if (!release[format]) continue;
          const link = document.createElement('a');
          link.href = release[format];
          link.textContent = '.' + format;
          link.setAttribute('aria-label', `Download ${release.tag} .${format}`);
          cell.append(link);
        }
        if (!cell.childElementCount) cell.textContent = '—';
      }
    }
    list.closest('.table-wrap').hidden = false;
  }
  if (list) {
    showHistory(JSON.parse(list.dataset.history));
    // Read the current update channel independently of the installer archive.
    list.closest('details').addEventListener('toggle', async () => {
      try {
        const response = await fetch('/updates/manifest.json', { cache: 'no-store' });
        if (!response.ok) return;
        const { ui, native } = await response.json();
        const versions = [];
        if (ui?.version) versions.push(`Interface v${ui.version}`);
        if (native?.version) versions.push(`Desktop app v${native.version} on supported platforms`);
        if (!versions.length) return;
        const status = document.getElementById('in-app-versions');
        status.textContent = 'Current in-app updates · ' + versions.join(' · ');
        status.hidden = false;
      } catch {
        // An unavailable manifest shouldn't prevent downloading a desktop release.
      }
    }, { once: true });
  }

  fetch('/api/installers')
    .then(response => response.ok ? response.json() : {})
    .then(installers => {
      if (list) showHistory(installers.history);
      const links = document.querySelectorAll('[data-format]');
      for (const link of links) {
        const asset = installers[link.dataset.format];
        if (!asset) continue;
        link.href = asset.url;
        if (link.dataset.label) link.textContent = link.dataset.label + ' · ' + asset.tag;
      }
      if (!list) return;
      document.getElementById('legacy-installers').hidden = !Array.from(links).some(link => {
        const match = link.pathname.match(/\/download\/v([\d.]+)\/ScriptureWorks_([\d.]+)_/);
        return match && match[1] !== match[2];
      });
    })
    .catch(() => {}); // The static page already contains the last known links.
}

if (document.querySelector('.installer-list')) {
  async function recommend() {
    const { userAgent, userAgentData, maxTouchPoints } = navigator;
    const platform = userAgentData?.platform || navigator.platform || userAgent;
    let target = 'browser';
    let label = '✓ Recommended';
    if (!/Android|iPhone|iPad|iPod|Mobile/i.test(userAgent) && !userAgentData?.mobile) {
      if (/^Win/i.test(platform) && !/Win32; x86|Windows NT [^;]+; x86/i.test(userAgent)) {
        target = 'windows';
        label = '✓ Recommended for your PC';
      } else if (/^Mac/i.test(platform) && maxTouchPoints < 2) {
        // MacIntel is also reported by Apple silicon browsers.
        const hints = await userAgentData?.getHighEntropyValues?.(['architecture']).catch(() => null);
        if (hints?.architecture === 'x86') {
          label = '✓ Recommended for your Intel Mac';
        } else {
          target = 'app-store';
          label = hints?.architecture === 'arm' ? '✓ Recommended for your Mac' : '✓ Mac detected';
        }
      }
    }
    const row = document.getElementById(target);
    if (target !== 'browser' && !location.hash) row.parentElement.prepend(row);
    row.classList.add('recommended');
    const pick = row.querySelector('.pick');
    pick.textContent = label;
    pick.hidden = false;
  }
  recommend();
}
