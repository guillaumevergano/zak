import '../lib/lang'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { ExtensionBarSettings, ExtensionInfo, OwnExtensionRequest } from '@shared/types'
import { barToolOf, toolBarId } from '@shared/extensionBar'
import { BarPreview, type BarItem } from './BarPreview'
import { COLORS_PAGE_URL, RECORDINGS_PAGE_URL, RESOURCES_PAGE_URL, SETTINGS_PAGE_URL, type InternalApiRoutes } from '@shared/ipc'
import { COLOR_FORMATS, type ColorFormat } from '@shared/colors'
import { cookieHosts, enabledTools, languageMenu, languageName, toolActions, type CookieAction, type ToolAction, ZAK_TOOL_IDS, type ToolsSettings, type ZakToolId } from '@shared/tools'
import { ActionIcon, SignatureIcon } from '../tools/signature'
import { callInternal } from './api'
import { CustomIcon } from '../components/CustomIcon'
import { IconPicker } from './IconPicker'
import '../styles.css'
import { getLang, t } from '@shared/i18n'
import { ToolIcon, type ToolIconName } from '../tools/icons'
import { IconButton, inputClass, Kbd, Notice, PageHead, Pill, SectionHead, Segmented, selectClass, Switch, ToolButton, ToolMark, ToolPage } from '../tools/ui'

/**
 * Everything about extensions (CLAUDE.md §6.5, §6.8): Zak's own tools first (on or off, their icon
 * in the sidebar, their options), then the Chrome extensions (on/off, options, uninstall) and the
 * made-to-measure ones. It lives in Réglages → Extensions (`embedded`, where the page owns the
 * sidebar icons: `bar`, `onBar`) ; zak://extensions still shows it alone.
 */
export function ExtensionsPanel(props: {
  embedded?: boolean
  /** The sidebar icons, when the page around keeps them (it also orders them). */
  bar?: ExtensionBarSettings
  onBar?: (bar: ExtensionBarSettings) => void
  /** Something was switched on or off, installed or removed. */
  onChange?: () => void
}): JSX.Element {
  const [extensions, setExtensions] = useState<ExtensionInfo[] | null>(null)
  const [tools, setRawTools] = useState<ToolsSettings | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [ownBar, setBar] = useState<ExtensionBarSettings | null>(null)
  const [requests, setRequests] = useState<OwnExtensionRequest[]>([])
  const bar = props.bar ?? ownBar
  const { onChange } = props

  const saveBar = (next: ExtensionBarSettings): void => {
    if (props.onBar) return props.onBar(next)
    setBar(next)
    callInternal('extensions/setBar', next)
      .then(setBar)
      .catch((err: unknown) => setError(String(err)))
  }

  /** The icon in the sidebar, apart from being on: an extension can work without one. */
  const icon = (id: string): IconChoice | null =>
    bar && {
      id,
      shown: !bar.hidden.includes(id),
      onChange: (shown) => {
        const hidden = bar.hidden.filter((h) => h !== id)
        saveBar({ ...bar, hidden: shown ? hidden : [...hidden, id] })
      },
      icon: bar.icons[id],
      onIcon: (chosen) => {
        const { [id]: _previous, ...icons } = bar.icons
        saveBar({ ...bar, icons: chosen ? { ...icons, [id]: chosen } : icons })
      }
    }

  const setTools = (next: ToolsSettings): void => {
    setRawTools(next)
    onChange?.()
  }

  const refresh = useCallback(() => {
    // The icons can also be picked on zak://settings meanwhile.
    void callInternal('extensions/bar', null).then(setBar)
    void callInternal('extensions/tools', null).then(setRawTools)
    callInternal('extensions/list', null)
      .then((list) => {
        setExtensions(list)
        setError(null)
        onChange?.()
      })
      .catch((err: unknown) => setError(String(err)))
  }, [onChange])

  // An agent asks to load an extension while the page is open: its request shows up by itself,
  // and the list follows once it is answered (or the extension changed).
  useEffect(() => {
    let shown = ''
    const check = (): void => {
      if (document.visibilityState !== 'visible') return
      void callInternal('extensions/requests', null)
        .then((next) => {
          setRequests(next.requests)
          const key = JSON.stringify(next)
          if (key !== shown) refresh()
          shown = key
        })
        .catch(() => {})
    }
    check()
    const timer = window.setInterval(check, 1500)
    return () => window.clearInterval(timer)
  }, [refresh])

  useEffect(() => {
    refresh()
    // Installed from the Web Store in another tab meanwhile: refresh when coming back.
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', refresh)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', refresh)
    }
  }, [refresh])

  const run = (action: Promise<unknown>): void => {
    action.then(refresh).catch((err: unknown) => setError(String(err)))
  }

  const store = (
    <ToolButton icon="external-link" onClick={() => run(callInternal('extensions/openStore', null))}>
      {t('Chrome Web Store')}
    </ToolButton>
  )
  const Frame = props.embedded ? EmbeddedFrame : PageFrame
  return (
    <Frame store={store}>

      <Notice notice={null} error={error} />

      {requests.map((request) => (
        <OwnRequest
          key={request.folder}
          request={request}
          answer={(allow) =>
            run(
              callInternal('extensions/answerRequest', { folder: request.folder, allow }).then(() =>
                callInternal('extensions/requests', null).then((next) => setRequests(next.requests))
              )
            )
          }
        />
      ))}

      {bar && tools && extensions && <BarPreview items={barItems(tools, extensions)} bar={bar} onChange={saveBar} />}

      {tools && <ZakTools tools={tools} setTools={setTools} icon={icon} />}

      <SectionHead
        title={
          <>
            {t('Extensions Chrome')}
            {extensions && extensions.length > 0 && <Pill>{extensions.length}</Pill>}
          </>
        }
      >
        <ToolButton kind="ghost" icon="folder-open" onClick={() => run(callInternal('extensions/loadUnpacked', null))}>
          {t('Charger une extension…')}
        </ToolButton>
      </SectionHead>

      {extensions?.length === 0 && (
        <p className="m-0 border-t border-cream-edge py-6 text-center text-[12px] leading-[1.6] text-cream-sub">
          {t('Aucune extension installée. Ouvre le Chrome Web Store et clique sur « Ajouter à Chrome ».')}
        </p>
      )}

      <ul className="m-0 flex list-none flex-col p-0" aria-label={t('Extensions installées')}>
        {extensions?.map((ext) => (
          <ExtensionRow key={ext.id} ext={ext} run={run} icon={icon(ext.id)} />
        ))}
      </ul>
      <p className="m-0 mt-4 text-[11px] text-cream-sub">{t('Les extensions Chrome sont actives dans les fenêtres normales, pas en navigation privée.')}</p>
      <MadeToMeasure />
    </Frame>
  )
}

/** zak://extensions: the panel as a page of its own. */
function PageFrame({ store, children }: { store: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <ToolPage className="max-w-[820px]">
      <PageHead caption={t('À ta main')} title={t('Extensions')} sub={t('Active seulement ce qui te sert.')}>
        {store}
      </PageHead>
      {children}
    </ToolPage>
  )
}

/** Inside Réglages → Extensions: the section around gives the title. */
function EmbeddedFrame({ store, children }: { store: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <div className="tool-surface flex flex-col" data-testid="extensions-panel">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 text-[13px] text-cream-sub">{t('Active seulement ce qui te sert.')}</p>
        {store}
      </div>
      {children}
    </div>
  )
}

/**
 * A home-made extension, written by an agent through the MCP server, before it runs: what it may
 * reach, in plain words. Also shown when an extension already allowed asks for more.
 */
function OwnRequest({ request, answer }: { request: OwnExtensionRequest; answer: (allow: boolean) => void }): JSX.Element {
  const sites =
    request.sites === null
      ? t('Peut lire et modifier toutes les pages que tu visites.')
      : request.sites.length === 0
        ? t('Ne touche à aucune page.')
        : t('Peut lire et modifier les pages de : {sites}', { sites: request.sites.join(', ') })
  // The page may be scrolled down when the agent asks: the request comes to the user.
  const card = useRef<HTMLElement>(null)
  useEffect(() => {
    // Not returned: this Chromium's scrollIntoView gives a promise, which is no cleanup function.
    card.current?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <section
      ref={card}
      role="alertdialog"
      aria-label={t('Demande d’installation de {name}', { name: request.name })}
      data-testid="extension-request"
      className="mb-4 flex flex-col gap-2.5 rounded-[10px] border border-iris bg-iris-bg p-4 text-[12px]"
    >
      <h2 className="m-0 text-[13px] font-medium">
        {request.update ? t('« {name} » demande de nouveaux accès', { name: request.name }) : t('Installer « {name} » ?', { name: request.name })}
      </h2>
      {request.description && <p className="m-0 text-cream-sub">{request.description}</p>}
      <ul className="m-0 flex list-disc flex-col gap-1 pl-[18px]">
        <li className={request.sites === null ? 'font-medium' : ''}>{sites}</li>
        {request.apis.length > 0 && (
          <li>
            {t('Permissions :')} <span className="font-mono text-[11px]">{request.apis.join(', ')}</span>
          </li>
        )}
      </ul>
      <p className="m-0 truncate font-mono text-[10px] text-cream-sub" title={request.path}>
        {t('Écrite par un agent (Claude Code, Codex…) dans {path}', { path: request.path })}
      </p>
      <div className="flex items-center gap-2">
        <ToolButton kind="primary" onClick={() => answer(true)}>
          {t('Autoriser')}
        </ToolButton>
        <ToolButton kind="ghost" onClick={() => answer(false)}>
          {t('Refuser')}
        </ToolButton>
      </div>
    </section>
  )
}

/** An extension of one's own: what to ask Claude Code or Codex, once connected to Zak. */
function MadeToMeasure(): JSX.Element {
  const [copied, setCopied] = useState(false)
  const prompt = t('Crée-moi une extension pour Zak qui [décris ce qu’elle doit faire]. Lis d’abord get_extension_guide.')
  return (
    <>
      <SectionHead title={t('Une extension sur mesure')} />
      <div className="flex flex-col gap-3 rounded-[10px] border border-cream-edge bg-field p-4 text-[12px]" data-testid="made-to-measure">
        <p className="m-0 leading-[1.6]">
          {t('Demande-la à Claude Code ou Codex : il l’écrit, tu l’autorises ici, et elle se met à jour à chaque retouche.')}{' '}
          <a href={`${SETTINGS_PAGE_URL}#mcp`} className="text-iris-text underline">
            {t('Connecter un agent à Zak')}
          </a>
        </p>
        <p className="m-0 rounded-[8px] bg-raised px-3 py-2 font-mono text-[11px] leading-[1.6] select-all">{prompt}</p>
        <div>
          <ToolButton
            icon="copy"
            onClick={() =>
              void navigator.clipboard.writeText(prompt).then(() => {
                setCopied(true)
                window.setTimeout(() => setCopied(false), 1500)
              })
            }
          >
            {copied ? t('Copié') : t('Copier la demande')}
          </ToolButton>
        </div>
      </div>
    </>
  )
}

interface IconChoice {
  /** Its id in the bar (extension id, or `zak:<tool>`). */
  id: string
  shown: boolean
  onChange: (shown: boolean) => void
  /** Emoji or image chosen in place of its own icon. */
  icon: string | undefined
  onIcon: (icon: string | null) => void
}

/** A line of settings: what it is on one side, its control on the other. */
function Pair(props: { label: ReactNode; htmlFor?: string; children: ReactNode }): JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {props.htmlFor ? <label htmlFor={props.htmlFor}>{props.label}</label> : <span>{props.label}</span>}
      {props.children}
    </div>
  )
}

/**
 * The icon in the sidebar, apart from being on (an extension works without its icon: right click,
 * shortcuts); shown, it can be changed for an emoji or an image.
 */
function SidebarIcon(props: {
  choice: IconChoice | null
  name: string
  label?: string
  /** Its own icon, shown while none is chosen. */
  fallback?: JSX.Element
}): JSX.Element | null {
  const { choice, name } = props
  if (!choice) return null
  const tool = barToolOf(choice.id)
  return (
    <>
      <Pair label={props.label ?? t('Afficher dans la barre latérale')}>
        <Switch testId="extension-icon-shown" label={t('Icône de {name} dans la barre latérale', { name })} on={choice.shown} onChange={choice.onChange} />
      </Pair>
      {choice.shown && (
        <Pair label={t('Icône')}>
          <IconPicker flat icon={choice.icon} onIcon={choice.onIcon} name={name} fallback={tool ? <ActionIcon action={tool} size={20} /> : props.fallback} className="items-end" />
        </Pair>
      )}
    </>
  )
}

function ExtensionRow(props: { ext: ExtensionInfo; run: (action: Promise<unknown>) => void; icon: IconChoice | null }): JSX.Element {
  const { ext, run } = props
  const [confirming, setConfirming] = useState(false)
  const [open, setOpen] = useState(false)
  const own = ext.icon ? <img src={ext.icon} alt="" className="size-5" /> : <span className="text-[13px] font-medium text-iris-text">{ext.name.charAt(0)}</span>

  return (
    <li data-extension-id={ext.id} className="border-b border-cream-edge first:border-t">
      <div className="flex items-center gap-[13px] py-4">
        <ToolMark size={36} quiet>
          {ext.icon ? (
            <img src={ext.icon} alt="" className={`size-6 ${ext.enabled ? '' : 'opacity-60 grayscale'}`} />
          ) : (
            <span className="text-[15px] font-medium text-iris-text">{ext.name.charAt(0)}</span>
          )}
        </ToolMark>
        <div className={`min-w-0 flex-1 ${ext.enabled ? '' : 'opacity-60'}`}>
          <h3 className="m-0 flex items-baseline gap-2 text-[13px] font-medium">
            <span className="truncate">{ext.name}</span>
            <span className="shrink-0 font-mono text-[10px] font-normal text-cream-sub">{ext.version}</span>
            {ext.manifestVersion < 3 && <span className="shrink-0 rounded-[5px] bg-raised px-[7px] py-px text-[10px] font-normal text-cream-sub">MV2</span>}
          </h3>
          {ext.description && <p className="m-0 mt-[3px] line-clamp-2 text-[11px] text-cream-sub">{ext.description}</p>}
          {ext.unpackedPath && (
            <p className="m-0 mt-[3px] truncate font-mono text-[10px] text-cream-sub" title={ext.unpackedPath} data-testid="unpacked-path">
              {t('Dossier : {path} — rechargée à chaque modification', { path: ext.unpackedPath })}
            </p>
          )}
        </div>
        {ext.enabled && props.icon && (
          <IconButton icon="settings-2" label={t('Réglages de {name}', { name: ext.name })} pressed={open} onClick={() => setOpen(!open)} />
        )}
        <Switch
          role="switch"
          label={ext.enabled ? t('Désactiver {name}', { name: ext.name }) : t('Activer {name}', { name: ext.name })}
          on={ext.enabled}
          onChange={(enabled) => run(callInternal('extensions/setEnabled', { id: ext.id, enabled }))}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2 pb-4 pl-[49px]">
        {confirming ? (
          <>
            <span className="text-[12px]">
              {ext.unpackedPath ? t('Retirer « {name} » de Zak ? Son dossier reste en place.', { name: ext.name }) : t('Désinstaller « {name} » ?', { name: ext.name })}
            </span>
            <ToolButton kind="danger" onClick={() => run(callInternal('extensions/uninstall', { id: ext.id }))}>
              {ext.unpackedPath ? t('Retirer') : t('Désinstaller')}
            </ToolButton>
            <ToolButton kind="ghost" onClick={() => setConfirming(false)}>
              {t('Annuler')}
            </ToolButton>
          </>
        ) : (
          <>
            {ext.enabled && ext.hasOptions && <ToolButton onClick={() => run(callInternal('extensions/openOptions', { id: ext.id }))}>{t('Options')}</ToolButton>}
            {ext.unpackedPath && ext.enabled && (
              <ToolButton icon="rotate-cw" onClick={() => run(callInternal('extensions/reload', { id: ext.id }))}>
                {t('Recharger')}
              </ToolButton>
            )}
            <ToolButton kind="ghost" onClick={() => setConfirming(true)}>
              {ext.unpackedPath ? t('Retirer') : t('Désinstaller')}
            </ToolButton>
          </>
        )}
      </div>

      {ext.enabled && open && (
        <div className="mb-4 flex flex-col gap-3.5 rounded-[10px] border border-cream-edge bg-field p-4 text-[12px]">
          <SidebarIcon choice={props.icon} name={ext.name} fallback={own} />
          <p className="m-0 font-mono text-[10px] text-cream-sub select-all">{ext.id}</p>
        </div>
      )}
    </li>
  )
}

const BAR_TOOL_NAMES: Record<ToolAction, () => string> = {
  screenshot: () => t('Capture d’écran'),
  record: () => t('Enregistrement de l’écran'),
  translate: () => t('Traduction'),
  colors: () => t('Pipette'),
  brand: () => t('Charte graphique'),
  resources: () => t('Ressources')
}

/** What can be in the bar: the icons of the tools switched on, then the Chrome extensions switched on. */
function barItems(tools: ToolsSettings, extensions: ExtensionInfo[]): BarItem[] {
  return [
    ...toolActions(enabledTools(tools)).map((action) => ({ id: toolBarId(action), name: BAR_TOOL_NAMES[action](), own: <ActionIcon action={action} size={22} /> })),
    ...extensions
      .filter((e) => e.enabled)
      .map((e) => ({
        id: e.id,
        name: e.name,
        own: e.icon ? <img src={e.icon} alt="" className="size-5" /> : <span className="text-[13px] font-medium text-iris-text">{e.name.charAt(0)}</span>
      }))
  ]
}

/** Zak's own tools (CLAUDE.md §6.8): built in, on or off; off, nothing of them is left. */
function ZakTools({ tools, setTools, icon }: { tools: ToolsSettings; setTools: (next: ToolsSettings) => void; icon: (id: string) => IconChoice | null }): JSX.Element {
  const lang = getLang()
  const { translate, screenshot, record, colors, resources, cookies } = tools
  const setCookies = (patch: InternalApiRoutes['extensions/setCookies']['body']): void =>
    void callInternal('extensions/setCookies', patch).then(setTools)
  const setTranslate = (patch: InternalApiRoutes['extensions/setTranslate']['body']): void =>
    void callInternal('extensions/setTranslate', patch).then(setTools)
  const isMac = navigator.platform.startsWith('Mac')
  const link = 'w-fit text-[12px] text-iris-text'

  return (
    <section aria-labelledby="zak-tools">
      <SectionHead
        id="zak-tools"
        title={
          <>
            {t('Outils Zak')} <Pill>{ZAK_TOOL_IDS.length}</Pill>
          </>
        }
      />
      <ul className="m-0 flex list-none flex-col p-0" aria-label={t('Outils Zak')}>
        <ToolRow
          id="screenshot"
          name={t('Capture d’écran')}
          description={t('Une zone, la page visible ou toute la page.')}
          enabled={screenshot.enabled}
          onToggle={(enabled) => void callInternal('extensions/setScreenshot', { enabled }).then(setTools)}
        >
          <SidebarIcon choice={icon(toolBarId('screenshot'))} name={t('Capture d’écran')} />
          <Shortcut keys={isMac ? '⌘ ⇧ 2' : t('Ctrl+Maj+2')} />
          <p className="m-0 text-[11px] text-cream-sub">{t('Aussi au clic droit sur la page. L’image est copiée et enregistrée dans tes téléchargements : tout reste sur ton ordinateur.')}</p>
        </ToolRow>

        <ToolRow
          id="record"
          name={t('Enregistrement de l’écran')}
          description={t('Ton écran, ta voix et ta caméra.')}
          enabled={record.enabled}
          onToggle={(enabled) => void callInternal('extensions/setRecord', { enabled }).then(setTools)}
        >
          <SidebarIcon choice={icon(toolBarId('record'))} name={t('Enregistrement de l’écran')} />
          <Shortcut keys={isMac ? '⌘ ⇧ E' : t('Ctrl+Maj+E')} />
          <p className="m-0 text-[11px] text-cream-sub">{t('La vidéo est enregistrée dans tes téléchargements. Rien ne quitte ton ordinateur.')}</p>
          <a href={RECORDINGS_PAGE_URL} className={link}>
            {t('Mes enregistrements')}
          </a>
        </ToolRow>

        <ToolRow
          id="translate"
          name={t('Traduction')}
          description={t('Lis et écris dans une autre langue.')}
          enabled={translate.enabled}
          onToggle={(enabled) => setTranslate({ enabled })}
        >
          <SidebarIcon choice={icon(toolBarId('translate'))} name={t('Traduction')} />
          <Pair label={t('Traduire ce que tu lis en')} htmlFor="translate-target">
            <select id="translate-target" value={translate.target} onChange={(e) => setTranslate({ target: e.target.value })} className={selectClass}>
              <option value="">{t('Langue de Zak ({language})', { language: languageName(lang, lang, false) })}</option>
              {languageMenu([], lang).others.map((code) => (
                <option key={code} value={code}>
                  {languageName(code, lang)}
                </option>
              ))}
            </select>
          </Pair>
          <p className="m-0 text-[11px] text-cream-sub">
            {t('Sélectionne un texte puis clic droit. Dans un champ où tu écris, il est remplacé par sa traduction (⌘Z pour revenir) ; ailleurs, elle s’affiche dans une bulle. Le texte est envoyé à Google Traduction uniquement à ta demande.')}
          </p>
        </ToolRow>

        <ToolRow
          id="colors"
          name={t('Couleurs')}
          description={t('Une couleur au pixel près, et la charte graphique d’un site.')}
          enabled={colors.enabled}
          onToggle={(enabled) => void callInternal('extensions/setColors', { enabled }).then(setTools)}
        >
          <SidebarIcon choice={icon(toolBarId('colors'))} name={t('Couleurs')} label={t('Afficher la pipette dans la barre latérale')} />
          <SidebarIcon choice={icon(toolBarId('brand'))} name={t('Charte graphique')} label={t('Afficher la charte graphique dans la barre latérale')} />
          <Pair label={t('Copier les couleurs en')} htmlFor="colors-format">
            <select
              id="colors-format"
              value={colors.format}
              onChange={(e) => void callInternal('extensions/setColors', { format: e.target.value as ColorFormat }).then(setTools)}
              className={selectClass}
            >
              {COLOR_FORMATS.map((format) => (
                <option key={format} value={format}>
                  {format.toUpperCase()}
                </option>
              ))}
            </select>
          </Pair>
          <Shortcut keys={isMac ? '⌘ ⇧ K' : t('Ctrl+Maj+K')} />
          <p className="m-0 text-[11px] text-cream-sub">{t('La pipette prend une couleur n’importe où sur l’écran ; la palette lit les couleurs, les polices et les styles du site ouvert. Tout reste sur ton ordinateur.')}</p>
          <a href={COLORS_PAGE_URL} className={link}>
            {t('Mes couleurs et chartes graphiques')}
          </a>
        </ToolRow>

        <ToolRow
          id="resources"
          name={t('Ressources')}
          description={t('Garde un post, un article ou un repo, avec tes tags.')}
          enabled={resources.enabled}
          onToggle={(enabled) => void callInternal('extensions/setResources', { enabled }).then(setTools)}
        >
          <SidebarIcon choice={icon(toolBarId('resources'))} name={t('Ressources')} />
          <Shortcut keys={isMac ? '⌘ ⇧ S' : t('Ctrl+Maj+S')} />
          <p className="m-0 text-[11px] text-cream-sub">{t('Aussi au clic droit sur une page ou un lien. Zak garde une copie du contenu sur ton ordinateur ; Claude peut la lire si tu l’as connecté à Zak.')}</p>
          <a href={RESOURCES_PAGE_URL} className={link}>
            {t('Mes ressources')}
          </a>
        </ToolRow>

        <ToolRow
          id="cookies"
          name={t('Cookies')}
          description={t('Plus de bandeaux de cookies : Zak y répond pour toi.')}
          enabled={cookies.enabled}
          onToggle={(enabled) => setCookies({ enabled })}
        >
          <Pair label={t('Répondre aux bandeaux')}>
            <Segmented<CookieAction>
              label={t('Répondre aux bandeaux')}
              value={cookies.action}
              options={[
                { value: 'reject', label: t('Tout refuser') },
                { value: 'accept', label: t('Tout accepter') }
              ]}
              onChange={(action) => setCookies({ action })}
              className="w-[220px]"
            />
          </Pair>
          <CookieSites sites={cookies.exclude} onChange={(exclude) => setCookies({ exclude })} />
          <p className="m-0 text-[11px] text-cream-sub">
            {cookies.action === 'reject'
              ? t('Zak clique sur « Refuser » à ta place ; si un bandeau ne le propose pas, il est simplement masqué. S’applique aux pages que tu ouvres ensuite. Rien ne quitte ton ordinateur.')
              : t('Zak clique sur « Accepter » à ta place. S’applique aux pages que tu ouvres ensuite. Rien ne quitte ton ordinateur.')}
          </p>
        </ToolRow>
      </ul>
    </section>
  )
}

/** The sites whose banner Zak leaves alone: typed freely, kept as host names when leaving the field. */
function CookieSites({ sites, onChange }: { sites: string[]; onChange: (sites: string[]) => void }): JSX.Element {
  const shown = sites.join(', ')
  const [text, setText] = useState(shown)
  useEffect(() => setText(shown), [shown])
  const save = (): void => {
    const hosts = cookieHosts(text)
    setText(hosts.join(', '))
    if (hosts.join(',') !== sites.join(',')) onChange(hosts)
  }
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="cookies-exclude">{t('Sites à laisser tranquilles')}</label>
      <input
        id="cookies-exclude"
        type="text"
        value={text}
        placeholder={t('exemple.fr, autre-site.com')}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === 'Enter' && save()}
        className={inputClass}
      />
      <span className="text-[11px] text-cream-sub">{t('Leur bandeau s’affiche comme d’habitude : utile si un site marche mal sans ta réponse.')}</span>
    </div>
  )
}

function Shortcut({ keys }: { keys: string }): JSX.Element {
  return (
    <Pair label={t('Raccourci')}>
      <Kbd>{keys}</Kbd>
    </Pair>
  )
}

function ToolRow(props: {
  id: ZakToolId
  name: string
  description: string
  enabled: boolean
  onToggle: (enabled: boolean) => void
  /** Its settings (the icon in the sidebar, its options), behind the gear while it is on. */
  children: ReactNode
}): JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <li data-tool-id={props.id} className="border-b border-cream-edge first:border-t">
      <div className="flex items-center gap-[13px] py-4">
        <span className={props.enabled ? '' : 'opacity-60'}>
          <SignatureIcon tool={props.id} size={36} />
        </span>
        <div className={`min-w-0 flex-1 ${props.enabled ? '' : 'opacity-60'}`}>
          <h3 className="m-0 text-[13px] font-medium">{props.name}</h3>
          <p className="m-0 mt-[3px] text-[11px] text-cream-sub">{props.description}</p>
        </div>
        {props.enabled && <IconButton icon="settings-2" label={t('Réglages de {name}', { name: props.name })} pressed={open} onClick={() => setOpen(!open)} />}
        <Switch
          role="switch"
          label={props.enabled ? t('Désactiver {name}', { name: props.name }) : t('Activer {name}', { name: props.name })}
          on={props.enabled}
          onChange={props.onToggle}
        />
      </div>
      {props.enabled && open && <div className="mb-4 flex flex-col gap-3.5 rounded-[10px] border border-cream-edge bg-field p-4 text-[12px]">{props.children}</div>}
    </li>
  )
}
