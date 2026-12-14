import { NEW_TAB_URL, toUrl, type SearchEngine } from '@shared/url'

/**
 * Addresses an agent may hand Zak (open_tab, add_favorite): web pages only. A script, a local file
 * or an inline document (javascript:, file:, data:, vbscript:…) is refused, not turned into a search,
 * so the agent learns why.
 */
const REFUSED_SCHEME = /^\s*(javascript|vbscript|file|data|blob|about|chrome|chrome-extension|devtools|view-source|zak):/i

const isWeb = (url: string): boolean => {
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

const refuse = (input: string): Error => new Error(`Only http(s) addresses or search terms are accepted: ${input.slice(0, 80)}`)

/** open_tab: an http(s) address or a search (empty: the new tab page). Throws for anything else. */
export function mcpTabUrl(input: string, engine: SearchEngine): string {
  if (REFUSED_SCHEME.test(input)) throw refuse(input)
  const url = toUrl(input, engine)
  if (url === NEW_TAB_URL || isWeb(url)) return url
  throw refuse(input)
}

/** add_favorite: an http(s) address (`https://` added when there is none). Throws for anything else. */
export function mcpFavoriteUrl(input: string): string {
  const text = input.trim()
  if (REFUSED_SCHEME.test(text)) throw refuse(input)
  const href = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`
  if (!isWeb(href)) throw refuse(input)
  return href
}
