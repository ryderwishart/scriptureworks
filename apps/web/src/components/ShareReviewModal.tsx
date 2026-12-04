import { Show, createSignal } from 'solid-js';
import {
  Check,
  Code2,
  Copy,
  ExternalLink,
  Heart,
  Mail,
  MessageCircle,
  Share2,
  Star,
  X,
} from 'lucide-solid';
import { ModalDialog } from './ModalDialog';
import { isTauriDesktop } from '../worker/client';

export const SITE_URL = 'https://scriptureworks.app';
export const WEB_APP_URL = 'https://scriptureworks.app/app/';
export const CREATOR_URL = 'https://ryderwishart.com';
export const GITHUB_URL = 'https://github.com/ryderwishart/scriptureworks';
export const APP_STORE_REVIEW_URL = 'https://scriptureworks.app/download/#review';

const SHARE_STORAGE_KEY = 'sw-community-nudge-v1';
const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

interface NudgeState {
  sessionDays: string[];
  studyActions: number;
  lastPromptedAt: number;
  dismissedForever: boolean;
  sharedOrReviewed: boolean;
}

function readNudgeState(): NudgeState {
  const fallback: NudgeState = {
    sessionDays: [],
    studyActions: 0,
    lastPromptedAt: 0,
    dismissedForever: false,
    sharedOrReviewed: false,
  };
  try {
    const raw = localStorage.getItem(SHARE_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<NudgeState>;
    return {
      sessionDays: Array.isArray(parsed.sessionDays) ? parsed.sessionDays.slice(-30) : [],
      studyActions: typeof parsed.studyActions === 'number' ? parsed.studyActions : 0,
      lastPromptedAt: typeof parsed.lastPromptedAt === 'number' ? parsed.lastPromptedAt : 0,
      dismissedForever: Boolean(parsed.dismissedForever),
      sharedOrReviewed: Boolean(parsed.sharedOrReviewed),
    };
  } catch {
    return fallback;
  }
}

function writeNudgeState(next: NudgeState): void {
  try {
    localStorage.setItem(SHARE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore private-mode storage errors
  }
}

export function recordStudySession(): boolean {
  const st = readNudgeState();
  const today = new Date().toISOString().slice(0, 10);
  if (!st.sessionDays.includes(today)) {
    st.sessionDays.push(today);
    writeNudgeState(st);
  }
  return isNudgeDue(st);
}

export function recordStudyAction(): boolean {
  const st = readNudgeState();
  st.studyActions += 1;
  writeNudgeState(st);
  return isNudgeDue(st);
}

export function isNudgeDue(st: NudgeState = readNudgeState()): boolean {
  if (st.dismissedForever) return false;
  const now = Date.now();
  if (st.lastPromptedAt > 0 && now - st.lastPromptedAt < FOURTEEN_DAYS_MS) {
    return false;
  }
  return st.sessionDays.length >= 3 || st.studyActions >= 8;
}

export function snoozeReviewNudge(): void {
  const st = readNudgeState();
  st.lastPromptedAt = Date.now();
  writeNudgeState(st);
}

export function dismissReviewNudgeForever(): void {
  const st = readNudgeState();
  st.dismissedForever = true;
  st.lastPromptedAt = Date.now();
  writeNudgeState(st);
}

export function markSharedOrReviewed(): void {
  const st = readNudgeState();
  st.sharedOrReviewed = true;
  st.lastPromptedAt = Date.now();
  writeNudgeState(st);
}

async function openExternal(url: string): Promise<void> {
  if (isTauriDesktop()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('open_external_url', { url });
      return;
    } catch {
      // Fallback below
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const prev = document.activeElement as HTMLElement | null;
    const field = document.createElement('textarea');
    field.value = text;
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      prev?.focus({ preventScroll: true });
    }
  }
}

const SHARE_TITLE = 'ScriptureWorks — Free, Offline Original-Language Bible Exegesis Workbench';
const SHARE_TEXT =
  'Remember BibleWorks? Check out ScriptureWorks — a 100% free, open-source, offline-friendly Greek, Hebrew & LXX Bible exegesis app for Mac, Windows & the web.';
const IG_CAPTION =
  'Remember BibleWorks? 📖✨ ScriptureWorks is a 100% free, offline-friendly Greek & Hebrew Bible exegesis workbench for pastors, students, and serious Scripture study. No subscriptions, MIT open source → https://scriptureworks.app';

export function buildShareLinks() {
  const encodedUrl = encodeURIComponent(SITE_URL);
  const encodedText = encodeURIComponent(SHARE_TEXT);
  const encodedFull = encodeURIComponent(`${SHARE_TEXT} ${SITE_URL}`);
  const encodedSubject = encodeURIComponent(SHARE_TITLE);
  const encodedBody = encodeURIComponent(
    `Hey,\n\nWanted to share ScriptureWorks with you — it's a completely free, offline-friendly Bible exegesis workbench inspired by BibleWorks (Greek NT, Hebrew OT, LXX, BDB, LSJ, UBS lexicons, syntax trees, Church Fathers, and TSK cross-references).\n\nTry it free on the web or download for macOS & Windows:\n${SITE_URL}\n`
  );
  return {
    x: `https://x.com/intent/tweet?text=${encodedText}&url=${encodedUrl}`,
    linkedin: `https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}`,
    whatsapp: `https://wa.me/?text=${encodedFull}`,
    email: `mailto:?subject=${encodedSubject}&body=${encodedBody}`,
  };
}

interface ShareReviewModalProps {
  open: boolean;
  onClose: () => void;
}

export function ShareReviewModal(props: ShareReviewModalProps) {
  const [statusMsg, setStatusMsg] = createSignal('');
  const [copiedId, setCopiedId] = createSignal<string | null>(null);
  let lastAnnouncement = '';
  let resetTimer: number | undefined;

  const links = buildShareLinks();
  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  function announce(id: string, message: string) {
    clearTimeout(resetTimer);
    setCopiedId(id);
    const next = message === lastAnnouncement ? `${message}\u00A0` : message;
    lastAnnouncement = next;
    setStatusMsg(next);
    resetTimer = window.setTimeout(() => {
      setCopiedId(null);
      setStatusMsg('');
    }, 2600);
  }

  async function handleCopyLink() {
    const ok = await copyTextSafe(SITE_URL);
    markSharedOrReviewed();
    announce('link', ok ? 'Copied scriptureworks.app link' : 'Copy failed — select URL manually');
  }

  async function handleInstagramShare() {
    const ok = await copyTextSafe(IG_CAPTION);
    markSharedOrReviewed();
    announce(
      'instagram',
      ok ? 'Copied Instagram caption + link — paste into your Story or post!' : 'Copy failed'
    );
  }

  async function handleNativeShare() {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: SHARE_TITLE,
        text: SHARE_TEXT,
        url: SITE_URL,
      });
      markSharedOrReviewed();
      announce('native', 'Thanks for sharing ScriptureWorks!');
    } catch {
      // User cancelled share sheet
    }
  }

  function handleOutbound(url: string, label: string) {
    markSharedOrReviewed();
    void openExternal(url);
    announce(label, `Opened ${label}`);
  }

  return (
    <ModalDialog
      open={props.open}
      title="Share & Support ScriptureWorks"
      subtitle="100% free, open-source (MIT), and offline-friendly — help fellow pastors & students discover it."
      onClose={props.onClose}
    >
      <div class="share-modal-body">
        <div class="share-story-card">
          <div class="share-story-head">
            <Heart size={15} class="share-heart-icon" />
            <strong>A free gift for serious Scripture study</strong>
          </div>
          <p class="share-story-copy">
            ScriptureWorks is an independent tribute to <strong>BibleWorks</strong> — no subscriptions,
            no paywalls, no accounts, and 19 original-language packs offline. Leaving a quick review
            or sharing the website is the best way to help pastors, seminary students, and translators
            find it.
          </p>
          <div class="share-primary-actions">
            <button
              type="button"
              class="btn btn-primary"
              onClick={() => handleOutbound(APP_STORE_REVIEW_URL, 'App Store')}
            >
              <Star size={14} /> Review on the App Store
              <ExternalLink size={12} />
            </button>
            <button
              type="button"
              class="btn"
              onClick={() => handleOutbound(GITHUB_URL, 'GitHub')}
            >
              <Code2 size={14} /> Star on GitHub (MIT)
              <ExternalLink size={12} />
            </button>
            <Show when={canNativeShare}>
              <button type="button" class="btn" onClick={() => void handleNativeShare()}>
                <Share2 size={14} /> System Share…
              </button>
            </Show>
          </div>
        </div>

        <div class="share-section-label">Share scriptureworks.app with others</div>
        <div class="share-grid">
          <button
            type="button"
            class="share-tile"
            onClick={() => handleOutbound(links.x, 'X (Twitter)')}
          >
            <span class="share-tile-badge">𝕏</span>
            <span class="share-tile-meta">
              <strong>Share on X</strong>
              <small>Post to Bible &amp; theology feeds</small>
            </span>
          </button>

          <button
            type="button"
            class="share-tile"
            onClick={() => handleOutbound(links.linkedin, 'LinkedIn')}
          >
            <span class="share-tile-badge" aria-hidden="true">in</span>
            <span class="share-tile-meta">
              <strong>Share on LinkedIn</strong>
              <small>Pastors, professors &amp; linguists</small>
            </span>
          </button>

          <button
            type="button"
            class="share-tile"
            onClick={() => void handleInstagramShare()}
          >
            <span class="share-tile-badge" aria-hidden="true">IG</span>
            <span class="share-tile-meta">
              <strong>{copiedId() === 'instagram' ? 'Copied for Instagram!' : 'Instagram Story / Bio'}</strong>
              <small>Copies caption + scriptureworks.app</small>
            </span>
          </button>

          <button
            type="button"
            class="share-tile"
            onClick={() => handleOutbound(links.facebook, 'Facebook')}
          >
            <span class="share-tile-badge">f</span>
            <span class="share-tile-meta">
              <strong>Share on Facebook</strong>
              <small>Church &amp; seminary study groups</small>
            </span>
          </button>

          <button
            type="button"
            class="share-tile"
            onClick={() => handleOutbound(links.whatsapp, 'WhatsApp')}
          >
            <span class="share-tile-badge"><MessageCircle size={15} /></span>
            <span class="share-tile-meta">
              <strong>Send on WhatsApp</strong>
              <small>Share with study partners</small>
            </span>
          </button>

          <button
            type="button"
            class="share-tile"
            onClick={() => handleOutbound(links.email, 'Email')}
          >
            <span class="share-tile-badge"><Mail size={15} /></span>
            <span class="share-tile-meta">
              <strong>Send via Email</strong>
              <small>Pre-filled note with link</small>
            </span>
          </button>
        </div>

        <div class="share-copy-row">
          <code class="share-url-code" id="sw-share-url">{SITE_URL}</code>
          <button
            type="button"
            class="btn"
            onClick={() => void handleCopyLink()}
          >
            {copiedId() === 'link' ? <Check size={13} /> : <Copy size={13} />}
            {copiedId() === 'link' ? 'Copied' : 'Copy Link'}
          </button>
        </div>

        <div class="share-live-status" role="status" aria-live="polite">
          {statusMsg()}
        </div>

        <div class="share-footer">
          <span>
            Created by{' '}
            <button
              type="button"
              class="share-inline-link"
              onClick={() => handleOutbound(CREATOR_URL, 'ryderwishart.com')}
            >
              Ryder Wishart
            </button>
            {' · '}
            <button
              type="button"
              class="share-inline-link"
              onClick={() => handleOutbound(SITE_URL, 'scriptureworks.app')}
            >
              scriptureworks.app
            </button>
          </span>
          <span>MIT Open Source</span>
        </div>
      </div>
    </ModalDialog>
  );
}

interface ReviewNudgeBannerProps {
  visible: boolean;
  onOpenShare: () => void;
  onSnooze: () => void;
  onDismissForever: () => void;
}

export function ReviewNudgeBanner(props: ReviewNudgeBannerProps) {
  return (
    <Show when={props.visible}>
      <aside class="review-nudge-card" aria-label="Share or review ScriptureWorks">
        <div class="review-nudge-head">
          <span class="review-nudge-title">
            <Star size={13} /> Finding ScriptureWorks helpful?
          </span>
          <button
            type="button"
            class="btn btn-xs btn-ghost"
            aria-label="Remind me later"
            onClick={props.onSnooze}
          >
            <X size={12} />
          </button>
        </div>
        <p class="review-nudge-copy">
          ScriptureWorks is 100% free &amp; open source. Leave a quick App Store review or share{' '}
          <strong>scriptureworks.app</strong> with someone studying Greek or Hebrew.
        </p>
        <div class="review-nudge-actions">
          <button type="button" class="btn btn-xs btn-primary" onClick={props.onOpenShare}>
            <Share2 size={11} /> Review / Share
          </button>
          <button type="button" class="btn btn-xs" onClick={props.onSnooze}>
            Maybe later
          </button>
          <button type="button" class="btn btn-xs btn-ghost" onClick={props.onDismissForever}>
            Don’t ask again
          </button>
        </div>
      </aside>
    </Show>
  );
}
