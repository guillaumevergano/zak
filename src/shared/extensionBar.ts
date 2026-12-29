import type { ExtensionBarSettings } from './types'
import type { ToolAction } from './tools'

/**
 * Zak's tools share the bar with Chrome extensions (CLAUDE.md §6.8): same order, under
 * an id no Chrome extension can have (theirs are 32 letters a–p). Theirs can be hidden; a tool that
 * is on always shows its icon.
 */
export const TOOL_BAR_PREFIX = 'zak:'
const BAR_ACTIONS: readonly ToolAction[] = ['screenshot', 'record', 'colors', 'brand', 'resources']
export const toolBarId = (action: ToolAction): string => `${TOOL_BAR_PREFIX}${action}`
export const barToolOf = (id: string): ToolAction | null => {
  const action = id.startsWith(TOOL_BAR_PREFIX) ? id.slice(TOOL_BAR_PREFIX.length) : ''
  return (BAR_ACTIONS as readonly string[]).includes(action) ? (action as ToolAction) : null
}

export const DEFAULT_EXTENSION_BAR: ExtensionBarSettings = { order: [], hidden: [], icons: {} }

/** An icon of one's own given as an image (PNG/JPEG/WebP/GIF data: URL) rather than an emoji. */
export const isImageIcon = (icon: string): boolean => /^data:image\/(png|jpeg|webp|gif);base64,/.test(icon)
/** Room for a 128 px image (`tileImage`), with margin. */
const MAX_IMAGE_ICON = 400_000
/** An emoji, ZWJ sequences included; never a URL. */
const MAX_EMOJI_ICON = 32

const validIcon = (icon: unknown): icon is string =>
  typeof icon === 'string' &&
  icon.trim() !== '' &&
  (isImageIcon(icon) ? icon.length <= MAX_IMAGE_ICON : icon.length <= MAX_EMOJI_ICON && !/[:/<>]/.test(icon))

/** Items in the chosen order: the ones listed in `order` first, then the others as given. */
export function orderExtensions<T extends { id: string }>(items: T[], bar: ExtensionBarSettings): T[] {
  const rank = (id: string): number => {
    const i = bar.order.indexOf(id)
    return i === -1 ? Number.MAX_SAFE_INTEGER : i
  }
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item.id) - rank(b.item.id) || a.index - b.index)
    .map(({ item }) => item)
}

/** What the sidebar shows: ordered, without the hidden ones. */
export function shownExtensions<T extends { id: string }>(items: T[], bar: ExtensionBarSettings): T[] {
  return orderExtensions(items, bar).filter((item) => !bar.hidden.includes(item.id))
}

/** Drops duplicates, anything that is not a string, Zak's tools from the hidden ones, and icons that are neither an emoji nor an image. */
export function normalizeExtensionBar(raw: Partial<ExtensionBarSettings> | undefined): ExtensionBarSettings {
  const ids = (value: unknown): string[] =>
    Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && v !== ''))] : []
  const icons: Record<string, string> = {}
  if (raw?.icons && typeof raw.icons === 'object' && !Array.isArray(raw.icons)) {
    for (const [id, icon] of Object.entries(raw.icons)) if (id !== '' && validIcon(icon)) icons[id] = icon
  }
  return { order: ids(raw?.order), hidden: ids(raw?.hidden).filter((id) => !id.startsWith(TOOL_BAR_PREFIX)), icons }
}
