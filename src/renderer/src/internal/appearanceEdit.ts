import { useRef } from 'react'
import { DEFAULT_COLORS, DEFAULT_FONTS, type Appearance, type AppearancePatch, type ColorToken, type FontRole } from '@shared/appearance'
import { callInternal } from './api'

/** Changing Zak's colors and fonts live, for zak://appearance and zak://welcome. */

/** While a color is dragged in the picker, at most one save every this many ms (the window follows). */
const SEND_EVERY_MS = 60

/** The page's own state follows at once; main gets the change a moment later (see useCoalescedSend). */
export function applyLocally(current: Appearance, patch: AppearancePatch): Appearance {
  const next: Appearance = { colors: { light: { ...current.colors.light }, dark: { ...current.colors.dark } }, fonts: { ...current.fonts } }
  for (const scheme of ['light', 'dark'] as const) {
    for (const [token, color] of Object.entries(patch.colors?.[scheme] ?? {}) as [ColorToken, string | null][]) {
      if (color === null || color.toLowerCase() === DEFAULT_COLORS[scheme][token]) delete next.colors[scheme][token]
      else next.colors[scheme][token] = color.toLowerCase()
    }
  }
  for (const [role, font] of Object.entries(patch.fonts ?? {}) as [FontRole, string | null][]) {
    next.fonts[role] = font && font !== DEFAULT_FONTS[role] ? font : null
  }
  return next
}

/** Merges the changes made while a save is under way, and sends them at most every SEND_EVERY_MS. */
export function useCoalescedSend(fail: (err: unknown) => void): (patch: AppearancePatch) => void {
  const pending = useRef<AppearancePatch | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const flush = (): void => {
    timer.current = null
    const patch = pending.current
    pending.current = null
    if (patch) callInternal('appearance/set', patch).catch(fail)
  }
  return (patch) => {
    const merged = pending.current ?? {}
    pending.current = {
      colors: {
        light: { ...merged.colors?.light, ...patch.colors?.light },
        dark: { ...merged.colors?.dark, ...patch.colors?.dark }
      },
      fonts: { ...merged.fonts, ...patch.fonts }
    }
    if (!timer.current) timer.current = setTimeout(flush, SEND_EVERY_MS)
  }
}
