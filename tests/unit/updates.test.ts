import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  bundledNotesUpTo,
  classifyNoteSection,
  compareVersions,
  mergeReleases,
  parseInline,
  parseNotes,
  shouldShowPostUpdateNotes,
  type ReleaseNote
} from '../../src/shared/updates'

describe('compareVersions', () => {
  it('orders versions by number, not by text', () => {
    expect(compareVersions('0.3.10', '0.3.9')).toBe(1)
    expect(compareVersions('v0.3.1', '0.3.1')).toBe(0)
    expect(compareVersions('0.2.2', '0.3.0')).toBe(-1)
    expect(compareVersions('1.0', '1.0.0')).toBe(0)
  })
})

describe('shouldShowPostUpdateNotes', () => {
  it('shows the notes only after installing a newer version', () => {
    // A fresh profile has nothing to catch up on; one used before 0.4.0 has no version recorded.
    expect(shouldShowPostUpdateNotes('0.4.0', null, false)).toBe(false)
    expect(shouldShowPostUpdateNotes('0.4.0', null, true)).toBe(true)
    expect(shouldShowPostUpdateNotes('0.3.2', '0.3.2', true)).toBe(false)
    expect(shouldShowPostUpdateNotes('v0.3.2', '0.3.2', true)).toBe(false)
    expect(shouldShowPostUpdateNotes('0.3.1', '0.3.2', true)).toBe(false)
    expect(shouldShowPostUpdateNotes('0.3.2', '0.3.1', true)).toBe(true)
    expect(shouldShowPostUpdateNotes('0.4.0', '0.3.9', true)).toBe(true)
  })
})

describe('classifyNoteSection', () => {
  it('classifies feature, fix and breaking headings', () => {
    expect(classifyNoteSection('New')).toBe('features')
    expect(classifyNoteSection('Improved')).toBe('features')
    expect(classifyNoteSection('Added')).toBe('features')
    expect(classifyNoteSection('Nouveau')).toBe('features')
    expect(classifyNoteSection('Amélioration')).toBe('features')
    expect(classifyNoteSection('Bug Fixes')).toBe('fixes')
    expect(classifyNoteSection('Fixed')).toBe('fixes')
    expect(classifyNoteSection('Security Updates')).toBe('fixes')
    expect(classifyNoteSection('Sécurité')).toBe('fixes')
    expect(classifyNoteSection('Correctif')).toBe('fixes')
    expect(classifyNoteSection('Breaking Changes')).toBe('breaking')
    expect(classifyNoteSection('Deprecations')).toBe('breaking')
    expect(classifyNoteSection('Incompatible')).toBe('breaking')
    expect(classifyNoteSection('Migration notes')).toBe('breaking')
    expect(classifyNoteSection('Other')).toBe('other')
    expect(classifyNoteSection('Notes')).toBe('other')
  })

  it('matches words, not pieces of words', () => {
    expect(classifyNoteSection('Prefix handling')).toBe('other')
    expect(classifyNoteSection('News')).toBe('other')
    expect(classifyNoteSection('Renewal')).toBe('other')
    expect(classifyNoteSection('Bug Fixes')).toBe('fixes')
    expect(classifyNoteSection('Security Updates')).toBe('fixes')
    expect(classifyNoteSection('Breaking Changes')).toBe('breaking')
    expect(classifyNoteSection('What’s new')).toBe('features')
    expect(classifyNoteSection('Improvements')).toBe('features')
    expect(classifyNoteSection('Correctifs & sécurité')).toBe('fixes')
    expect(classifyNoteSection('Changements incompatibles')).toBe('breaking')
    expect(classifyNoteSection('Nouveautés')).toBe('features')
  })

  it('ignores case', () => {
    expect(classifyNoteSection('NEW')).toBe('features')
    expect(classifyNoteSection('BUG FIX')).toBe('fixes')
    expect(classifyNoteSection('BREAKING')).toBe('breaking')
  })
})

describe('mergeReleases', () => {
  const repo = 'https://github.com/guillaumevergano/zak'
  const bundled = [
    { version: '0.3.0', body: 'Bundled 0.3.0' },
    { version: '0.3.2', body: 'Bundled 0.3.2' },
    { version: '0.3.1', body: 'Bundled 0.3.1' }
  ]
  const remote: ReleaseNote = {
    version: '0.3.2',
    date: '2026-12-12T19:24:36Z',
    body: 'Remote 0.3.2',
    url: 'https://example.com/current'
  }

  it('prefers the remote release for a version, adds bundled-only ones and sorts newest first', () => {
    const merged = mergeReleases([remote, { version: '0.0.1', date: '2026-01-01T00:00:00Z', body: 'Long ago.', url: 'https://example.com/old' }], bundled, repo)
    expect(merged.map((r) => r.version)).toEqual(['0.3.2', '0.3.1', '0.3.0', '0.0.1'])
    expect(merged[0]).toEqual(remote)
    expect(merged[1]).toEqual({
      version: '0.3.1',
      date: null,
      body: 'Bundled 0.3.1',
      url: `${repo}/releases/tag/v0.3.1`
    })
    expect(merged[3]?.body).toBe('Long ago.')
  })

  it('falls back to the bundled notes when GitHub is unreachable', () => {
    const merged = mergeReleases(null, bundled, `${repo}/`)
    expect(merged.map((r) => r.version)).toEqual(['0.3.2', '0.3.1', '0.3.0'])
    expect(merged[0]).toEqual({
      version: '0.3.2',
      date: null,
      body: 'Bundled 0.3.2',
      url: `${repo}/releases/tag/v0.3.2`
    })
  })

  it('returns nothing when there is neither a remote release nor a bundled note', () => {
    expect(mergeReleases(null, [], repo)).toEqual([])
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

describe('bundledNotesUpTo', () => {
  it('drops bundled notes of versions newer than the installed one', () => {
    const bundled = [
      { version: '0.3.3', body: 'Not tagged yet' },
      { version: 'v0.3.2', body: 'Installed' },
      { version: '0.3.1', body: 'Older' }
    ]
    expect(bundledNotesUpTo(bundled, '0.3.2').map((n) => n.body)).toEqual(['Installed', 'Older'])
    expect(bundledNotesUpTo(bundled, '0.3.10')).toHaveLength(3)
    expect(bundledNotesUpTo(bundled, '0.3.0')).toEqual([])
  })
})
