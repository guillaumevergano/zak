import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compareVersions, parseInline, parseNotes } from '../../src/shared/updates'

describe('compareVersions', () => {
  it('orders versions by number, not by text', () => {
    expect(compareVersions('0.3.10', '0.3.9')).toBe(1)
    expect(compareVersions('v0.3.1', '0.3.1')).toBe(0)
    expect(compareVersions('0.2.2', '0.3.0')).toBe(-1)
    expect(compareVersions('1.0', '1.0.0')).toBe(0)
  })
})

describe('parseNotes', () => {
  it('reads the notes of a release as headings, lists and a rule', () => {
    const notes = readFileSync(join(__dirname, '../../release-notes/0.3.1.md'), 'utf8')
    const blocks = parseNotes(notes)
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'heading', 'list', 'heading', 'list', 'rule', 'paragraph'])
    const improved = blocks[4]
    expect(improved?.kind === 'list' && improved.items.length).toBe(2)
  })

  it('keeps a list item that goes on over several lines in one piece', () => {
    expect(parseNotes('- **One** first\n  and more\n- Two')).toEqual([
      {
        kind: 'list',
        items: [
          [{ kind: 'bold', text: 'One' }, { kind: 'text', text: ' first and more' }],
          [{ kind: 'text', text: 'Two' }]
        ]
      }
    ])
  })

  it('makes bold, code and web links, and leaves anything else as text', () => {
    expect(parseInline('See **this**, `npm run dev` and [the site](https://hellozak.com/). <b>x</b> [js](javascript:alert(1))')).toEqual([
      { kind: 'text', text: 'See ' },
      { kind: 'bold', text: 'this' },
      { kind: 'text', text: ', ' },
      { kind: 'code', text: 'npm run dev' },
      { kind: 'text', text: ' and ' },
      { kind: 'link', text: 'the site', href: 'https://hellozak.com/' },
      { kind: 'text', text: '. <b>x</b> [js](javascript:alert(1))' }
    ])
  })
})
