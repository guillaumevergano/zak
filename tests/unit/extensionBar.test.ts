import { describe, expect, it } from 'vitest'
import { barToolOf, isImageIcon, normalizeExtensionBar, orderExtensions, shownExtensions, toolBarId } from '../../src/shared/extensionBar'
import { DEFAULT_TOOLS, enabledTools, toolActions } from '../../src/shared/tools'

const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]
const ids = (list: { id: string }[]): string[] => list.map((i) => i.id)

describe('extension bar', () => {
  it('keeps the install order without settings', () => {
    expect(ids(shownExtensions(items, { order: [], hidden: [], icons: {} }))).toEqual(['a', 'b', 'c', 'd'])
  })

  it('puts the ordered ones first, then the new ones in install order', () => {
    expect(ids(orderExtensions(items, { order: ['c', 'a'], hidden: [], icons: {} }))).toEqual(['c', 'a', 'b', 'd'])
  })

  it('ignores uninstalled ids and drops the hidden ones', () => {
    expect(ids(shownExtensions(items, { order: ['z', 'd', 'b'], hidden: ['b', 'y'], icons: {} }))).toEqual(['d', 'a', 'c'])
  })

  it('cleans what was stored', () => {
    expect(normalizeExtensionBar(undefined)).toEqual({ order: [], hidden: [], icons: {} })
    expect(normalizeExtensionBar({ order: ['a', 'a', 3 as unknown as string, ''], hidden: 'x' as unknown as string[] })).toEqual({
      order: ['a'],
      hidden: [],
      icons: {}
    })
  })

  it('keeps chosen icons only when they are an emoji or an image', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo='
    expect(
      normalizeExtensionBar({
        order: [],
        hidden: [],
        icons: { a: '🦊', b: png, c: 'https://example.com/x.png', d: 'data:text/html;base64,PGI+', e: '', f: 3 as unknown as string, g: 'x'.repeat(40) }
      }).icons
    ).toEqual({ a: '🦊', b: png })
    expect(isImageIcon(png)).toBe(true)
    expect(isImageIcon('🦊')).toBe(false)
  })

  it("gives Zak's tools an id of their own, among the extensions", () => {
    expect(toolBarId('screenshot')).toBe('zak:screenshot')
    expect(barToolOf('zak:translate')).toBeNull()
    expect(barToolOf('cjpalhdlnbpafiamejdnhcphjbkeiagm')).toBeNull()
    expect(barToolOf('zak:record')).toBe('record')
    expect(barToolOf('zak:brand')).toBe('brand')
    expect(barToolOf('zak:other')).toBeNull()
    expect(enabledTools(DEFAULT_TOOLS)).toEqual(['screenshot', 'record', 'translate', 'colors', 'resources', 'cookies'])
    expect(enabledTools({ ...DEFAULT_TOOLS, screenshot: { enabled: false } })).toEqual(['record', 'translate', 'colors', 'resources', 'cookies'])
    // « Couleurs » has two icons: the eyedropper and the brand kit; « Traduction » and « Cookies » have none.
    expect(toolActions(enabledTools(DEFAULT_TOOLS))).toEqual(['screenshot', 'record', 'colors', 'brand', 'resources'])
    // On, a tool always shows its icon: one hidden by an older version comes back.
    expect(normalizeExtensionBar({ hidden: ['zak:colors', 'one'] }).hidden).toEqual(['one'])
  })
})
