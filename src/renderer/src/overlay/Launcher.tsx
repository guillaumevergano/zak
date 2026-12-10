import { useEffect, useRef, useState } from 'react'
import type { OmniboxSuggestion } from '@shared/types'
import { t } from '@shared/i18n'
import { suggestionText } from '@shared/url'
import { SearchIcon } from '../components/Icons'
import { SuggestionContent } from './Suggestions'

const api = window.zak

/**
 * ⌘T, à la Arc: a bar in the middle of the window. Type a site or a search, with the omnibox's
 * suggestions (history, favorites); Enter opens it in a new tab, ↑ ↓ pick a suggestion, Esc or a
 * click around closes it without leaving an empty tab. Enter with nothing typed: the new tab page.
 */
export function Launcher(): JSX.Element {
  // `text` is what was typed (it drives the suggestions); `shown` is the field, which ↑ ↓ fill
  // with a suggestion's address as in Chrome.
  const [text, setText] = useState('')
  const [shown, setShown] = useState<string | null>(null)
  const [items, setItems] = useState<OmniboxSuggestion[]>([])
  const [selected, setSelected] = useState(0)
  const query = useRef(0)

  useEffect(() => {
    const id = ++query.current
    if (text.trim() === '') {
      setItems([])
      return
    }
    void api.invoke('omnibox:suggest', text).then((next) => {
      if (id !== query.current) return
      setItems(next)
      setSelected(0)
    })
  }, [text])

  const go = (input: string): void => void api.invoke('launcher:go', input)

  return (
    <>
      {/* The page dims a little; a click there closes the bar (the overlay's own handler). */}
      <div className="pointer-events-none fixed inset-0 bg-black/20" />
      <form
        data-testid="launcher"
        onSubmit={(e) => {
          e.preventDefault()
          go(items[selected]?.url ?? text)
        }}
        className="tool-surface fixed top-[16vh] left-1/2 flex w-[min(640px,calc(100%-48px))] -translate-x-1/2 flex-col overflow-hidden rounded-[18px] border border-cream-edge bg-cream text-cream-ink shadow-[0_24px_70px_rgb(20_10_25/0.35)]"
      >
        <label className="flex h-[58px] items-center gap-3 px-5">
          <span className="shrink-0 text-cream-sub">
            <SearchIcon />
          </span>
          <input
            autoFocus
            data-testid="launcher-input"
            value={shown ?? text}
            placeholder={t('Rechercher ou saisir une adresse')}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setShown(null)
              setText(e.target.value)
            }}
            onKeyDown={(e) => {
              if (items.length === 0) return
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
              e.preventDefault()
              const next = (selected + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
              setSelected(next)
              setShown(suggestionText(items[next], text))
            }}
            // The field is the whole bar: no focus ring of its own (.tool-surface draws one on inputs).
            style={{ outline: 'none' }}
            className="min-w-0 flex-1 border-0 bg-transparent text-[18px] text-cream-ink placeholder:text-cream-dim"
          />
        </label>
        {items.length > 0 && (
          <div role="listbox" aria-label={t('Suggestions')} className="flex flex-col border-t border-cream-edge py-1.5">
            {items.map((item, i) => (
              <div
                key={`${item.kind} ${item.url}`}
                role="option"
                aria-selected={i === selected}
                data-testid="launcher-suggestion"
                onMouseDown={(e) => {
                  e.preventDefault()
                  go(item.url)
                }}
                onMouseMove={() => i !== selected && setSelected(i)}
                className={`mx-1.5 flex h-10 shrink-0 cursor-default items-center gap-3 rounded-[10px] px-3.5 ${i === selected ? 'bg-cream-2' : ''}`}
              >
                <SuggestionContent item={item} />
              </div>
            ))}
          </div>
        )}
      </form>
    </>
  )
}
