import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ dialog: {}, app: {}, shell: {} }))

import { documentNames, formatPageLinks, parseDownloadBlock, safeFileName, visibleAnswer, type AiPageLink } from '../../src/shared/aiActions'
import { dispositionName, documentExtension } from '../../src/main/ai/PageDownloader'
import { ZipWriter } from '../../src/main/ai/zip'

const block = (json: unknown): string => `Voici.\n\n\`\`\`zak-download\n${JSON.stringify(json)}\n\`\`\``
const link = (label: string, context = ''): AiPageLink => ({ label, context, href: '', ext: '', collapsed: false })

describe('the assistant’s download block', () => {
  it('is never shown, even while it is being written', () => {
    expect(visibleAnswer(block({ tab: 1 }))).toBe('Voici.')
    expect(visibleAnswer('Voici.\n\n```zak-down')).toBe('Voici.')
    expect(visibleAnswer('Voici.\n\n```zak-download\n{"tab": 1, "it')).toBe('Voici.')
    // An ordinary code block stays.
    expect(visibleAnswer('```js\nlet a\n```')).toBe('```js\nlet a\n```')
    expect(visibleAnswer('```zsh\nls')).toBe('```zsh\nls')
  })

  it('expands ranges, without duplicates', () => {
    expect(parseDownloadBlock(block({ tab: 4, items: ['L1-L3', 'L3', 'L5'], zip: true, name: 'Avis / 2026' }), new Map([[4, 5]]))).toEqual({
      tabId: 4, items: [0, 1, 2, 4], zip: true, name: 'Avis - 2026'
    })
    expect(parseDownloadBlock('Rien à faire.', new Map([[4, 5]]))).toBeNull()
  })

  it('refuses what Zak never listed', () => {
    const listed = new Map([[4, 5]])
    for (const bad of [{ tab: 9, items: ['L1'] }, { tab: 4, items: ['L6'] }, { tab: 4, items: ['L0'] }, { tab: 4, items: [] }, { tab: 4, items: ['https://evil.test/'] }, { tab: 4 }, null]) {
      expect(parseDownloadBlock(block(bad), listed)).toBe('invalid')
    }
    expect(parseDownloadBlock(block({ tab: 1, items: ['L1-L101'] }), new Map([[1, 300]]))).toBe('invalid')
  })

  it('numbers the elements that fit', () => {
    const { text, count } = formatPageLinks([link('Avis'), link('Télécharger', 'Facture mai'), link('x'.repeat(100))], 60, (s) => s)
    expect(text).toBe('L1 | Avis\nL2 | Télécharger | row: Facture mai')
    expect(count).toBe(2)
  })
})

describe('file names', () => {
  it('come from the page’s labels', () => {
    expect(safeFileName('Avis d\'échéance / Quittance du 01/12/2026')).toBe('Avis d\'échéance - Quittance du 01-12-2026')
    expect(safeFileName('../../.zshrc')).not.toMatch(/^\.|\//)
    expect(documentNames([link('PDF', 'Mai PDF'), link('PDF', 'Juin PDF'), link('Contrat', 'Autre')])).toEqual(['Mai', 'Juin', 'Contrat'])
  })

  it('only keep the extension of a document', () => {
    expect(documentExtension(['document.pdf'], 'application/octet-stream')).toBe('pdf')
    expect(documentExtension([''], 'application/pdf; charset=x')).toBe('pdf')
    expect(documentExtension(['setup.exe'], 'application/octet-stream')).toBeNull()
    expect(documentExtension(['/Works/document.php'], 'text/html')).toBeNull()
    expect(dispositionName('inline; filename=document.pdf')).toBe('document.pdf')
    expect(dispositionName("attachment; filename=\"x.pdf\"; filename*=UTF-8''Relev%C3%A9.pdf")).toBe('Relevé.pdf')
  })
})

describe('ZipWriter', () => {
  it.skipIf(process.platform === 'win32')('writes an archive other tools read', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'zak-zip-')), 'a.zip')
    const zip = await ZipWriter.create(path)
    await zip.add('Échéance.txt', Buffer.from('bonjour '.repeat(500)))
    await zip.add('b.bin', Buffer.from([1, 2, 3]))
    await zip.finish()
    expect(execFileSync('unzip', ['-t', path], { encoding: 'utf8' })).toContain('No errors detected')
    expect(readFileSync(path).includes(Buffer.from('Échéance.txt', 'utf8'))).toBe(true)
    // An accented name comes out as it went in.
    const out = mkdtempSync(join(tmpdir(), 'zak-unzip-'))
    execFileSync('unzip', ['-q', path, '-d', out])
    expect(readdirSync(out).map((name) => name.normalize('NFC')).sort()).toEqual(['b.bin', 'Échéance.txt'])
  })
})
