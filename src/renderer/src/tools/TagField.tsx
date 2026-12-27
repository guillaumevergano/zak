import { useId, useState } from 'react'
import { t } from '@shared/i18n'
import { normalizeTags, TAGS_MAX } from '@shared/resources'
import { ToolIcon } from './icons'

/**
 * The tags of a resource (CLAUDE.md §6.8): Enter or a comma adds what is typed, Backspace in the
 * empty field takes the last one off; those used elsewhere are offered under it.
 */
export function TagField(props: { tags: string[]; suggestions: string[]; onChange: (tags: string[]) => void; autoFocus?: boolean }): JSX.Element {
  const [text, setText] = useState('')
  const field = useId()
  const add = (raw: string): void => {
    setText('')
    const next = normalizeTags([...props.tags, ...raw.split(',')])
    if (next.join(',') !== props.tags.join(',')) props.onChange(next)
  }
  const typed = text.trim().toLowerCase().replace(/^#/, '')
  const offered = props.tags.length >= TAGS_MAX ? [] : props.suggestions.filter((tag) => !props.tags.includes(tag) && tag.includes(typed)).slice(0, 6)

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={field} className="text-[11px] text-cream-sub">
        {t('Tags')}
      </label>
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-cream-edge bg-field px-2 py-1.5 focus-within:border-iris focus-within:outline-2 focus-within:outline-iris">
        {props.tags.map((tag) => (
          <span key={tag} data-testid="tag" className="flex items-center gap-1 rounded-md bg-iris-bg py-0.5 pr-0.5 pl-2 text-[11px] text-iris-text">
            {tag}
            <button
              type="button"
              aria-label={t('Retirer le tag {tag}', { tag })}
              onClick={() => props.onChange(props.tags.filter((other) => other !== tag))}
              className="grid size-[18px] cursor-pointer place-items-center rounded border-0 bg-transparent text-iris-text hover:bg-raised"
            >
              <ToolIcon name="x" size={11} />
            </button>
          </span>
        ))}
        <input
          id={field}
          value={text}
          autoFocus={props.autoFocus}
          placeholder={props.tags.length === 0 ? t('design, client, à lire…') : ''}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => (e.target.value.includes(',') ? add(e.target.value) : setText(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add(text)
            } else if (e.key === 'Backspace' && text === '' && props.tags.length > 0) props.onChange(props.tags.slice(0, -1))
          }}
          onBlur={() => text.trim() && add(text)}
          className="min-w-[90px] flex-1 border-0 bg-transparent py-0.5 text-[12px] text-cream-ink !outline-none placeholder:text-cream-dim"
        />
      </div>
      {offered.length > 0 && (
        <div className="flex flex-wrap gap-1" role="group" aria-label={t('Tags proposés')}>
          {offered.map((tag) => (
            <button
              key={tag}
              type="button"
              // Before the field's blur, which would add what is half typed.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(tag)}
              className="cursor-pointer rounded-md border border-cream-edge bg-transparent px-1.5 py-0.5 text-[11px] text-cream-sub hover:bg-raised hover:text-cream-ink"
            >
              + {tag}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
