import type { ReactNode } from 'react'
import type { WidevineStatus } from '@shared/types'
import { t } from '@shared/i18n'
import { selectActiveTab, useBrowserStore } from '../store/useBrowserStore'
import { useAiStore } from '../store/useAiStore'
import { SignatureIcon } from '../tools/signature'
import { isPrivateWindow } from '../lib/env'
import { BackIcon, ForwardIcon, ReloadIcon, StopIcon } from './Icons'
import { DownloadsButton } from './DownloadsButton'
import { ExtensionActions } from './ExtensionActions'
import { Omnibox } from './Omnibox'

const api = window.zak
const isMac = navigator.platform.startsWith('Mac')

/**
 * Cream toolbar across the window (CLAUDE.md §7): navigation buttons, omnibox, then the extension
 * icons and the downloads button at its end. Its rounded bottom corner is on the sidebar's side
 * (the page goes down from the other one). No extensions in private windows (§6.3).
 */
export function Toolbar({ widevine }: { widevine: WidevineStatus | null }): JSX.Element {
  const tab = useBrowserStore(selectActiveTab)
  const sidebarSide = useBrowserStore((s) => s.sidebar?.layout.side)
  const extensionBar = useBrowserStore((s) => s.sidebar?.extensionBar)
  const tools = useBrowserStore((s) => s.sidebar?.tools)
  const aiOpen = useAiStore((s) => s.state?.settings.open === true)
  // Sidebar on the left: the page's right edge has the scroll gutter (10 px) next to it.
  // Whole pixels, like the page under it (App), so their edges line up exactly.
  const shape = sidebarSide === 'left' ? 'ml-[7px] mr-[8px] rounded-bl-[14px]' : 'mx-[7px] rounded-br-[14px]'

  return (
    <div
      data-testid="toolbar"
      className={`no-drag relative flex h-[52px] shrink-0 items-center rounded-t-[14px] bg-cream text-cream-ink ${shape}`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1 pr-3 pl-2.5">
        <ToolButton title={t('Page précédente (⌘[)')} disabled={!tab?.canGoBack} onClick={() => tab && api.invoke('tabs:back', tab.id)}>
          <BackIcon />
        </ToolButton>
        <ToolButton
          title={t('Page suivante (⌘])')}
          disabled={!tab?.canGoForward}
          onClick={() => tab && api.invoke('tabs:forward', tab.id)}
        >
          <ForwardIcon />
        </ToolButton>
        {tab?.loading ? (
          <ToolButton title={t('Arrêter le chargement')} onClick={() => api.invoke('tabs:stop', tab.id)}>
            <StopIcon />
          </ToolButton>
        ) : (
          <ToolButton title={t('Recharger (⌘R)')} disabled={!tab} onClick={() => tab && api.invoke('tabs:reload', tab.id)}>
            <ReloadIcon />
          </ToolButton>
        )}
        <Omnibox tab={tab} />
        {widevine?.state === 'error' && (
          <span
            title={widevine.detail}
            className="shrink-0 rounded-full bg-pink/10 px-3 py-1 text-xs font-semibold whitespace-nowrap text-pink-button"
          >
            {t('Lecteur vidéo DRM indisponible')}
          </span>
        )}
      </div>
      <div data-testid="toolbar-actions" className="flex shrink-0 items-center gap-1.5 pr-2.5">
        {extensionBar && tools && !isPrivateWindow && <ExtensionActions bar={extensionBar} tools={tools} />}
        <DownloadsButton />
        <button
          type="button"
          data-testid="ai-toggle"
          aria-label={t('Assistant IA')}
          aria-pressed={aiOpen}
          aria-keyshortcuts={isMac ? 'Meta+Shift+A' : 'Control+Shift+A'}
          title={t('Assistant IA ({shortcut})', { shortcut: isMac ? '⌘⇧A' : t('Ctrl+Maj+A') })}
          onClick={() => void useAiStore.getState().toggle()}
          className={'grid size-[34px] shrink-0 place-items-center rounded-[10px] transition-colors ' + (aiOpen ? 'bg-iris-bg text-iris-text' : 'text-cream-ink hover:bg-raised')}
        >
          <SignatureIcon tool="ai" size={22} />
        </button>
      </div>
      {tab?.loading && (
        <div className="absolute inset-x-3 bottom-0 h-0.5 overflow-hidden rounded-full bg-pink/15">
          <div className="loading-bar h-full w-2/5 bg-pink" />
        </div>
      )}
    </div>
  )
}

function ToolButton(props: { title: string; disabled?: boolean; onClick: () => void; children: ReactNode }): JSX.Element {
  return (
    <button
      title={props.title}
      disabled={props.disabled}
      onClick={props.onClick}
      className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] text-cream-ink hover:bg-black/6 disabled:text-cream-dim disabled:hover:bg-transparent"
    >
      {props.children}
    </button>
  )
}
