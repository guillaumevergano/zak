import type { WebContents } from 'electron'
import { sanitizePageText, type AiPromptTab, type AiTabContextRef } from '@shared/ai'
import type { TabId } from '@shared/types'

/** Isolated world of the assistant's page reader (the page's own scripts never see it). */
export const AI_EXTRACT_WORLD_ID = 2005
/** A frozen or very slow tab must not hold up a question about several tabs. */
export const AI_EXTRACT_TIMEOUT_MS = 3_000
/** Characters read from a page at most, before its share of the prompt is cut. */
export const AI_EXTRACT_MAX_CHARS = 60_000

/** What the page reader returns. */
export interface ExtractedPage {
  title: string
  url: string
  description: string
  selection: string
  text: string
  /** The page had more text than was read. */
  truncated: boolean
}

/** Only web pages are read: never zak://passwords, zak://settings, about:blank, file:… */
export function isExtractableUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Runs in the page's isolated world: the visible text of the main content. Hidden elements
 * (display/visibility/opacity/font-size tricks, aria-hidden) are skipped, so text the user cannot
 * see, where prompt injections like to hide, is not sent.
 */
export function extractScript(maxChars: number): string {
  return `(() => {
  const MAX = ${Math.max(1_000, Math.floor(maxChars))};
  const MAX_ELEMENTS = 25000;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'OBJECT', 'EMBED', 'CANVAS', 'VIDEO', 'AUDIO', 'HEAD', 'META', 'LINK', 'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON']);
  const hidden = (el, s) =>
    el.hidden || el.getAttribute('aria-hidden') === 'true' ||
    s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || s.opacity === '0' || s.fontSize === '0px';
  const read = (root) => {
    const out = [];
    let length = 0;
    let elements = 0;
    let truncated = false;
    const push = (text) => {
      if (length >= MAX) { truncated = true; return; }
      out.push(text);
      length += text.length;
    };
    const walk = (node) => {
      if (length >= MAX || truncated) { truncated = true; return; }
      if (node.nodeType === 3) {
        const text = node.nodeValue.replace(/\\s+/g, ' ');
        if (text.trim() !== '') push(text);
        return;
      }
      if (node.nodeType !== 1) return;
      if (++elements > MAX_ELEMENTS) { truncated = true; return; }
      const el = node;
      if (SKIP.has(el.tagName.toUpperCase())) return;
      const style = getComputedStyle(el);
      if (hidden(el, style)) return;
      const display = style.display;
      const block = !display.startsWith('inline') && display !== 'contents';
      if (block) push('\\n');
      if (el.tagName === 'BR') push('\\n');
      for (const child of el.childNodes) walk(child);
      if (block) push('\\n');
    };
    walk(root);
    return { text: out.join('').slice(0, MAX), truncated };
  };
  const meta = (selector) => (document.querySelector(selector)?.getAttribute('content') || '').slice(0, 1000);
  const candidates = [document.querySelector('article'), document.querySelector('main, [role="main"]')].filter(Boolean);
  let result = null;
  for (const root of candidates) {
    const r = read(root);
    if (r.text.trim().length >= 200) { result = r; break; }
  }
  if (!result) result = document.body ? read(document.body) : { text: '', truncated: false };
  let selection = '';
  try { selection = String(window.getSelection() || '').slice(0, 10000); } catch {}
  return {
    title: String(document.title || '').slice(0, 1000),
    url: String(location.href),
    description: meta('meta[name="description"]') || meta('meta[property="og:description"]'),
    selection,
    text: result.text,
    truncated: result.truncated
  };
})()`
}

const str = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '')

/** The page's answer, checked: a page's script could have changed what the isolated world returns. */
function clean(raw: unknown, maxChars: number): ExtractedPage | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  return {
    title: sanitizePageText(str(r['title'], 1_000)),
    url: str(r['url'], 4_000),
    description: sanitizePageText(str(r['description'], 1_000)),
    selection: sanitizePageText(str(r['selection'], 10_000)),
    text: sanitizePageText(str(r['text'], maxChars)),
    truncated: r['truncated'] === true
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T | null> {
  return new Promise((resolve) => {
    const done = (value: T | null): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve(value)
    }
    const onAbort = (): void => done(null)
    const timer = setTimeout(() => done(null), ms)
    signal?.addEventListener('abort', onAbort, { once: true })
    promise.then(done, () => done(null))
  })
}

/** The host name of a URL, or '' when it has none. */
export const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** A tab read for a question: its reference as the conversation keeps it, and its text for the prompt. */
export async function extractTabContent(
  wc: WebContents,
  tabId: TabId,
  info: { title: string; url: string; favicon: string | null },
  options: { timeoutMs?: number; maxChars?: number; signal?: AbortSignal } = {}
): Promise<AiPromptTab> {
  const maxChars = options.maxChars ?? AI_EXTRACT_MAX_CHARS
  const ref: AiTabContextRef = { tabId, title: info.title, url: info.url, host: hostOf(info.url), favicon: info.favicon, charCount: 0, truncated: false }
  const blocked = (): AiPromptTab => ({ ref: { ...ref, blocked: true }, text: '' })
  if (wc.isDestroyed() || !isExtractableUrl(wc.getURL())) return blocked()
  const raw = await withTimeout(
    wc.executeJavaScriptInIsolatedWorld(AI_EXTRACT_WORLD_ID, [{ code: extractScript(maxChars) }], false),
    options.timeoutMs ?? AI_EXTRACT_TIMEOUT_MS,
    options.signal
  )
  const page = clean(raw, maxChars)
  // Navigated away meanwhile (to a zak:// page, say): nothing read counts.
  if (!page || wc.isDestroyed() || !isExtractableUrl(wc.getURL())) return blocked()
  const url = isExtractableUrl(page.url) ? page.url : info.url
  return {
    ref: { ...ref, title: page.title || info.title, url, host: hostOf(url), charCount: page.text.length, truncated: page.truncated },
    text: page.text,
    description: page.description,
    selection: page.selection
  }
}
