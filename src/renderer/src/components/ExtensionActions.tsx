import { useEffect, useRef, useState } from 'react'
import type { ExtensionBarSettings } from '@shared/types'
import { toolActions, type ToolAction, type ZakToolId } from '@shared/tools'
import { ActionIcon } from '../tools/signature'
import { barToolOf, shownExtensions, toolBarId } from '@shared/extensionBar'
import { t } from '@shared/i18n'
import { CustomIcon } from './CustomIcon'

const PARTITION = 'persist:main'

type ActionState = Awaited<ReturnType<NonNullable<Window['browserAction']>['getState']>>

/** The `<button is="browser-action">` element of electron-chrome-extensions, with its attributes. */
interface BrowserActionButton extends HTMLButtonElement {
  update(): void
}

/**
 * Extension icons at the top of the sidebar, as picked and ordered on zak://settings. Each one
 * is the library's `<button is="browser-action">` (icon, badge, popup, context menu), laid out here
 * instead of in `<browser-action-list>`, which can neither filter nor reorder. Zak's own tools
 * (CLAUDE.md §6.8) take their place among them, in the same order.
 */
export function ExtensionActions({ bar, tools }: { bar: ExtensionBarSettings; tools: ZakToolId[] }): JSX.Element | null {
  const [state, setState] = useState<ActionState | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const browserAction = window.browserAction
    if (!browserAction) return
    let alive = true
    const onUpdate = (next: ActionState): void => {
      if (alive) setState(next)
    }
    browserAction.addEventListener('update', onUpdate)
    browserAction.addObserver(PARTITION)
    void browserAction.getState(PARTITION).then(onUpdate)
    return () => {
      alive = false
      browserAction.removeEventListener('update', onUpdate)
      browserAction.removeObserver(PARTITION)
    }
  }, [])

  // Icons and badges change without any attribute change: ask each button to redraw (also once a
  // chosen icon is dropped: React's `class` has wiped the library's `no-icon` meanwhile).
  useEffect(() => {
    listRef.current?.querySelectorAll<BrowserActionButton>('button[is="browser-action"]').forEach((b) => b.update?.())
  }, [state, bar.icons])

  const items = shownExtensions([...toolActions(tools).map((action) => ({ id: toolBarId(action) })), ...(state?.actions ?? [])], bar)
  if (items.length === 0) return null
  const tab = String(state?.activeTabId ?? -1)

  return (
    <div ref={listRef} data-testid="extension-actions" className="flex min-w-0 flex-wrap items-center gap-2">
      {items.map(({ id }) => {
        const tool = barToolOf(id)
        const icon = bar.icons[id]
        if (tool) return <ToolButton key={id} tool={tool} icon={icon} />
        // A chosen icon covers the extension's own (still the library's button: popup, badge, menu).
        return (
          <button
            key={id}
            is="browser-action"
            id={id}
            // With `is`, React 18 treats it as a custom element and sets attributes as written.
            {...({ class: icon ? 'ext-action custom-icon' : 'ext-action', partition: PARTITION, alignment: 'bottom left', tab } as Record<string, string>)}
          >
            {icon && (
              <span className="ext-custom-icon">
                <CustomIcon icon={icon} size={20} />
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

const ACTION_LABELS: Record<ToolAction, () => string> = {
  screenshot: () => t('Capture d’écran…'),
  record: () => t('Enregistrer l’écran…'),
  translate: () => t('Traduire cette page'),
  colors: () => t('Prendre une couleur ({shortcut})', { shortcut: navigator.platform.startsWith('Mac') ? '⌘⇧K' : t('Ctrl+Maj+K') }),
  brand: () => t('Analyser la charte graphique du site'),
  resources: () => t('Enregistrer dans les ressources ({shortcut})', { shortcut: navigator.platform.startsWith('Mac') ? '⌘⇧S' : t('Ctrl+Maj+S') })
}

function ToolButton({ tool, icon }: { tool: ToolAction; icon?: string }): JSX.Element {
  const label = ACTION_LABELS[tool]()
  return (
    <button
      type="button"
      data-testid={`tool-action-${tool}`}
      title={label}
      aria-label={label}
      onClick={() => void window.zak.invoke('tools:run', tool)}
      className="ext-action grid place-items-center text-cream-ink"
    >
      {icon ? <CustomIcon icon={icon} size={20} /> : <ActionIcon action={tool} size={22} />}
    </button>
  )
}
