import '../lib/lang'
import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { locale, plural, t } from '@shared/i18n'
import { matchesResource, type Resource, type ResourceKind, type ResourcesPageState, type ResourceSummary } from '@shared/resources'
import { MarkdownImages, MarkdownMessage } from '../components/ai/MarkdownMessage'
import { ToolIcon, type ToolIconName } from '../tools/icons'
import { TagField } from '../tools/TagField'
import { Caption, Empty, IconButton, inputClass, Note, Notice, PageHead, Pill, Segmented, ToolButton, ToolMark, ToolPage } from '../tools/ui'
import { callInternal } from './api'
import '../styles.css'

const isMac = navigator.platform.startsWith('Mac')

const KIND_ICONS: Record<ResourceKind, ToolIconName> = { tweet: 'at-sign', repo: 'braces', page: 'file-text' }
const kindName = (kind: ResourceKind): string => ({ tweet: t('Post X'), repo: t('Repo GitHub'), page: t('Page') })[kind]
const dateOf = (time: number): string => new Date(time).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' })

/** `#r=<id>`: one resource; anything else: the list. */
const idOf = (hash: string): string | null => {
  const id = /^#r=(.+)$/.exec(hash)?.[1]
  return id ? decodeURIComponent(id) : null
}

type Run = (promise: Promise<unknown>, done?: string) => Promise<boolean>

/**
 * zak://resources (CLAUDE.md §6.8): what was kept, by words, tags and kind; one of them with its
 * copy, its tags and note, its links and its Markdown.
 */
function ResourcesPage(): JSX.Element {
  const [state, setState] = useState<ResourcesPageState | null>(null)
  const [id, setId] = useState(idOf(location.hash))
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(() => {
    callInternal('resources/state', null)
      .then(setState)
      .catch((err) => setError(String(err)))
  }, [])
  useEffect(() => {
    refresh()
    const onHash = (): void => {
      setId(idOf(location.hash))
      setError(null)
      window.scrollTo(0, 0)
    }
    window.addEventListener('focus', refresh)
    window.addEventListener('hashchange', onHash)
    return () => {
      window.removeEventListener('focus', refresh)
      window.removeEventListener('hashchange', onHash)
    }
  }, [refresh])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 3000)
    return () => clearTimeout(timer)
  }, [notice])

  const run: Run = async (promise, done) => {
    setError(null)
    try {
      await promise
      if (done) setNotice(done)
      refresh()
      return true
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err).replace(/^Error: /, ''))
      return false
    }
  }

  return (
    <ToolPage>
      {id ? (
        <Detail key={id} id={id} state={state} run={run} setNotice={setNotice} messages={<Notice notice={notice} error={error} />} />
      ) : (
        <List state={state} run={run} messages={<Notice notice={notice} error={error} />} />
      )}
    </ToolPage>
  )
}

function List({ state, run, messages }: { state: ResourcesPageState | null; run: Run; messages: JSX.Element }): JSX.Element {
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<ResourceKind | 'all'>('all')
  const [tags, setTags] = useState<string[]>([])
  const all = state?.resources ?? []
  const shown = useMemo(() => all.filter((r) => matchesResource(r, { query, tags, kind: kind === 'all' ? undefined : kind })), [all, query, tags, kind])
  // A chosen tag that no resource has any more (the last one was changed) must not hide everything.
  useEffect(() => {
    if (state) setTags((chosen) => chosen.filter((tag) => state.tags.some((other) => other.name === tag)))
  }, [state])

  return (
    <>
      <PageHead caption={t('Ta bibliothèque')} title={t('Ressources')} sub={t('Ce que tu veux garder, avec une copie qui reste si l’original disparaît.')} />
      {messages}
      {state && <ClaudeLine on={state.mcp} />}
      {all.length > 0 && (
        <div className="mb-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('Rechercher dans tes ressources')}
              aria-label={t('Rechercher dans tes ressources')}
              className={`${inputClass} !w-auto min-w-[200px] flex-1`}
            />
            <Segmented
              label={t('Type de ressource')}
              value={kind}
              onChange={setKind}
              options={[
                { value: 'all', label: t('Tout') },
                { value: 'page', label: t('Pages') },
                { value: 'tweet', label: t('Posts X') },
                { value: 'repo', label: t('Repos GitHub') }
              ]}
            />
          </div>
          {state!.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('Filtrer par tag')}>
              {state!.tags.map(({ name, count }) => {
                const on = tags.includes(name)
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={on}
                    data-testid="tag-filter"
                    onClick={() => setTags(on ? tags.filter((tag) => tag !== name) : [...tags, name])}
                    className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] ${on ? 'border-iris bg-iris-bg text-iris-text' : 'border-cream-edge bg-transparent text-cream-sub hover:bg-raised hover:text-cream-ink'}`}
                  >
                    {name} · {count}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}

      {state && all.length === 0 && (
        <Empty icon="bookmark">
          <p className="m-0 max-w-[440px] leading-[1.6]">
            {t('Rien pour l’instant. Sur une page, un post ou un repo : {shortcut}, l’icône de la barre ou le clic droit. Un clic droit marche aussi sur un lien.', { shortcut: isMac ? '⌘⇧S' : t('Ctrl+Maj+S') })}
          </p>
        </Empty>
      )}
      {all.length > 0 && shown.length === 0 && <Empty icon="search">{t('Aucune ressource ne correspond.')}</Empty>}

      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {shown.map((r) => (
          <Row key={r.id} r={r} run={run} />
        ))}
      </ul>
      {all.length > 0 && (
        <Note icon="lock-keyhole" className="mt-5">
          {t('Tout reste sur ton ordinateur, sauf les ressources que tu mets en ligne.')}
        </Note>
      )}
    </>
  )
}

/** Whether Claude can read them, and where to connect it. */
function ClaudeLine({ on }: { on: boolean }): JSX.Element {
  return (
    <div data-testid="resources-mcp" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[9px] border border-cream-edge px-3.5 py-[9px] text-[12px]">
      <ToolIcon name="sparkles" size={14} />
      <span className="min-w-0 flex-1 text-cream-sub">
        {on
          ? t('Les agents connectés à Zak peuvent les lire. Demande par exemple à Claude : « fais un skill avec mes ressources taguées design ».')
          : t('Connecte Claude à Zak pour qu’il s’en serve : créer un skill, nourrir la mémoire d’un projet…')}
      </span>
      {!on && (
        <a href="zak://settings/#mcp" className="text-iris-text">
          {t('Connecter Claude')}
        </a>
      )}
    </div>
  )
}

function Tags({ tags }: { tags: string[] }): JSX.Element {
  return (
    <>
      {tags.map((tag) => (
        <span key={tag} className="rounded-md bg-iris-bg px-1.5 py-0.5 text-[10px] text-iris-text">
          {tag}
        </span>
      ))}
    </>
  )
}

function Row({ r, run }: { r: ResourceSummary; run: Run }): JSX.Element {
  return (
    <li data-testid="resource" className="flex items-start gap-3 rounded-[12px] border border-cream-edge bg-raised p-4">
      <ToolMark icon={KIND_ICONS[r.kind]} />
      <div className="min-w-0 flex-1">
        <h2 className="m-0 truncate text-[14px] font-medium">
          <a href={`#r=${r.id}`} className="text-cream-ink no-underline hover:underline" title={r.title}>
            {r.title}
          </a>
        </h2>
        <p className="m-0 mt-0.5 truncate text-[11px] text-cream-sub">
          {[r.host, r.kind === 'repo' ? '' : r.author, dateOf(r.createdAt)].filter(Boolean).join(' · ')}
        </p>
        {(r.note || r.excerpt) && <p className="m-0 mt-2 line-clamp-2 text-[12px] leading-[1.55] [overflow-wrap:anywhere]">{r.note || r.excerpt}</p>}
        {(r.tags.length > 0 || r.shareLink || !r.captured) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <Tags tags={r.tags} />
            {r.shareLink && <Pill>{t('En ligne')}</Pill>}
            {!r.captured && <Pill>{t('Adresse seule')}</Pill>}
          </div>
        )}
      </div>
      <div className="flex shrink-0 gap-0.5">
        <IconButton icon="link" label={t('Copier le lien Zak')} small onClick={() => void run(callInternal('resources/copy', { id: r.id, what: 'link' }), t('Lien copié'))} />
        <IconButton icon="copy" label={t('Copier le Markdown')} small onClick={() => void run(callInternal('resources/copy', { id: r.id, what: 'markdown' }), t('Markdown copié'))} />
      </div>
    </li>
  )
}

function Detail(props: { id: string; state: ResourcesPageState | null; run: Run; setNotice: (text: string) => void; messages: JSX.Element }): JSX.Element {
  const { id, state, run, setNotice } = props
  const [loaded, setLoaded] = useState<{ resource: Resource; pictures: Record<number, string> } | null | undefined>(undefined)
  const [note, setNote] = useState('')
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState<'share' | 'refresh' | null>(null)
  const [confirming, setConfirming] = useState<'remove' | 'unshare' | 'share' | null>(null)
  const written = useRef({ note: '', title: '' })

  const load = useCallback(async () => {
    const next = await callInternal('resources/get', { id })
    setLoaded(next)
    if (next) {
      written.current = { note: next.resource.note, title: next.resource.title }
      setNote(next.resource.note)
      setTitle(next.resource.title)
    }
  }, [id])
  useEffect(() => {
    load().catch(() => setLoaded(null))
  }, [load])

  // Kept as it is typed.
  useEffect(() => {
    if (!loaded || (note === written.current.note && title === written.current.title)) return
    const timer = setTimeout(() => {
      written.current = { note, title }
      void run(callInternal('resources/update', { id, note, title }))
    }, 400)
    return () => clearTimeout(timer)
  }, [note, title, loaded, id])

  const back = (
    <a href="#" className="mb-4 flex w-fit items-center gap-1.5 text-[12px] text-cream-sub no-underline hover:text-cream-ink">
      <ToolIcon name="arrow-left" size={14} />
      {t('Toutes les ressources')}
    </a>
  )
  if (loaded === undefined) return <>{back}</>
  if (loaded === null) {
    return (
      <>
        {back}
        <Empty icon="bookmark">{t('Cette ressource n’existe plus dans ce Zak.')}</Empty>
      </>
    )
  }
  const { resource: r, pictures } = loaded
  const working = async (what: 'share' | 'refresh', job: Promise<unknown>, done?: string): Promise<void> => {
    setBusy(what)
    if (await run(job, done)) await load()
    setBusy(null)
  }
  const share = async (): Promise<void> => {
    setConfirming(null)
    let signedIn = true
    await working(
      'share',
      callInternal('resources/share', { id }).then((result) => {
        signedIn = result.signedIn
      })
    )
    if (!signedIn) setNotice(t('Connecte-toi à ton compte Zak, puis reviens ici.'))
    else if ((await callInternal('resources/get', { id }))?.resource.shareLink) setNotice(t('En ligne : lien copié'))
  }

  return (
    <article data-testid="resource-detail">
      {back}
      <header className="mb-4 min-w-0">
        <Caption>{kindName(r.kind)}</Caption>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-label={t('Titre')}
          className="mt-1.5 w-full min-w-0 rounded-md border-0 bg-transparent p-0 font-serif text-[26px] leading-[1.2] font-medium tracking-[-0.03em] text-cream-ink"
        />
        <p className="m-0 mt-1.5 text-[12px] text-cream-sub [overflow-wrap:anywhere]">
          {[r.author, dateOf(r.createdAt)].filter(Boolean).join(' · ')}
          {' · '}
          <a href={r.url} target="_blank" rel="noreferrer" className="text-iris-text">
            {r.url.replace(/^https?:\/\/(www\.)?/, '')}
          </a>
        </p>
      </header>
      {props.messages}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <ToolButton kind="primary" icon="link" onClick={() => void run(callInternal('resources/copy', { id, what: 'link' }), t('Lien copié'))}>
          {t('Copier le lien Zak')}
        </ToolButton>
        <ToolButton icon="copy" onClick={() => void run(callInternal('resources/copy', { id, what: 'markdown' }), t('Markdown copié'))}>
          {t('Copier le Markdown')}
        </ToolButton>
        <ToolButton
          icon="download"
          onClick={() =>
            void run(
              callInternal('resources/download', { id }).then((path) => {
                if (path) setNotice(t('Fichier enregistré'))
              })
            )
          }
        >
          {t('Télécharger le .md')}
        </ToolButton>
        <IconButton icon="globe" label={t('Copier l’adresse d’origine')} onClick={() => void run(callInternal('resources/copy', { id, what: 'url' }), t('Adresse copiée'))} />
        <IconButton icon="rotate-cw" label={r.shareLink ? t('Retire-la d’internet avant de refaire la copie') : t('Refaire la copie')} disabled={busy !== null || !!r.shareLink} onClick={() => void working('refresh', callInternal('resources/refresh', { id }), t('Copie refaite'))} />
        <IconButton icon="trash-2" label={t('Supprimer la ressource')} className="ml-auto" onClick={() => setConfirming('remove')} />
      </div>

      {confirming === 'remove' && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-[9px] border border-cream-edge px-3.5 py-3 text-[12px]">
          <span className="min-w-0 flex-1">{r.shareLink ? t('Supprimer cette ressource et sa copie ? Son lien en ligne cessera de marcher.') : t('Supprimer cette ressource et sa copie ?')}</span>
          <ToolButton
            kind="danger"
            onClick={() =>
              void run(callInternal('resources/remove', { id }), t('Ressource supprimée')).then((ok) => {
                if (ok) location.hash = ''
              })
            }
          >
            {t('Supprimer')}
          </ToolButton>
          <ToolButton kind="ghost" onClick={() => setConfirming(null)}>
            {t('Annuler')}
          </ToolButton>
        </div>
      )}

      <div data-testid="resource-online" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[9px] border border-cream-edge px-3.5 py-[9px] text-[12px]">
        <ToolIcon name="cloud" size={14} />
        {busy === 'share' || busy === 'refresh' ? (
          <span role="status" className="text-cream-sub">
            {busy === 'share' ? t('Mise en ligne…') : t('Nouvelle copie en cours…')}
          </span>
        ) : r.shareLink ? (
          <>
            <a href={r.shareLink} target="_blank" rel="noreferrer" className="min-w-0 truncate font-mono text-[11px] text-iris-text">
              {r.shareLink.replace(/^https?:\/\//, '')}
            </a>
            <span className="ml-auto flex flex-wrap items-center gap-2">
              {confirming === 'unshare' && <span>{t('Le lien cessera de marcher.')}</span>}
              <ToolButton
                kind={confirming === 'unshare' ? 'danger' : 'ghost'}
                onClick={() => {
                  if (confirming !== 'unshare') return setConfirming('unshare')
                  setConfirming(null)
                  void working('share', callInternal('resources/unshare', { id }), t('Ressource retirée de hellozak.com'))
                }}
              >
                {t('Retirer d’internet')}
              </ToolButton>
            </span>
          </>
        ) : (
          <>
            <span className="min-w-0 flex-1 text-cream-sub">
              {confirming === 'share'
                ? t('Toute personne qui a le lien pourra lire cette copie, sans ta note ni tes tags. Vérifie qu’elle ne contient rien de privé et que tu as le droit de la partager.')
                : t('Le lien Zak s’ouvre seulement dans ton Zak. Mets la copie en ligne pour l’ouvrir partout.')}
            </span>
            {r.captured && (
              <ToolButton kind={confirming === 'share' ? 'primary' : undefined} onClick={() => (confirming === 'share' ? void share() : setConfirming('share'))}>
                {confirming === 'share' ? t('Mettre en ligne') : t('Créer un lien en ligne')}
              </ToolButton>
            )}
          </>
        )}
      </div>

      <section className="mb-5 flex flex-col gap-3.5 rounded-[12px] border border-cream-edge bg-raised p-4">
        <TagField
          tags={r.tags}
          suggestions={state?.tags.map((tag) => tag.name) ?? []}
          onChange={(tags) => {
            setLoaded({ resource: { ...r, tags }, pictures })
            void run(callInternal('resources/update', { id, tags }))
          }}
        />
        <label className="flex flex-col gap-1.5 text-[11px] text-cream-sub">
          {t('Note')}
          <textarea
            rows={3}
            value={note}
            placeholder={t('Pourquoi tu la gardes, pour quel projet…')}
            onChange={(e) => setNote(e.target.value)}
            className={`${inputClass} resize-y leading-[1.55]`}
          />
        </label>
      </section>

      <section data-testid="resource-copy" aria-label={t('Copie')} className="text-[13.5px] leading-[1.65]">
        {r.content ? (
          <MarkdownImages.Provider value={pictures}>
            <MarkdownMessage content={r.content} reasoning={null} />
          </MarkdownImages.Provider>
        ) : (
          <Empty icon="file-text">{t('Seule l’adresse est gardée. « Refaire la copie » lit la page.')}</Empty>
        )}
      </section>
      {r.content && (
        <Note icon="info" className="mt-5">
          {t('Copie gardée sur ton ordinateur')} · {plural(r.images.length, '{n} image', '{n} images')}
        </Note>
      )}
    </article>
  )
}

document.title = t('Ressources')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ResourcesPage />
  </StrictMode>
)
