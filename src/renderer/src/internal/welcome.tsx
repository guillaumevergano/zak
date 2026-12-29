import '../lib/lang'
import { StrictMode, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { AppearanceState, DefaultBrowserStatus, ExtensionBarSettings, GeneralSettings, ImportSource, SidebarLayout } from '@shared/types'
import { DEFAULT_COLORS, palettePatch, paletteFrom, type AppearancePatch, type ColorScheme, type PaletteSeeds } from '@shared/appearance'
import { APPEARANCE_PAGE_URL, NEWTAB_PAGE_URL } from '@shared/ipc'
import { getLang, LANGUAGES, LANG_CODES, plural, t, type Lang } from '@shared/i18n'
import { ZAK_TOOL_IDS, type ToolsSettings, type ZakToolId } from '@shared/tools'
import { SEARCH_ENGINES, type SearchEngine } from '@shared/url'
import logo from '../assets/brand/zak-logo-color.svg'
import logoReverse from '../assets/brand/zak-logo-reverse.svg'
import { SignatureIcon } from '../tools/signature'
import { ToolIcon, type ToolIconName } from '../tools/icons'
import { Kbd, Notice, Segmented, selectClass, Success, Switch, ToolButton, ToolMark } from '../tools/ui'
import { callInternal } from './api'
import { applyLocally, useCoalescedSend } from './appearanceEdit'
import { BarPreview } from './BarPreview'
import { useBrowserImport } from './browserImport'
import { barItems } from './ExtensionsPanel'
import { PalettePicker } from './PalettePicker'
import '../styles.css'

type State = { sources: ImportSource[]; defaultBrowser: DefaultBrowserStatus; language: GeneralSettings['language']; searchEngine: SearchEngine }
type StepProps = { state: State; setState: (patch: Partial<State>) => void; fail: (err: unknown) => void }

const isMac = navigator.platform.startsWith('Mac')

const STEPS: { id: string; name: string; title: string; sub: string; Body: (props: StepProps) => JSX.Element }[] = [
  {
    id: 'language',
    name: t('Langue'),
    title: t('Bienvenue dans Zak.'),
    sub: t('Quelques étapes pour te sentir chez toi. Tu peux toutes les passer, et tout changer plus tard dans les Réglages.'),
    Body: LanguageStep
  },
  {
    id: 'import',
    name: t('Import'),
    title: t('Tu viens d’un autre navigateur ?'),
    sub: t('Retrouve tes favoris, ton historique et tes mots de passe. Ton ancien navigateur n’est pas modifié.'),
    Body: ImportStep
  },
  {
    id: 'tools',
    name: t('Outils'),
    title: t('Tes outils'),
    sub: t('Ils sont déjà dans Zak : garde ceux qui te servent. Leur icône est dans la barre, sauf Traduction (clic droit sur un texte) et Cookies (il travaille seul).'),
    Body: ToolsStep
  },
  {
    id: 'layout',
    name: t('Disposition'),
    title: t('Chaque chose à sa place'),
    sub: t('Choisis où vont tes favoris et tes onglets : la fenêtre change tout de suite.'),
    Body: LayoutStep
  },
  {
    id: 'colors',
    name: t('Couleurs'),
    title: t('Tes couleurs'),
    sub: t('Prends un thème tout fait, ou compose le tien.'),
    Body: ColorsStep
  },
  {
    id: 'daily',
    name: t('Au quotidien'),
    title: t('Au quotidien'),
    sub: t('Deux derniers choix pour que Zak travaille comme toi.'),
    Body: DailyStep
  },
  {
    id: 'ready',
    name: t('C’est prêt'),
    title: t('C’est prêt.'),
    sub: t('Quelques raccourcis à garder en tête.'),
    Body: ReadyStep
  }
]

const stepFromHash = (): number => Math.max(0, STEPS.findIndex((s) => s.id === location.hash.slice(1)))

/**
 * zak://welcome, opened once at the first launch (no previous session), and from the Help menu:
 * one thing at a time, every step can be skipped, every choice applies at once to the window
 * around the page. The step is in the address (`#layout`), so Back and a reload keep the place.
 */
function WelcomePage(): JSX.Element {
  const [state, setWhole] = useState<State | null>(null)
  const [index, setIndex] = useState(stepFromHash)
  const [error, setError] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const moved = useRef(false)
  const fail = (err: unknown): void => setError(err instanceof Error ? err.message : String(err))

  useEffect(() => {
    document.title = t('Bienvenue dans Zak')
    callInternal('welcome/state', null).then(setWhole).catch(fail)
    const onHash = (): void => {
      moved.current = true
      setError(null)
      setIndex(stepFromHash())
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // A new step is read from its title (screen readers, keyboard), from the top of the page.
  useEffect(() => {
    if (moved.current) heading.current?.focus()
    document.querySelector('#root')?.scrollTo(0, 0)
  }, [index])

  const go = (to: number): void => {
    location.hash = STEPS[to]!.id
  }
  const step = STEPS[index]!
  const last = index === STEPS.length - 1

  return (
    <main className="tool-surface mx-auto flex min-h-full max-w-[720px] flex-col px-7 pt-9" data-testid="welcome" data-step={step.id}>
      <div className="mb-9 flex items-center justify-between gap-4">
        <picture>
          <source srcSet={logoReverse} media="(prefers-color-scheme: dark)" />
          <img src={logo} alt="Zak" width={92} height={44} />
        </picture>
        <nav aria-label={t('Étapes')}>
          <ol className="m-0 flex list-none items-center gap-1.5 p-0">
            {STEPS.map((s, i) => (
              <li key={s.id} className="flex">
                <button
                  type="button"
                  title={s.name}
                  aria-label={t('Étape {n} : {name}', { n: i + 1, name: s.name })}
                  aria-current={i === index ? 'step' : undefined}
                  onClick={() => go(i)}
                  className="grid h-6 cursor-pointer place-items-center border-0 bg-transparent px-0.5"
                >
                  <span className={`block h-[6px] rounded-full transition-all duration-300 ${i === index ? 'w-6 bg-iris' : i < index ? 'w-[6px] bg-iris' : 'w-[6px] bg-cream-edge'}`} />
                </button>
              </li>
            ))}
          </ol>
        </nav>
      </div>

      <header className="mb-6">
        <h1 ref={heading} tabIndex={-1} className="m-0 font-serif text-[34px] leading-[1.15] font-medium tracking-[-0.03em] outline-none">
          {step.title}
        </h1>
        <p className="m-0 mt-2 text-[14px] text-cream-sub">{step.sub}</p>
      </header>

      <Notice notice={null} error={error} />
      <div key={step.id} className="welcome-step flex flex-1 flex-col gap-4">
        {state && (
          <step.Body
            state={state}
            setState={(patch) => setWhole((s) => (s ? { ...s, ...patch } : s))}
            fail={fail}
          />
        )}
      </div>

      <footer className="sticky bottom-0 mt-8 flex items-center gap-2 border-t border-cream-edge bg-cream py-4">
        {index > 0 && (
          <ToolButton kind="ghost" icon="arrow-left" onClick={() => go(index - 1)}>
            {t('Retour')}
          </ToolButton>
        )}
        <span className="flex-1" />
        {!last && (
          <a href={NEWTAB_PAGE_URL} className="px-3 text-[12px] text-cream-sub no-underline hover:text-cream-ink">
            {t('Passer l’accueil')}
          </a>
        )}
        {last ? (
          <a
            href={NEWTAB_PAGE_URL}
            className="inline-flex min-h-[38px] items-center rounded-lg bg-iris px-5 text-[13px] font-medium text-iris-ink no-underline hover:brightness-[1.06]"
          >
            {t('Commencer')}
          </a>
        ) : (
          <ToolButton kind="primary" onClick={() => go(index + 1)} className="min-h-[38px] px-5 text-[13px]">
            {t('Continuer')}
          </ToolButton>
        )}
      </footer>
    </main>
  )
}

/** A choice among a few, as a card. */
function Card(props: { on: boolean; onClick: () => void; children: ReactNode; className?: string; lang?: string; testId?: string }): JSX.Element {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={props.on}
      lang={props.lang}
      data-testid={props.testId}
      onClick={props.onClick}
      className={`cursor-pointer rounded-[12px] border bg-raised p-3.5 text-left text-[13px] font-medium text-cream-ink ${
        props.on ? 'border-iris ring-1 ring-iris' : 'border-cream-edge hover:border-cream-dim'
      } ${props.className ?? ''}`}
    >
      {props.children}
    </button>
  )
}

function Block({ children, testId }: { children: ReactNode; testId?: string }): JSX.Element {
  return (
    <section data-testid={testId} className="flex flex-col gap-3.5 rounded-[12px] border border-cream-edge bg-raised p-5 text-[13px]">
      {children}
    </section>
  )
}

/** « Autoriser » stays in one piece: never a line that ends with an opening quote. */
const keepQuotes = (step: ReactNode): ReactNode => (typeof step === 'string' ? step.replace(/« /g, '«\u00a0').replace(/ »/g, '\u00a0»') : step)

/** What to do, in order. */
function Instructions({ steps }: { steps: ReactNode[] }): JSX.Element {
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0">
      {steps.map((step, i) => (
        <li key={i} className="flex gap-3">
          <span aria-hidden className="grid size-[22px] shrink-0 place-items-center rounded-full bg-iris-bg text-[11px] font-medium text-iris-text">
            {i + 1}
          </span>
          <div className="min-w-0 flex-1 pt-px leading-[1.55]">{keepQuotes(step)}</div>
        </li>
      ))}
    </ol>
  )
}

function LanguageStep({ setState, fail }: StepProps): JSX.Element {
  const [later, setLater] = useState<Lang | null>(null)
  const pick = (language: Lang): void => {
    callInternal('welcome/setLanguage', { language })
      .then(({ now }) => {
        setState({ language })
        setLater(now ? null : language)
      })
      .catch(fail)
  }
  return (
    <>
      <div role="radiogroup" aria-label={t('Langue')} className="grid grid-cols-2 gap-3 min-[560px]:grid-cols-3">
        {LANG_CODES.map((code) => (
          <Card key={code} lang={code} on={code === (later ?? getLang())} onClick={() => pick(code)}>
            {LANGUAGES[code]}
          </Card>
        ))}
      </div>
      {later && <p role="status" className="m-0 text-[12px] text-cream-sub">{t('Appliquée au prochain lancement de Zak.')}</p>}
    </>
  )
}

/** Where each browser keeps « Export passwords », when its address is known. */
const PASSWORD_PAGES: Record<string, string> = {
  chrome: 'chrome://password-manager/settings',
  brave: 'brave://password-manager/settings',
  chromium: 'chrome://password-manager/settings'
}

function ImportStep({ state, fail }: StepProps): JSX.Element {
  const [from, setFrom] = useState<string | null>(null)
  const source = state.sources.find((s) => s.id === from)
  return (
    <>
      <div role="radiogroup" aria-label={t('Navigateur à importer')} className="grid grid-cols-2 gap-3 min-[560px]:grid-cols-3">
        {state.sources.map((s) => (
          <Card key={s.id} on={from === s.id} onClick={() => setFrom(s.id)}>
            {s.browser}
          </Card>
        ))}
        <Card on={from === 'file'} onClick={() => setFrom('file')}>
          {t('Safari, Firefox ou un autre')}
        </Card>
        <Card on={from === 'none'} onClick={() => setFrom('none')}>
          {t('Non, je pars de zéro')}
        </Card>
      </div>
      {source && <FromBrowser key={source.id} source={source} fail={fail} />}
      {from === 'file' && <FromFile fail={fail} />}
      {from === 'none' && (
        <p className="m-0 text-[13px] text-cream-sub">{t('Parfait. Si tu changes d’avis, l’import t’attend dans Réglages.')}</p>
      )}
    </>
  )
}

function FromBrowser({ source, fail }: { source: ImportSource; fail: (err: unknown) => void }): JSX.Element {
  const [bookmarks, setBookmarks] = useState(true)
  const [history, setHistory] = useState(true)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const pick = useBrowserImport([source], (browser) => callInternal('welcome/importProfiles', { browser }))
  const name = source.browser

  const run = (): void => {
    setBusy(true)
    pick
      .resolve()
      .then((profile) => (profile ? callInternal('welcome/importFrom', { profile, bookmarks, history }) : null))
      .then((r) => {
        if (!r) return
        const favorites = plural(r.favorites, '{n} favori', '{n} favoris')
        const pages = plural(r.pages, '{n} page d’historique', '{n} pages d’historique')
        setDone(bookmarks && history ? t('{favorites} et {pages} importés.', { favorites, pages }) : t('Importé : {what}.', { what: bookmarks ? favorites : pages }))
      })
      .catch(fail)
      .finally(() => setBusy(false))
  }

  if (done) {
    return (
      <>
        <Block>
          <div role="status">
            <Success className="text-[13px]">{done}</Success>
          </div>
          {bookmarks && <p className="m-0 text-cream-sub">{t('Tes favoris sont dans la barre latérale, rangés dans leurs dossiers.')}</p>}
        </Block>
        <PasswordsHelp browser={source} fail={fail} />
      </>
    )
  }
  return (
    <Block testId="import-guide">
      <h2 className="m-0 text-[14px] font-medium">{t('Importer depuis {browser}', { browser: name })}</h2>
      <Instructions
        steps={[
          <div key="what" className="flex flex-col gap-2">
            {t('Choisis ce que tu veux récupérer.')}
            <div className="flex flex-wrap gap-5">
              <label className="flex cursor-pointer items-center gap-2">
                <Switch on={bookmarks} label={t('Favoris')} onChange={setBookmarks} />
                {t('Favoris')}
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <Switch on={history} label={t('Historique')} onChange={setHistory} />
                {t('Historique')}
              </label>
            </div>
          </div>,
          isMac
            ? t('Clique sur « Importer ». Si macOS demande si Zak peut accéder aux données d’autres apps, choisis « Autoriser » : sans cela, Zak ne peut pas lire tes favoris.')
            : t('Clique sur « Importer ». Zak lit tes favoris et ton historique sur cet ordinateur, rien n’est envoyé.'),
          t('Tes favoris arrivent dans la barre latérale de Zak, avec leurs dossiers. Tes mots de passe viennent juste après.')
        ]}
      />
      {pick.profiles && pick.profiles.length > 1 && (
        <label className="flex flex-wrap items-center gap-2.5">
          {t('{browser} a plusieurs profils. Lequel est le tien ?', { browser: name })}
          <select aria-label={t('Profil à importer')} value={pick.profile} onChange={(e) => pick.setProfile(e.target.value)} className={selectClass}>
            {pick.profiles.map((p) => (
              <option key={p.path} value={p.path}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {pick.blocked && (
        <div role="alert" className="flex flex-col items-start gap-2.5 rounded-[9px] bg-field p-3.5">
          {t('macOS a refusé l’accès. Ouvre les Réglages Système, autorise Zak dans « Fichiers et dossiers », puis reviens cliquer sur « Importer ».')}
          <ToolButton icon="external-link" onClick={() => void callInternal('welcome/openFilesPrivacy', null)}>
            {t('Ouvrir les Réglages Système')}
          </ToolButton>
        </div>
      )}
      {pick.empty && <p className="m-0 text-cream-sub">{t('Rien à importer depuis ce navigateur.')}</p>}
      <div>
        <ToolButton kind="primary" icon="download" disabled={busy || (!bookmarks && !history)} onClick={run}>
          {busy ? t('Import…') : t('Importer')}
        </ToolButton>
      </div>
    </Block>
  )
}

/** Browsers Zak cannot read: their own export, then the file. */
function FromFile({ fail }: { fail: (err: unknown) => void }): JSX.Element {
  const [done, setDone] = useState<string | null>(null)
  const choose = (): void => {
    callInternal('welcome/importBookmarks', null)
      .then((r) => r && setDone(t('Importé : {what}.', { what: plural(r.favorites, '{n} favori', '{n} favoris') })))
      .catch(fail)
  }
  return (
    <>
      <Block testId="import-guide">
        <h2 className="m-0 text-[14px] font-medium">{t('Importer tes favoris depuis un fichier')}</h2>
        <Instructions
          steps={[
            <div key="export" className="flex flex-col gap-1.5">
              {t('Dans ton navigateur, exporte tes favoris :')}
              <span>
                <b className="font-medium">Safari</b> : {t('menu Fichier → Exporter. Si tu obtiens un fichier .zip, ouvre-le pour trouver tes signets.')}
              </span>
              <span>
                <b className="font-medium">Firefox</b> : {t('Marque-pages → Gérer les marque-pages → Importation et sauvegarde → Exporter en HTML.')}
              </span>
            </div>,
            t('Reviens ici et choisis le fichier .html obtenu.')
          ]}
        />
        {done && (
          <div role="status">
            <Success className="text-[13px]">{done}</Success>
          </div>
        )}
        <div>
          <ToolButton kind={done ? undefined : 'primary'} icon="folder-open" onClick={choose}>
            {t('Choisir le fichier…')}
          </ToolButton>
        </div>
      </Block>
      <PasswordsHelp fail={fail} />
    </>
  )
}

/** Passwords only come through the file the other browser exports: it keeps them encrypted for itself. */
function PasswordsHelp({ browser, fail }: { browser?: ImportSource; fail: (err: unknown) => void }): JSX.Element {
  const [count, setCount] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  const address = browser && PASSWORD_PAGES[browser.id]
  const choose = (): void => {
    callInternal('welcome/importPasswords', null)
      .then((r) => r && setCount(r.count))
      .catch(fail)
  }
  return (
    <Block testId="passwords-guide">
      <h2 className="m-0 text-[14px] font-medium">{t('Et tes mots de passe ?')}</h2>
      <Instructions
        steps={[
          address ? (
            <div key="page" className="flex flex-col items-start gap-2">
              {t('Ouvre {browser} et colle cette adresse :', { browser: browser.browser })}
              <span className="flex flex-wrap items-center gap-2">
                <code className="rounded-md bg-field px-2 py-1 font-mono text-[11px] select-all">{address}</code>
                <ToolButton
                  icon="copy"
                  onClick={() =>
                    void navigator.clipboard.writeText(address).then(() => {
                      setCopied(true)
                      window.setTimeout(() => setCopied(false), 1500)
                    })
                  }
                >
                  {copied ? t('Copié') : t('Copier')}
                </ToolButton>
              </span>
            </div>
          ) : (
            t('Dans ton ancien navigateur, ouvre les réglages des mots de passe.')
          ),
          t('Clique sur « Exporter les mots de passe » et enregistre le fichier .csv.'),
          t('Reviens ici, choisis ce fichier, puis supprime-le : tes mots de passe y sont écrits en clair. Dans Zak, ils sont chiffrés.')
        ]}
      />
      {count !== null && (
        <div role="status">
          <Success className="text-[13px]">{plural(count, '{n} mot de passe importé. Pense à supprimer le fichier.', '{n} mots de passe importés. Pense à supprimer le fichier.')}</Success>
        </div>
      )}
      <div>
        <ToolButton icon="key-round" onClick={choose}>
          {t('Choisir le fichier CSV…')}
        </ToolButton>
      </div>
    </Block>
  )
}

/** Same words as Réglages → Extensions. */
const TOOL_TEXTS: Record<ZakToolId, { name: string; detail: string }> = {
  screenshot: { name: t('Capture d’écran'), detail: t('Une zone, la page visible ou toute la page.') },
  record: { name: t('Enregistrement de l’écran'), detail: t('Ton écran, ta voix et ta caméra.') },
  translate: { name: t('Traduction'), detail: t('Lis et écris dans une autre langue.') },
  colors: { name: t('Couleurs'), detail: t('Une couleur au pixel près, et la charte graphique d’un site.') },
  resources: { name: t('Ressources'), detail: t('Garde un post, un article ou un repo, avec tes tags.') },
  cookies: { name: t('Cookies'), detail: t('Plus de bandeaux de cookies : Zak y répond pour toi.') }
}

const setToolEnabled = (tool: ZakToolId, enabled: boolean): Promise<ToolsSettings> => {
  switch (tool) {
    case 'screenshot':
      return callInternal('extensions/setScreenshot', { enabled })
    case 'record':
      return callInternal('extensions/setRecord', { enabled })
    case 'translate':
      return callInternal('extensions/setTranslate', { enabled })
    case 'colors':
      return callInternal('extensions/setColors', { enabled })
    case 'resources':
      return callInternal('extensions/setResources', { enabled })
    case 'cookies':
      return callInternal('extensions/setCookies', { enabled })
  }
}

function ToolsStep({ fail }: StepProps): JSX.Element {
  const [tools, setTools] = useState<ToolsSettings | null>(null)
  const [bar, setBar] = useState<ExtensionBarSettings | null>(null)
  useEffect(() => {
    callInternal('extensions/tools', null).then(setTools).catch(fail)
    callInternal('extensions/bar', null).then(setBar).catch(fail)
    // Once, when the step shows: `fail` is new at every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  if (!tools || !bar) return <></>
  return (
    <>
      <BarPreview
        items={barItems(tools, [])}
        bar={bar}
        hint={t('Glisse une icône pour changer l’ordre : c’est celui de la barre, en haut de la fenêtre.')}
        onChange={(next) => {
          setBar(next)
          callInternal('extensions/setBar', next).catch(fail)
        }}
      />
      <ul className="m-0 flex list-none flex-col p-0" aria-label={t('Outils Zak')}>
        {ZAK_TOOL_IDS.map((id) => {
          const { name, detail } = TOOL_TEXTS[id]
          const on = tools[id].enabled
          return (
            <li key={id} data-tool-id={id} className="flex items-center gap-[13px] border-b border-cream-edge py-3 first:border-t">
              <span className={on ? '' : 'opacity-60'}>
                <SignatureIcon tool={id} size={34} />
              </span>
              <div className={`min-w-0 flex-1 ${on ? '' : 'opacity-60'}`}>
                <h2 className="m-0 text-[13px] font-medium">{name}</h2>
                <p className="m-0 mt-0.5 text-[12px] text-cream-sub">{detail}</p>
              </div>
              <Switch
                role="switch"
                label={on ? t('Désactiver {name}', { name }) : t('Activer {name}', { name })}
                on={on}
                onChange={(enabled) => void setToolEnabled(id, enabled).then(setTools).catch(fail)}
              />
            </li>
          )
        })}
      </ul>
      <p className="m-0 text-[12px] text-cream-sub">
        {t('Les extensions Chrome (Dashlane, uBlock Origin…) s’installent depuis le Chrome Web Store, dans Réglages → Extensions.')}
      </p>
    </>
  )
}

/** The appearance and the layout, changed live (zak://appearance does the same). */
function useAppearance(fail: (err: unknown) => void): [AppearanceState | null, (patch: Partial<AppearanceState>) => void] {
  const [look, setLook] = useState<AppearanceState | null>(null)
  useEffect(() => {
    callInternal('appearance/get', null).then(setLook).catch(fail)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return [look, (patch) => setLook((s) => (s ? { ...s, ...patch } : s))]
}

function LayoutStep({ fail }: StepProps): JSX.Element {
  const [look, setLook] = useAppearance(fail)
  if (!look) return <></>
  const { side, tabs } = look.sidebar
  const set = (patch: Partial<Pick<SidebarLayout, 'side' | 'tabs'>>): void => {
    setLook({ sidebar: { ...look.sidebar, ...patch } })
    callInternal('appearance/setLayout', patch).catch(fail)
  }
  return (
    <>
      <Choice label={t('Barre latérale (favoris)')}>
        <Card on={side === 'left'} onClick={() => set({ side: 'left' })}>
          <MiniWindow side="left" tabs={tabs} />
          {t('À gauche')}
        </Card>
        <Card on={side === 'right'} onClick={() => set({ side: 'right' })}>
          <MiniWindow side="right" tabs={tabs} />
          {t('À droite')}
        </Card>
      </Choice>
      <Choice label={t('Onglets')}>
        <Card on={tabs === 'top'} onClick={() => set({ tabs: 'top' })}>
          <MiniWindow side={side} tabs="top" />
          {t('En haut')}
        </Card>
        <Card on={tabs === 'sidebar'} onClick={() => set({ tabs: 'sidebar' })}>
          <MiniWindow side={side} tabs="sidebar" />
          {t('Dans la barre latérale')}
        </Card>
      </Choice>
      <p className="m-0 text-[12px] text-cream-sub">
        {t('Pour ajouter un favori, glisse un onglet dans la barre latérale ou clique sur ★.')} {t('Replier la barre latérale :')} <Kbd>{isMac ? '⌘ B' : 'Ctrl+B'}</Kbd>
      </p>
    </>
  )
}

function Choice({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div>
      <h2 className="m-0 mb-2.5 text-[13px] font-medium">{label}</h2>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-3">
        {children}
      </div>
    </div>
  )
}

/** Zak's window in a few shapes: favorites (squares), tabs (bars), the page. */
function MiniWindow({ side, tabs }: Pick<SidebarLayout, 'side' | 'tabs'>): JSX.Element {
  const bar = (
    <span className="flex w-[26%] flex-col gap-1 p-1.5">
      <span className="grid grid-cols-3 gap-1">
        {[0, 1, 2].map((i) => (
          <span key={i} className="aspect-square rounded-[3px] bg-iris" />
        ))}
      </span>
      {tabs === 'sidebar' && (
        <>
          <span className="mt-1 h-[7px] rounded-[3px] bg-cream" />
          <span className="h-[7px] rounded-[3px] bg-frame-3" />
          <span className="h-[7px] rounded-[3px] bg-frame-3" />
        </>
      )}
    </span>
  )
  return (
    <span aria-hidden className="mb-3 flex h-[104px] w-full flex-col overflow-hidden rounded-[8px] bg-frame">
      <span className="flex h-[14px] shrink-0 items-end gap-1 px-2">
        {tabs === 'top' && (
          <>
            <span className="h-[10px] w-[22%] rounded-t-[3px] bg-cream" />
            <span className="mb-[2px] h-[7px] w-[18%] rounded-[3px] bg-frame-3" />
            <span className="mb-[2px] h-[7px] w-[18%] rounded-[3px] bg-frame-3" />
          </>
        )}
      </span>
      <span className="flex min-h-0 flex-1">
        {side === 'left' && bar}
        <span className={`mb-1.5 flex flex-1 flex-col gap-1.5 rounded-[5px] bg-cream p-2 ${side === 'left' ? 'mr-1.5' : 'ml-1.5'}`}>
          <span className="h-[7px] w-3/5 rounded-full bg-cream-edge" />
          <span className="h-[5px] w-full rounded-full bg-cream-2" />
          <span className="h-[5px] w-4/5 rounded-full bg-cream-2" />
        </span>
        {side === 'right' && bar}
      </span>
    </span>
  )
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')

function ColorsStep({ fail }: StepProps): JSX.Element {
  const [look, setLook] = useAppearance(fail)
  const [scheme, setScheme] = useState<ColorScheme>(darkQuery.matches ? 'dark' : 'light')
  const [custom, setCustom] = useState(false)
  const send = useCoalescedSend(fail)
  useEffect(() => {
    const onScheme = (): void => setScheme(darkQuery.matches ? 'dark' : 'light')
    darkQuery.addEventListener('change', onScheme)
    return () => darkQuery.removeEventListener('change', onScheme)
  }, [])
  if (!look) return <></>

  const change = (patch: AppearancePatch): void => {
    setLook({ appearance: applyLocally(look.appearance, patch) })
    send(patch)
  }
  const shown = { ...DEFAULT_COLORS[scheme], ...look.appearance.colors[scheme] }
  const seeds: PaletteSeeds = { frame: shown.frame, panel: shown.cream, accent: shown.iris }
  const pickers: { seed: keyof PaletteSeeds; label: string }[] = [
    { seed: 'frame', label: t('Cadre') },
    { seed: 'panel', label: t('Panneau') },
    { seed: 'accent', label: t('Accent') }
  ]
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-[13px] font-medium">{t('Mode')}</span>
        <Segmented<GeneralSettings['theme']>
          label={t('Mode')}
          value={look.theme}
          options={[
            { value: 'light', label: t('Clair') },
            { value: 'dark', label: t('Sombre') },
            { value: 'system', label: t('Système') }
          ]}
          onChange={(theme) => {
            setLook({ theme })
            callInternal('appearance/setTheme', { theme }).catch(fail)
          }}
          className="w-[270px]"
        />
      </div>
      <PalettePicker appearance={look.appearance} scheme={scheme} onPick={(id) => change(palettePatch(id))} />
      <div>
        <ToolButton icon="palette" onClick={() => setCustom(!custom)}>
          {t('Composer le mien')}
        </ToolButton>
      </div>
      {custom && (
        <Block testId="custom-colors">
          <div className="flex flex-wrap gap-6">
            {pickers.map(({ seed, label }) => (
              <label key={seed} className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="color"
                  aria-label={label}
                  value={seeds[seed]}
                  onChange={(e) => change({ colors: { [scheme]: paletteFrom({ ...seeds, [seed]: e.target.value }) } })}
                  className="h-9 w-12 cursor-pointer rounded-[8px] border border-cream-edge bg-transparent p-0.5"
                />
                {label}
              </label>
            ))}
          </div>
          <p className="m-0 text-[12px] text-cream-sub">
            {scheme === 'dark'
              ? t('Trois couleurs suffisent, Zak accorde les autres. Tu modifies le mode sombre ; passe en clair pour l’autre.')
              : t('Trois couleurs suffisent, Zak accorde les autres. Tu modifies le mode clair ; passe en sombre pour l’autre.')}{' '}
            <a href={APPEARANCE_PAGE_URL} target="_blank" rel="noreferrer" className="text-iris-text">
              {t('Régler chaque couleur et les polices')}
            </a>
          </p>
        </Block>
      )}
    </>
  )
}

function DailyStep({ state, setState, fail }: StepProps): JSX.Element {
  const makeDefault = (): void => {
    callInternal('welcome/makeDefaultBrowser', null)
      .then((defaultBrowser) => setState({ defaultBrowser }))
      .catch(fail)
  }
  // macOS and Windows ask in a window of their own: the answer is read when coming back.
  useEffect(() => {
    const check = (): void => void callInternal('welcome/state', null).then(({ defaultBrowser }) => setState({ defaultBrowser })).catch(() => {})
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <>
      {state.defaultBrowser !== 'unavailable' && (
        <Block>
          <h2 className="m-0 text-[14px] font-medium">{t('Navigateur par défaut')}</h2>
          {state.defaultBrowser === 'default' ? (
            <div role="status">
              <Success className="text-[13px]">{t('Les liens ouverts depuis les autres applications arrivent dans Zak.')}</Success>
            </div>
          ) : (
            <>
              <p className="m-0 text-cream-sub">{t('Les liens de tes e-mails et de tes messages s’ouvriront dans Zak. Ton ordinateur te demandera de confirmer.')}</p>
              <div>
                <ToolButton onClick={makeDefault}>{t('Définir par défaut')}</ToolButton>
              </div>
            </>
          )}
        </Block>
      )}
      <Block>
        <h2 className="m-0 text-[14px] font-medium">{t('Moteur de recherche')}</h2>
        <div role="radiogroup" aria-label={t('Moteur de recherche')} className="grid grid-cols-2 gap-2.5 min-[560px]:grid-cols-3">
          {(Object.keys(SEARCH_ENGINES) as SearchEngine[]).map((engine) => (
            <Card
              key={engine}
              on={state.searchEngine === engine}
              onClick={() => {
                setState({ searchEngine: engine })
                callInternal('welcome/setSearchEngine', { searchEngine: engine }).catch(fail)
              }}
            >
              {SEARCH_ENGINES[engine].label}
            </Card>
          ))}
        </div>
      </Block>
    </>
  )
}

function ReadyStep(): JSX.Element {
  const tips: { icon: ToolIconName; title: string; detail: string; keys: string }[] = [
    { icon: 'search', title: t('Ouvrir un site'), detail: t('Une barre au milieu de la fenêtre : tape un site ou une recherche.'), keys: isMac ? '⌘ T' : 'Ctrl+T' },
    {
      icon: 'sparkles',
      title: t('Assistant IA'),
      detail: t('Il lit la page avec toi et télécharge ses documents, avec ton compte ChatGPT.'),
      keys: isMac ? '⌘ ⇧ A' : t('Ctrl+Maj+A')
    },
    { icon: 'app-window', title: t('Deux pages côte à côte'), detail: t('Glisse un onglet sur un autre pour partager la fenêtre.'), keys: '' },
    { icon: 'lock-keyhole', title: t('Navigation privée'), detail: t('Une fenêtre qui oublie tout quand tu la fermes.'), keys: isMac ? '⌘ ⇧ N' : t('Ctrl+Maj+N') }
  ]
  return (
    <>
      <ul className="m-0 flex list-none flex-col p-0">
        {tips.map((tip) => (
          <li key={tip.icon} className="flex items-center gap-[13px] border-b border-cream-edge py-3.5 first:border-t">
            <ToolMark icon={tip.icon} />
            <div className="min-w-0 flex-1">
              <h2 className="m-0 text-[13px] font-medium">{tip.title}</h2>
              <p className="m-0 mt-0.5 text-[12px] text-cream-sub">{tip.detail}</p>
            </div>
            {tip.keys && <Kbd>{tip.keys}</Kbd>}
          </li>
        ))}
      </ul>
      <p className="m-0 flex items-center gap-1.5 text-[12px] text-cream-sub">
        <ToolIcon name="info" size={14} />
        {t('Pour revoir ces étapes : menu Aide → « Premiers pas avec Zak ».')}
      </p>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WelcomePage />
  </StrictMode>
)
