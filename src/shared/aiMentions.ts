import type { TabInfo } from './types'

interface MentionTrigger {
  start: number
  end: number
  query: string
}

export function findMentionTrigger(text: string, caret: number): MentionTrigger | null {
  if (caret < 0 || caret > text.length) return null
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, caret))
  if (!match) return null
  const query = match[1]!
  const rest = /^[^\s@]*/.exec(text.slice(caret))![0]
  if (text[caret + rest.length] === '@') return null
  return { start: caret - query.length - 1, end: caret + rest.length, query }
}

export function mentionTabHost(url: string): string {
  return URL.parse(url)?.hostname ?? ''
}

export function isWebContextTab(url: string): boolean {
  const protocol = URL.parse(url)?.protocol
  return protocol === 'https:' || protocol === 'http:'
}

/** Preserve the window's order (active tab first) for matches of equal relevance. */
export function filterMentionTabs(tabs: TabInfo[], query: string, excludeIds: ReadonlySet<number>): TabInfo[] {
  const search = query.trim().toLowerCase()
  return tabs.filter((tab) => !excludeIds.has(tab.id)).flatMap((tab) => {
    const title = tab.title.toLowerCase()
    const host = mentionTabHost(tab.url).toLowerCase()
    if (!title.includes(search) && !tab.url.toLowerCase().includes(search)) return []
    const relevance = !search || title.startsWith(search) || host.startsWith(search) ? 0 : 1
    return [{ tab, rank: (isWebContextTab(tab.url) ? 0 : 2) + relevance }]
  }).sort((a, b) => a.rank - b.rank).map(({ tab }) => tab)
}

export function removeMentionTrigger(text: string, trigger: { start: number; end: number }): { text: string; caret: number } {
  const before = text.slice(0, trigger.start)
  let after = text.slice(trigger.end)
  if (before === '' || /\s$/.test(before)) after = after.replace(/^[ \t]+/, '')
  return { text: before + after, caret: before.length }
}
