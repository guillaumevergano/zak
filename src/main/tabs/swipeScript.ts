/// <reference lib="dom" />
/**
 * Back / forward with a two-finger swipe on the trackpad, as in Chrome on macOS (§6.7). Chrome does
 * it outside the engine (HistorySwiper), so Electron doesn't have it: this script, run in an
 * isolated world of the page (tabs get no preload, §3), watches the wheel events. A gesture that
 * starts sideways, where nothing under the pointer can scroll that way any more, pulls an arrow in
 * from the edge of the page; past the threshold the arrow fills, and when the fingers (and the
 * momentum) stop, the page reports `console.debug('zakswipe:<nonce>:back|forward')` and the main
 * process navigates. Same nonce scheme as scrollScript.ts. Wheels over a cross-site frame never
 * reach the page: no swipe there.
 */
export const SWIPE_WORLD_ID = 2003

export const SWIPE_PREFIX = 'zakswipe:'

/** Installs the script, or tells the installed one where history can go now. */
export function swipeScript(nonce: string, canGoBack: boolean, canGoForward: boolean): string {
  return `(${install.toString()})(${JSON.stringify(nonce)}, ${canGoBack}, ${canGoForward})`
}

// ─── Below: page code (no imports, no closures over module scope) ──────────────────────────────

interface Swipe {
  nonce: string
  back: boolean
  forward: boolean
}

function install(nonce: string, back: boolean, forward: boolean): void {
  const g = globalThis as unknown as { __zakSwipe?: Swipe }
  if (g.__zakSwipe) {
    Object.assign(g.__zakSwipe, { nonce, back, forward })
    return
  }
  const state: Swipe = { nonce, back, forward }
  g.__zakSwipe = state

  /** Sideways distance (CSS px) to go back or forward. */
  const THRESHOLD = 160
  /** No wheel event for this long: the fingers and the momentum have stopped. */
  const END_MS = 180
  /** A pause longer than this starts a new gesture. */
  const GESTURE_GAP_MS = 300

  let lastEvent = -Infinity
  let mode: 'undecided' | 'swipe' | 'other' = 'other'
  let direction: 'back' | 'forward' = 'back'
  let pull = 0
  let startX = 0
  let startY = 0
  let endTimer = 0

  /** Something under the pointer can still scroll sideways that way: the gesture is a scroll. */
  const canScroll = (target: EventTarget | null, towardsLeft: boolean): boolean => {
    for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
      const max = el.scrollWidth - el.clientWidth
      if (max <= 1) continue
      const style = getComputedStyle(el)
      const scrollable = el === document.scrollingElement || el === document.body || /auto|scroll|overlay/.test(style.overflowX)
      if (!scrollable) continue
      // RTL pages count scrollLeft from 0 down to -max.
      const left = Math.abs(el.scrollLeft)
      const atStart = style.direction === 'rtl' ? left >= max - 1 : left <= 1
      const atEnd = style.direction === 'rtl' ? left <= 1 : left >= max - 1
      if (towardsLeft ? !atStart : !atEnd) return true
    }
    return false
  }

  // The arrow, in a closed shadow root: the page can neither see nor restyle it.
  let host: HTMLElement | null = null
  let arrow: HTMLElement | null = null
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const show = (): void => {
    if (!host) {
      host = document.createElement('zak-swipe')
      const root = host.attachShadow({ mode: 'closed' })
      root.innerHTML = `<style>
        :host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647; }
        div { position: absolute; top: 50%; width: 44px; height: 44px; margin-top: -22px; border-radius: 50%;
          display: grid; place-items: center; background: #f3edea; color: #2e1f2d; box-sizing: border-box;
          border: 1px solid #decfd6; transition: ${reduced ? 'none' : 'background-color 150ms, color 150ms'}; }
        div.armed { background: #c67afb; border-color: #c67afb; color: #fff; }
        svg { width: 20px; height: 20px; }
      </style><div><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg></div>`
      arrow = root.querySelector('div')
    }
    if (!host.isConnected) document.documentElement.append(host)
    const progress = Math.min(pull / THRESHOLD, 1)
    const offset = -52 + progress * 68 // from hidden to 16 px inside the edge
    const a = arrow!
    a.classList.toggle('armed', pull >= THRESHOLD)
    a.style.left = direction === 'back' ? `${offset}px` : ''
    a.style.right = direction === 'forward' ? `${offset}px` : ''
    a.style.transform = direction === 'forward' ? 'scaleX(-1)' : ''
    a.style.opacity = String(Math.min(1, progress * 1.6))
  }
  const hide = (): void => host?.remove()

  const end = (): void => {
    if (mode === 'swipe' && pull >= THRESHOLD) console.debug(`zakswipe:${state.nonce}:${direction}`)
    mode = 'other'
    pull = 0
    hide()
  }

  addEventListener(
    'wheel',
    (e: WheelEvent) => {
      const now = e.timeStamp
      const gap = now - lastEvent
      lastEvent = now
      // Pinch to zoom, line or page wheels (a mouse): never a swipe.
      if (e.ctrlKey || e.deltaMode !== 0) {
        mode = 'other'
        return
      }
      if (gap > GESTURE_GAP_MS) {
        if (mode === 'swipe') end()
        mode = 'undecided'
        startX = 0
        startY = 0
      }
      if (mode === 'undecided') {
        startX += e.deltaX
        startY += e.deltaY
        if (Math.abs(startX) + Math.abs(startY) < 6) return
        const sideways = Math.abs(startX) > Math.abs(startY) * 1.8
        direction = startX < 0 ? 'back' : 'forward'
        const allowed = direction === 'back' ? state.back : state.forward
        mode = sideways && allowed && !e.defaultPrevented && !canScroll(e.target, startX < 0) ? 'swipe' : 'other'
        if (mode === 'swipe') pull = Math.abs(startX)
      } else if (mode === 'swipe') {
        pull = Math.max(0, pull + (direction === 'back' ? -e.deltaX : e.deltaX))
      }
      if (mode !== 'swipe') return
      show()
      clearTimeout(endTimer)
      endTimer = window.setTimeout(end, END_MS)
    },
    // Bubbling, after the page's own handlers: a carousel or a map that takes the wheel (preventDefault) keeps it.
    { passive: true }
  )
  // A new page (or the same one, from the back-forward cache): no arrow left behind.
  addEventListener('pageshow', hide)
}
