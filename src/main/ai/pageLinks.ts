import type { WebContents } from 'electron'
import { AI_LINKS_MAX, type AiPageLink } from '@shared/aiActions'
import { sanitizePageText } from '@shared/ai'
import { AI_EXTRACT_TIMEOUT_MS, AI_EXTRACT_WORLD_ID, isExtractableUrl } from './pageContext'

/** The clickable elements of a page as read for one question. */
export interface PageLinks {
  /** Finds the same elements again in the page (kept there, in the assistant's isolated world). */
  token: string
  links: AiPageLink[]
}

/**
 * Lists the page's links and buttons, documents first. Folded ones (`display: none`) count: many
 * client areas fold their years. A hidden label can therefore reach the model, inside the page's
 * untrusted block; it can do nothing alone, the user sees and confirms every label.
 */
function scanScript(token: string): string {
  return `(() => {
  const DOC = /\\.(pdf|docx?|xlsx?|csv|zip|odt|ods|xml)(\\b|$)|t[ée]l[ée]charg|download|descarg|herunterlad|scaric|baixar|\\bpdf\\b|factur|invoice|rechnung|fattura|fatura|quittance|receipt|recibo|avis|relev[ée]|statement|contrat|contract|attestation|bulletin|document/i;
  const found = [];
  const seen = new Set();
  const flat = (text, max) => String(text || '').replace(/\\s+/g, ' ').trim().slice(0, max);
  const scan = (root, depth) => {
    if (depth > 4 || found.length > 3000) return;
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) scan(el.shadowRoot, depth + 1);
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        try { if (el.contentDocument && !seen.has(el.contentDocument)) { seen.add(el.contentDocument); scan(el.contentDocument, depth + 1); } } catch {}
        continue;
      }
      if (!el.matches('a[href], button, input[type="submit"], input[type="button"], input[type="image"], [role="button"], [role="link"], [onclick]')) continue;
      if (el.disabled || (!el.matches('a, button, input') && el.querySelector('a[href], button, [onclick]'))) continue;
      const image = el.querySelector('img[alt]');
      const label = flat(el.innerText || el.textContent, 160) || flat(el.value || el.getAttribute('aria-label') || el.title || el.alt || (image && image.alt), 160);
      if (!label) continue;
      let href = '';
      let ext = '';
      if (el.tagName === 'A') {
        if (/^(mailto|tel|sms):/i.test(el.href)) continue;
        try {
          const url = new URL(el.href);
          const here = el.ownerDocument.location;
          const fragment = url.href.split('#')[0] === here.href.split('#')[0] && el.getAttribute('href').includes('#');
          if (/^https?:$/.test(url.protocol) && !fragment) href = url.href;
          ext = (/\\.([a-z0-9]{2,5})$/i.exec(el.getAttribute('download') || (href ? url.pathname : '')) || [])[1] || '';
        } catch {}
      }
      const row = el.closest('tr, li, article, [role="row"], [role="listitem"]');
      const around = row ? flat([...row.childNodes].map((node) => node.textContent).join(' '), 201) : '';
      const context = around.length <= 200 && around !== label ? around : '';
      found.push({ el, label, context, href, ext: ext.toLowerCase(), collapsed: el.getClientRects().length === 0 });
    }
  };
  scan(document, 0);
  const isDoc = (item) => DOC.test(item.label + ' ' + item.context + ' .' + item.ext);
  const kept = [...found.filter(isDoc), ...found.filter((item) => !isDoc(item))].slice(0, ${AI_LINKS_MAX});
  const lists = globalThis.__zakLinks || (globalThis.__zakLinks = new Map());
  lists.set(${JSON.stringify(token)}, kept.map((item) => item.el));
  while (lists.size > 8) lists.delete(lists.keys().next().value);
  return kept.map(({ el, ...item }) => item);
})()`
}

const str = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '')

export async function readPageLinks(wc: WebContents): Promise<PageLinks | null> {
  if (wc.isDestroyed() || !isExtractableUrl(wc.getURL())) return null
  const token = crypto.randomUUID()
  let timer: ReturnType<typeof setTimeout> | undefined
  const raw: unknown = await Promise.race([
    wc.executeJavaScriptInIsolatedWorld(AI_EXTRACT_WORLD_ID, [{ code: scanScript(token) }], false).catch(() => null),
    new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), AI_EXTRACT_TIMEOUT_MS)))
  ])
  clearTimeout(timer)
  if (!Array.isArray(raw) || raw.length === 0) return null
  const links = raw.slice(0, AI_LINKS_MAX).map((item: Record<string, unknown>): AiPageLink => {
    const href = str(item['href'], 8_000)
    return {
      label: sanitizePageText(str(item['label'], 160)),
      context: sanitizePageText(str(item['context'], 200)),
      href: isExtractableUrl(href) ? href : '',
      ext: /^[a-z0-9]{2,5}$/.test(str(item['ext'], 5)) ? str(item['ext'], 5) : '',
      collapsed: item['collapsed'] === true
    }
  })
  return { token, links }
}

/** Clicks an element listed earlier, as the user would. false: the page has changed since. */
export async function clickPageLink(wc: WebContents, token: string, index: number): Promise<boolean> {
  const code = `(() => {
  const el = globalThis.__zakLinks?.get(${JSON.stringify(token)})?.[${Math.floor(index)}];
  if (!el || !el.isConnected) return false;
  el.click();
  return true;
})()`
  return (await wc.executeJavaScriptInIsolatedWorld(AI_EXTRACT_WORLD_ID, [{ code }], true)) === true
}
