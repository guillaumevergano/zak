import '../lib/lang'
import { Fragment, StrictMode, useCallback, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { getLang, locale, t } from '@shared/i18n'
import { classifyNoteSection, compareVersions, parseNotes, type Inline, type NoteBlock, type NoteSection, type ReleaseNote, type UpdatesState } from '@shared/updates'
import { callInternal } from './api'
import '../styles.css'
import { ToolIcon } from '../tools/icons'
import { Empty, Note, PageHead, ToolButton, ToolPage } from '../tools/ui'

/** Opened automatically after an update (main opens zak://updates/?updated=1 once). */
const POST_UPDATE = new URLSearchParams(location.search).get('updated') === '1'

/**
 * zak://updates (CLAUDE.md §6.7, Mise à jour): what the update waiting brings, version by version,
 * read from the notes of its GitHub releases; « Redémarrer pour installer » once it is downloaded.
 * Nothing waiting: the notes of the installed version. Opened by the update's dialog and Aide →
 * « Nouveautés de Zak ».
 */
function UpdatesPage(): JSX.Element {
  const [state, setState] = useState<UpdatesState | null>(null)
  const [failed, setFailed] = useState(false)

  const refresh = useCallback(() => {
    callInternal('updates/state', null).then(
      (next) => {
        setState(next)
        setFailed(false)
      },
      () => setFailed(true)
    )
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  // The download goes on meanwhile (progress, then « Redémarrer pour installer »), and one can
  // start while the page is open: followed live unless this build has no updates.
  const updateState = state?.status.state
  const pollEvery = !updateState || updateState === 'unavailable' ? null : updateState === 'idle' ? 10_000 : 3000
  useEffect(() => {
    if (pollEvery === null) return
    const timer = setInterval(refresh, pollEvery)
    return () => clearInterval(timer)
  }, [pollEvery, refresh])

  if (!state) return <ToolPage className="!max-w-[680px]">{failed && <Empty icon="info">{t('Impossible de lire les notes de version.')}</Empty>}</ToolPage>

  const { status, current, releases, previousReleases } = state
  const newest = releases?.[0]
  const newerShown = newest !== undefined && compareVersions(newest.version, current) > 0
  const head =
    status.state === 'ready'
      ? { caption: t('Mise à jour'), title: t('Zak {version} est prêt', { version: status.version }), sub: t('Redémarre Zak pour l’installer. Sinon, elle s’installera à la prochaine fermeture.') }
      : status.state === 'downloading'
        ? {
            caption: t('Mise à jour'),
            title: t('Zak {version} se télécharge', { version: status.version }),
            sub:
              status.percent === null
                ? t('Zak te proposera de redémarrer une fois le téléchargement terminé.')
                : t('{percent} % — Zak te proposera de redémarrer une fois le téléchargement terminé.', { percent: status.percent })
          }
        : // Just updated, and nothing newer shown: the notes are the installed version's.
          POST_UPDATE && !newerShown
          ? {
              caption: t('Mise à jour installée'),
              title: t('Bienvenue dans Zak {version}', { version: current }),
              sub: t('Voici les nouveautés, améliorations et correctifs de cette version.')
            }
          : newest && newerShown
            ? {
                caption: t('Mise à jour'),
                title: t('Zak {version} est disponible', { version: newest.version }),
                // A build without updates (not published on GitHub Releases) won't fetch it.
                sub: status.state === 'unavailable' ? t('Version {version}.', { version: current }) : t('Elle se télécharge toute seule. Pour l’avoir tout de suite : Rechercher les mises à jour…')
              }
            : { caption: t('Mise à jour'), title: t('Zak est à jour'), sub: t('Version {version}. Voici ce qu’elle a apporté.', { version: current }) }

  return (
    <ToolPage className="!max-w-[680px]">
      <PageHead caption={head.caption} title={head.title} sub={head.sub}>
        {status.state === 'ready' && (
          <ToolButton kind="primary" icon="rotate-cw" testId="updates-install" onClick={() => void callInternal('updates/install', null)}>
            {t('Redémarrer pour installer')}
          </ToolButton>
        )}
      </PageHead>
      {releases === null ? (
        <section className="rounded-[12px] border border-cream-edge bg-raised p-5 text-[12px]">
          <p className="m-0 mb-3">{t('Impossible de lire les notes de version. Vérifie ta connexion.')}</p>
          <div className="flex flex-wrap gap-2">
            <ToolButton onClick={refresh}>{t('Réessayer')}</ToolButton>
            <a className="inline-flex items-center text-iris-text" href={state.allUrl} target="_blank" rel="noreferrer">
              {t('Toutes les versions sur GitHub')}
            </a>
          </div>
        </section>
      ) : (
        <>
          {getLang() !== 'en' && releases.length > 0 && (
            <Note icon="info" className="mb-4">
              {t('Les notes de version sont écrites en anglais.')}
            </Note>
          )}
          <div className="flex flex-col gap-4">
            {releases.map((release) => (
              <Release key={release.version} release={release} />
            ))}
          </div>
          {releases.length === 0 && <Empty icon="info">{t('Pas de notes pour cette version.')}</Empty>}
          {previousReleases.length > 0 && (
            <section className="mt-6 flex flex-col gap-2.5" aria-label={t('Versions précédentes')}>
              <h2 className="m-0 text-[13px] font-medium">{t('Versions précédentes')}</h2>
              {previousReleases.map((release) => (
                <PreviousRelease key={release.version} release={release} />
              ))}
            </section>
          )}
          <a className="mt-5 self-start text-[12px] text-iris-text" href={state.allUrl} target="_blank" rel="noreferrer">
            {t('Toutes les versions sur GitHub')}
          </a>
        </>
      )}
    </ToolPage>
  )
}

/** Below the rule: how to get the update, said on GitHub, not needed here. */
function shownBlocks(body: string): NoteBlock[] {
  const blocks = parseNotes(body)
  const rule = blocks.findIndex((b) => b.kind === 'rule')
  return rule === -1 ? blocks : blocks.slice(0, rule)
}

function formatDate(date: string | null): string | null {
  return date ? new Date(date).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' }) : null
}

function Release({ release }: { release: ReleaseNote }): JSX.Element {
  const shown = shownBlocks(release.body)
  const date = formatDate(release.date)
  return (
    <article data-testid="updates-release" className="rounded-[12px] border border-cream-edge bg-raised p-5 text-[13px] leading-[1.6]">
      <header className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="m-0 font-serif text-[20px] font-medium tracking-[-0.02em]">{t('Zak {version}', { version: release.version })}</h2>
        {date && <span className="text-[11px] text-cream-sub">{date}</span>}
      </header>
      {shown.map((block, i) => (
        <Block key={i} block={block} />
      ))}
    </article>
  )
}

/** A release older than what zak://updates shows: its notes open on click. */
function PreviousRelease({ release }: { release: ReleaseNote }): JSX.Element {
  const shown = shownBlocks(release.body)
  const date = formatDate(release.date)
  return (
    <details data-testid="updates-previous-release" className="rounded-[12px] border border-cream-edge bg-raised text-[13px] leading-[1.6]">
      <summary className="flex items-center gap-2 rounded-[12px] px-4 py-3 text-[12px]">
        <ToolIcon name="chevron-right" size={15} className="tool-chevron text-cream-sub" />
        <span className="font-medium">{t('Zak {version}', { version: release.version })}</span>
        {date && <span className="ml-auto text-[11px] text-cream-sub">{date}</span>}
      </summary>
      <div className="border-t border-cream-edge px-5 pt-1 pb-4">
        {shown.map((block, i) => (
          <Block key={i} block={block} />
        ))}
      </div>
    </details>
  )
}

function SectionPill({ section, children }: { section: Exclude<NoteSection, 'other'>; children: ReactNode }): JSX.Element {
  const look =
    section === 'features'
      ? 'bg-iris-bg text-iris-text'
      : section === 'fixes'
        ? 'bg-field text-cream-sub'
        : 'bg-field text-pink-button dark:text-pink-soft'
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-[0.06em] uppercase ${look}`}>
      {section === 'breaking' && <ToolIcon name="triangle-alert" size={12} />}
      {children}
    </span>
  )
}

function Block({ block }: { block: NoteBlock }): JSX.Element | null {
  switch (block.kind) {
    case 'heading': {
      const section = classifyNoteSection(block.text.map((part) => part.text).join(''))
      if (section === 'other') {
        return (
          <h3 className="m-0 mt-4 mb-1.5 text-[11px] font-medium tracking-[0.07em] text-cream-sub uppercase">
            <Text parts={block.text} />
          </h3>
        )
      }
      return (
        <h3 className="m-0 mt-4 mb-1.5" data-section={section}>
          <SectionPill section={section}>
            <Text parts={block.text} />
          </SectionPill>
        </h3>
      )
    }
    case 'paragraph':
      return (
        <p className="m-0 mb-2">
          <Text parts={block.text} />
        </p>
      )
    case 'list':
      return (
        <ul className="m-0 mb-2 flex list-disc flex-col gap-1.5 pl-5">
          {block.items.map((item, i) => (
            <li key={i}>
              <Text parts={item} />
            </li>
          ))}
        </ul>
      )
    case 'rule':
      return null
  }
}

function Text({ parts }: { parts: Inline[] }): JSX.Element {
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part.kind === 'bold' ? (
            <strong className="font-semibold">{part.text}</strong>
          ) : part.kind === 'code' ? (
            <code className="rounded bg-field px-1 font-mono text-[12px]">{part.text}</code>
          ) : part.kind === 'link' ? (
            <a className="text-iris-text" href={part.href} target="_blank" rel="noreferrer">
              {part.text}
            </a>
          ) : (
            part.text
          )}
        </Fragment>
      ))}
    </>
  )
}

document.title = t('Nouveautés de Zak')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UpdatesPage />
  </StrictMode>
)
