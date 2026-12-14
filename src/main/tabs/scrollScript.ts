/// <reference lib="dom" />
/**
 * Page scroll indicator (CLAUDE.md §7): the page's own vertical scrollbar is hidden (user CSS in
 * TabManager) and the chrome UI draws a thin one in the gutter next to the page. This script, run
 * in an isolated world (tabs get no preload, §3), reports the page's scroll position through
 * `console.debug('zakscroll:<nonce>:<top>,<height>,<viewport>')` (DevTools hides debug messages by
 * default), once per frame at most, when it changes. Same nonce scheme as the passwords script.
 */
export const SCROLL_WORLD_ID = 2002

export const SCROLL_PREFIX = 'zakscroll:'

export function scrollScript(nonce: string): string {
  return `(${install.toString()})(${JSON.stringify(nonce)})`
}

/** Scrolls the page to `top` (CSS px), in the same isolated world. */
export function scrollToScript(top: number, smooth: boolean): string {
  const behavior = smooth ? 'smooth' : 'instant'
  return `(document.scrollingElement || document.documentElement).scrollTo({ top: ${Math.max(0, Math.round(top))}, behavior: '${behavior}' })`
}

// ─── Below: page code (no imports, no closures over module scope) ──────────────────────────────

interface State {
  nonce: string
  last: string
  pending: boolean
  schedule: (force?: boolean) => void
}

function install(nonce: string): void {
  const g = globalThis as unknown as { __zakScroll?: State }
  if (g.__zakScroll) {
    g.__zakScroll.nonce = nonce
    g.__zakScroll.schedule(true)
    return
  }
  const state: State = { nonce, last: '', pending: false, schedule: () => {} }
  g.__zakScroll = state

  const root = document.documentElement
  let locked = false
  let lockDirty = true
  const measure = (): void => {
    state.pending = false
    const el = document.scrollingElement ?? root
    if (lockDirty) {
      // A page that doesn't scroll (overflow hidden, a modal open…): no indicator.
      locked = getComputedStyle(el).overflowY === 'hidden' || getComputedStyle(document.body ?? el).overflowY === 'hidden'
      lockDirty = false
    }
    const viewport = Math.round(el.clientHeight)
    const height = locked ? viewport : Math.round(el.scrollHeight)
    const message = `${Math.round(el.scrollTop)},${height},${viewport}`
    if (message === state.last) return
    state.last = message
    console.debug(`zakscroll:${state.nonce}:${message}`)
  }
  state.schedule = (force) => {
    if (force) {
      state.last = ''
      lockDirty = true
    }
    if (state.pending) return
    state.pending = true
    requestAnimationFrame(measure)
  }
  const schedule = (): void => state.schedule()
  const refresh = (): void => {
    lockDirty = true
    schedule()
  }
  const onScroll = (): void => {
    // A scroll event while cached as locked (e.g., `:has()` lock released without html/body mutation) re-checks once.
    if (locked) lockDirty = true
    schedule()
  }
  addEventListener('scroll', onScroll, { passive: true })
  addEventListener('resize', refresh)
  const resize = new ResizeObserver(refresh)
  resize.observe(root)
  let body: HTMLElement | null = null
  const mutations = new MutationObserver(() => {
    if (body !== document.body) watchRoots()
    refresh()
  })
  const watchRoots = (): void => {
    if (body) resize.unobserve(body)
    body = document.body
    mutations.disconnect()
    // Every attribute of <html> and <body>: scroll locks also come as data-* (Radix / shadcn's
    // data-scroll-locked), not only class or style.
    const attributes = { attributes: true }
    mutations.observe(root, { ...attributes, childList: true })
    if (body) {
      resize.observe(body)
      mutations.observe(body, attributes)
    }
  }
  watchRoots()
  schedule()
}
