import { createContext, Fragment, memo, useContext, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { t } from '@shared/i18n'
import { parseMarkdown, type MarkdownBlock, type MarkdownInline } from '@shared/markdown'
import { ToolIcon } from '../../tools/icons'

export function CopyButton({ value, label }: { value: string; label: string }): JSX.Element {
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const done = copied === value

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-cream-sub transition-colors hover:bg-cream hover:text-cream-ink"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(value)
          setFailed(false)
        } catch {
          setFailed(true)
        }
      }}
    >
      <ToolIcon name={done ? 'check' : 'copy'} size={13} />
      <span role="status">{failed ? t('Échec de la copie') : done ? t('Copié') : t('Copier')}</span>
    </button>
  )
}

/** The pictures of a resource's copy (zak://resources), by number. None in the assistant. */
export const MarkdownImages = createContext<Record<number, string>>({})

function MarkdownImage({ n, alt }: { n: number; alt: string }): JSX.Element {
  const src = useContext(MarkdownImages)[n]
  return src ? <img src={src} alt={alt} className="my-1 max-h-[480px] max-w-full rounded-lg border border-cream-edge" /> : <>{alt}</>
}

function MarkdownLink({ href, children }: { href: string; children: ReactNode }): JSX.Element {
  const open = (event: MouseEvent<HTMLAnchorElement>): void => {
    // An internal page has no `window.zak`: the link opens in a new tab by itself.
    if (!window.zak) return
    event.preventDefault()
    void window.zak.invoke('tabs:create', href)
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      title={href}
      onClick={open}
      onAuxClick={(event) => { if (event.button === 1) open(event) }}
      className="rounded-sm font-medium text-iris-text underline underline-offset-2 hover:decoration-2"
    >
      {children}
    </a>
  )
}

function inline(nodes: MarkdownInline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text': return <Fragment key={index}>{node.text}</Fragment>
      case 'code': return <code key={index} className="rounded bg-field px-1 font-mono text-[0.88em]">{node.text}</code>
      case 'bold': return <strong key={index}>{inline(node.children)}</strong>
      case 'italic': return <em key={index}>{inline(node.children)}</em>
      case 'strike': return <del key={index}>{inline(node.children)}</del>
      case 'image': return <MarkdownImage key={index} n={node.n} alt={node.alt} />
      case 'link': return <MarkdownLink key={index} href={node.href}>{inline(node.children)}</MarkdownLink>
    }
  })
}

const HEADINGS = ['h3', 'h4', 'h5', 'h6'] as const

function Block({ block }: { block: MarkdownBlock }): JSX.Element {
  switch (block.type) {
    case 'heading': {
      const Heading = HEADINGS[block.level - 1]!
      return <Heading className={block.level <= 2 ? 'mt-4 text-[1.15em] leading-tight font-bold' : 'mt-3 font-bold'}>{inline(block.content)}</Heading>
    }
    case 'paragraph':
      return <p className="whitespace-pre-line">{inline(block.content)}</p>
    case 'code':
      return (
        <div className="overflow-hidden rounded-xl border border-cream-edge bg-field">
          <div className="flex items-center justify-between gap-2 border-b border-cream-edge bg-raised px-2.5 py-1">
            <span className="min-w-0 truncate font-mono text-[11px] text-cream-sub">{block.language || t('Code')}</span>
            <CopyButton label={t('Copier le code')} value={block.code} />
          </div>
          <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[12px] leading-relaxed"><code>{block.code}</code></pre>
        </div>
      )
    case 'list': {
      const items = block.items.map((item, index) => <li key={index}>{inline(item)}</li>)
      return block.ordered
        ? <ol start={block.start} className="list-decimal space-y-1 pl-6">{items}</ol>
        : <ul className="list-disc space-y-1 pl-5">{items}</ul>
    }
    case 'blockquote':
      return <blockquote className="space-y-2 rounded-lg bg-raised px-3 py-2 text-cream-sub">{blocks(block.blocks)}</blockquote>
    case 'table':
      return (
        <div className="overflow-x-auto rounded-lg border border-cream-edge">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead className="bg-raised">
              <tr>{block.headers.map((cell, index) => <th key={index} scope="col" className="px-3 py-2">{inline(cell)}</th>)}</tr>
            </thead>
            <tbody>
              {block.rows.map((row, index) => (
                <tr key={index} className="border-t border-cream-edge">
                  {row.map((cell, column) => <td key={column} className="px-3 py-2 align-top">{inline(cell)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'rule':
      return <hr className="border-cream-edge" />
  }
}

function blocks(content: MarkdownBlock[]): ReactNode[] {
  return content.map((block, index) => <Block key={index} block={block} />)
}

export const MarkdownMessage = memo(function MarkdownMessage({ content, reasoning }: { content: string; reasoning: string | null }): JSX.Element {
  const answer = useMemo(() => parseMarkdown(content), [content])
  const thinking = useMemo(() => reasoning ? parseMarkdown(reasoning) : [], [reasoning])

  return (
    <div className="min-w-0 space-y-2.5 [overflow-wrap:anywhere]">
      {reasoning && (
        <details className="rounded-lg border border-cream-edge bg-raised px-3 py-2 text-cream-sub">
          <summary className="flex items-center gap-1.5 rounded-sm text-[12px] font-medium">
            <ToolIcon name="chevron-right" size={13} className="tool-chevron transition-transform" />
            {t('Raisonnement')}
          </summary>
          <div className="mt-2 space-y-2 text-[12px]">{blocks(thinking)}</div>
        </details>
      )}
      {blocks(answer)}
    </div>
  )
})
