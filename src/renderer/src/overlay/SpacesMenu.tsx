import { useEffect, useState } from 'react'
import type { OverlayRequest, ProfileInfo } from '@shared/types'
import { t } from '@shared/i18n'
import { Popover } from './Popover'

const api = window.zak

/**
 * Under the space badge of the tab strip (CLAUDE.md §6.7, Profils): the spaces, this one ticked.
 * Another one opens in its own Zak, or comes to the front if it already runs.
 */
export function SpacesMenu({ request }: { request: Extract<OverlayRequest, { kind: 'spaces' }> }): JSX.Element {
  const [state, setState] = useState<{ current: string; list: ProfileInfo[] } | null>(null)
  useEffect(() => {
    void api.invoke('profiles:list').then(setState)
  }, [])

  return (
    <Popover anchor={request.anchor}>
      <div data-testid="spaces-menu" className="flex flex-col gap-1">
        <span className="px-2 pb-1 text-[11px] font-bold tracking-[1px] text-sub uppercase">{t('Profils')}</span>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0" role="menu">
          {state?.list.map((space) => {
            const current = space.id === state.current
            return (
              <li key={space.id} role="none">
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  data-testid="space"
                  autoFocus={current}
                  onClick={() => (current ? void api.invoke('overlay:close') : void api.invoke('profiles:open', space.id))}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left text-[14px] outline-none hover:bg-violet/6 focus-visible:bg-violet/8 ${
                    current ? 'font-bold text-title' : 'font-semibold text-ink'
                  }`}
                >
                  <span className="emoji w-5 text-center text-[16px] leading-none">{space.emoji}</span>
                  <span className="min-w-0 flex-1 truncate">{space.name}</span>
                  {current && (
                    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" className="shrink-0 text-violet">
                      <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
        <div className="mt-1 border-t border-title/10 pt-1">
          <button
            type="button"
            data-testid="spaces-manage"
            onClick={() => void api.invoke('profiles:manage')}
            className="w-full rounded-xl px-2 py-2 text-left text-[13px] font-semibold text-violet outline-none hover:bg-violet/6 focus-visible:bg-violet/8"
          >
            {t('Gérer les profils…')}
          </button>
        </div>
      </div>
    </Popover>
  )
}
