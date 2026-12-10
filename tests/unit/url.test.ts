import { describe, expect, it } from 'vitest'
import type { OmniboxSuggestion } from '../../src/shared/types'
import { NEW_TAB_URL, suggestionText, toUrl, translateUrl } from '../../src/shared/url'

const search = (q: string): string => `https://www.google.com/search?q=${encodeURIComponent(q)}`

describe('toUrl (omnibox input)', () => {
  it('keeps full URLs', () => {
    expect(toUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(toUrl('  http://example.com ')).toBe('http://example.com')
    expect(toUrl('about:blank')).toBe('about:blank')
    expect(toUrl('data:text/html,<p>hi</p>')).toBe('data:text/html,<p>hi</p>')
  })

  it('adds https:// to things that look like hosts', () => {
    expect(toUrl('example.com')).toBe('https://example.com')
    expect(toUrl('www.jeuxvideo.com/news')).toBe('https://www.jeuxvideo.com/news')
    expect(toUrl('example.fr:8443/x?y#z')).toBe('https://example.fr:8443/x?y#z')
  })

  it('uses http:// for localhost and IPs', () => {
    expect(toUrl('localhost:5173')).toBe('http://localhost:5173')
    expect(toUrl('192.168.1.10/admin')).toBe('http://192.168.1.10/admin')
  })

  it('searches everything else', () => {
    expect(toUrl('météo paris')).toBe(search('météo paris'))
    expect(toUrl('node.js stream')).toBe(search('node.js stream'))
    expect(toUrl('hello')).toBe(search('hello'))
  })

  it('opens the new tab page for empty input', () => {
    expect(toUrl('   ')).toBe(NEW_TAB_URL)
  })
})

describe('translateUrl', () => {
  it('opens the page through Google Translate, into French by default', () => {
    expect(translateUrl('https://example.com/a?b=1&c=2')).toBe(
      'https://translate.google.com/translate?sl=auto&tl=fr&u=https%3A%2F%2Fexample.com%2Fa%3Fb%3D1%26c%3D2'
    )
    expect(translateUrl('https://example.com/', 'en')).toContain('tl=en')
  })
})

describe('suggestionText', () => {
  const item = (kind: OmniboxSuggestion['kind'], url: string): OmniboxSuggestion => ({ kind, title: 't', url, favicon: null, emoji: null })
  it('shows a visited site or a favorite by its full address, the typed text otherwise', () => {
    expect(suggestionText(item('history', 'https://example.com/a'), 'exa')).toBe('https://example.com/a')
    expect(suggestionText(item('favorite', 'https://zak.app/'), 'za')).toBe('https://zak.app/')
    expect(suggestionText(item('search', 'https://www.google.com/search?q=exa'), 'exa')).toBe('exa')
    expect(suggestionText(item('url', 'https://exa.com/'), 'exa.com')).toBe('exa.com')
    expect(suggestionText(undefined, 'exa')).toBe('exa')
  })
})
