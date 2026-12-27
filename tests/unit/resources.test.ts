import { beforeEach, describe, expect, it } from 'vitest'
import { openMemoryDatabase } from '../../src/main/store/db'
import { ResourcesStore } from '../../src/main/store/resources'
import { cleanCapture, sanitizeMarkdown } from '../../src/main/tools/resourceScript'
import { parseMarkdown } from '../../src/shared/markdown'
import { excerptOf, kindOf, normalizeTags, resourceFileName, resourceMarkdown, resourceUrl, withImages } from '../../src/shared/resources'

describe('resources', () => {
  it('knows an address whatever is hung on it', () => {
    expect(resourceUrl('https://Exemple.fr/a?utm_source=x&id=3&fbclid=9#:~:text=mot')).toBe('https://exemple.fr/a?id=3')
    expect(resourceUrl('https://twitter.com/zak/status/123?s=20')).toBe('https://x.com/zak/status/123')
    expect(resourceUrl('https://x.com/zak/status/123/photo/1')).toBe('https://x.com/zak/status/123')
    expect(resourceUrl('https://exemple.fr/#/route')).toBe('https://exemple.fr/#/route')
    for (const bad of ['zak://settings', 'file:///etc/passwd', 'javascript:alert(1)', 'https://me:secret@exemple.fr/', 'pas une adresse']) expect(resourceUrl(bad)).toBeNull()
  })

  it('tells posts and repositories from pages', () => {
    expect(kindOf('https://x.com/zak/status/123')).toBe('tweet')
    expect(kindOf('https://x.com/zak')).toBe('page')
    expect(kindOf('https://github.com/electron/electron')).toBe('repo')
    expect(kindOf('https://github.com/electron/electron/issues/1')).toBe('page')
    expect(kindOf('https://github.com/settings/profile')).toBe('page')
    expect(kindOf('https://notgithub.com/a/b')).toBe('page')
  })

  it('keeps tags tidy', () => {
    expect(normalizeTags(['#Design', ' design ', 'À  lire', '', 3])).toEqual(['à lire', 'design'])
    expect(normalizeTags('b, a,,b')).toEqual(['a', 'b'])
    expect(normalizeTags(null)).toEqual([])
  })

  it('cleans what a page answers, code indentation and emojis kept', () => {
    expect(cleanCapture('no')).toBeNull()
    expect(sanitizeMarkdown('a\u200Bb\u202Ec\r\n    code 👩\u200D💻')).toBe('abc\n    code 👩\u200D💻')
    expect(cleanCapture({ title: ' A\n b ', content: 'x', images: ['javascript:1', 'https://a.fr/i.png'], topics: [1, 't'] })).toEqual({
      title: 'A b',
      author: '',
      content: 'x',
      images: ['https://a.fr/i.png'],
      topics: ['t']
    })
  })

  it('only draws the pictures it keeps', () => {
    expect(parseMarkdown('![chat](zak-image:2)')).toEqual([{ type: 'paragraph', content: [{ type: 'image', n: 2, alt: 'chat' }] }])
    expect(parseMarkdown('![chat](https://a.fr/i.png)')).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: '![chat](https://a.fr/i.png)' }] }])
    // A footnote's link, as the reader writes it.
    expect(parseMarkdown('[\\[1\\]](https://a.fr/#n1)')).toEqual([{ type: 'paragraph', content: [{ type: 'link', href: 'https://a.fr/#n1', children: [{ type: 'text', text: '[1]' }] }] }])
    expect(withImages('![a](zak-image:0) ![b](zak-image:1)', (n) => (n === 0 ? 'https://a.fr/0.png' : null))).toBe('![a](https://a.fr/0.png) b')
  })

  it('names files and sums up', () => {
    expect(resourceFileName('Un été / à moi !')).toBe('un-ete-a-moi.md')
    expect(resourceFileName('🦊')).toBe('ressource.md')
    expect(excerptOf('## Titre\n\nDu **texte** et [un lien](https://a.fr).')).toBe('Titre Du texte et un lien.')
  })
})

describe('resources store', () => {
  let store: ResourcesStore
  beforeEach(() => {
    store = new ResourcesStore(openMemoryDatabase())
  })

  it('keeps one resource per address, finds it by words, tags and kind', () => {
    const post = store.add({ url: 'https://x.com/zak/status/1', title: 'Un post', tags: ['Design'] })
    store.add({ url: 'https://github.com/a/b', title: 'a/b', tags: ['design', 'code'], note: 'pour le projet Lumière' })
    expect(() => store.add({ url: 'https://x.com/zak/status/1', title: 'again' })).toThrow()
    expect(store.list().map((r) => r.title)).toEqual(['a/b', 'Un post'])
    expect(store.list({ query: 'lumiere projet' }).map((r) => r.title)).toEqual(['a/b'])
    expect(store.list({ tags: ['design', 'code'] })).toHaveLength(1)
    expect(store.list({ kind: 'tweet' }).map((r) => r.id)).toEqual([post.id])
    expect(store.tags()).toEqual([{ name: 'design', count: 2 }, { name: 'code', count: 1 }])
    expect(store.update(post.id, { tags: [] })?.tags).toEqual([])
    expect(store.update('nope', { note: 'x' })).toBeNull()
  })

  it('keeps the copy and its pictures, which go with it', () => {
    const { id } = store.add({ url: 'https://a.fr/', title: 'A', note: 'ma note', tags: ['x'] })
    expect(store.get(id)!.captured).toBe(false)
    store.setCopy(id, { title: 'A "fr"', author: 'Alix', content: 'Texte ![i](zak-image:0)', images: [{ n: 0, src: 'https://a.fr/i.png', mime: 'image/png', data: Buffer.from('png') }] })
    const resource = store.get(id)!
    expect(resource.captured).toBe(true)
    const markdown = resourceMarkdown(resource)
    expect(markdown).toContain('title: "A \\"fr\\""')
    expect(markdown).toContain(`zak: "zak://resources/#r=${id}"`)
    expect(markdown).toContain('> ma note')
    expect(markdown).toContain('![i](https://a.fr/i.png)')

    // Online: its link, and its pictures from the copy.
    store.setShared(id, 'abc', 'https://hellozak.com/r/abc')
    expect(resourceMarkdown(store.get(id)!)).toContain('![i](https://hellozak.com/r/abc/0)')
    store.remove(id)
    expect(store.get(id)).toBeNull()
    expect(store.images(id)).toEqual([])
  })
})
