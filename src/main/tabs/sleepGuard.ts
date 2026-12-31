/// <reference lib="dom" />
/**
 * What keeps a background tab awake (CLAUDE.md §6.1), read in the page itself: text the user
 * typed and hasn't sent, a call or a camera, a floating video, or a site allowed to send
 * notifications (a messenger asleep would go silent; Chrome's Memory Saver spares them too).
 * Runs in an isolated world: the page neither sees it nor can fake it.
 */
export const SLEEP_WORLD_ID = 2006

/** Installed in every page: remembers the fields the user typed in (search boxes aside). */
export const TYPING_SCRIPT = `(${watchTyping.toString()})()`

/** Resolves to true when unloading the page would lose something. */
export const KEEP_AWAKE_SCRIPT = `(${mustStayAwake.toString()})()`

// ─── Below: page code (no imports, no closures over module scope) ──────────────────────────────

function watchTyping(): void {
  const g = globalThis as unknown as { __zakTyped?: Set<WeakRef<Element>> }
  if (g.__zakTyped) return
  const typed = (g.__zakTyped = new Set())
  const seen = new WeakSet<Element>()
  document.addEventListener(
    'input',
    (e) => {
      const el = e.composedPath()[0]
      if (!e.isTrusted || !(el instanceof Element) || seen.has(el)) return
      if (el.matches('[type=search], [role=searchbox], [role=combobox]') || el.closest('[role=search]')) return
      seen.add(el)
      typed.add(new WeakRef(el))
    },
    true
  )
}

function mustStayAwake(): boolean {
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') return true
  if (document.pictureInPictureElement) return true
  // Calls and cameras play a live stream, often without any sound (muted, waiting for someone).
  for (const media of document.querySelectorAll<HTMLMediaElement>('video, audio')) {
    if (media.srcObject instanceof MediaStream && media.srcObject.active) return true
  }
  const typed = (globalThis as unknown as { __zakTyped?: Set<WeakRef<Element>> }).__zakTyped ?? new Set()
  for (const ref of typed) {
    const el = ref.deref()
    if (!el?.isConnected) typed.delete(ref)
    else if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : (el.textContent ?? '')).trim() !== '') return true
  }
  return false
}
