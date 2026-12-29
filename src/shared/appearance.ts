/**
 * Zak's own look, chosen on zak://appearance or through the MCP server (CLAUDE.md §7): any color
 * token of the interface, per theme (light, dark), and the three fonts. Stored as overrides of
 * the defaults below (src/renderer/src/styles.css), so an empty one is Zak as designed.
 */

export type ColorScheme = 'light' | 'dark'
export type FontRole = 'ui' | 'display' | 'mono'

export interface Appearance {
  colors: Record<ColorScheme, Partial<Record<ColorToken, string>>>
  fonts: Record<FontRole, string | null>
}

/** Changes: a color or font set to null goes back to Zak's own. */
export interface AppearancePatch {
  colors?: Partial<Record<ColorScheme, Partial<Record<ColorToken, string | null>>>>
  fonts?: Partial<Record<FontRole, string | null>>
}

export const COLOR_TOKENS = [
  'frame',
  'frame-2',
  'frame-3',
  'frame-line',
  'frame-text',
  'frame-sub',
  'frame-dim',
  'cream',
  'cream-2',
  'cream-edge',
  'cream-ink',
  'cream-sub',
  'cream-dim',
  'blush',
  'iris',
  'iris-ring',
  'pink',
  'pink-button',
  'pink-soft'
] as const
export type ColorToken = (typeof COLOR_TOKENS)[number]

/** Zak's colors, as in styles.css (the dark theme only remaps some of them). */
export const DEFAULT_COLORS: Record<ColorScheme, Record<ColorToken, string>> = {
  light: {
    frame: '#2e1f2d',
    'frame-2': '#3e2f3e',
    'frame-3': '#4a3949',
    'frame-line': '#4e3a4b',
    'frame-text': '#f3ebf1',
    'frame-sub': '#a8929f',
    'frame-dim': '#866b80',
    cream: '#f3edea',
    'cream-2': '#ebe2e2',
    'cream-edge': '#decfd6',
    'cream-ink': '#2a1a26',
    'cream-sub': '#6f5b68',
    'cream-dim': '#a3919b',
    blush: '#c8a8a8',
    iris: '#c67afb',
    'iris-ring': '#9d7be6',
    pink: '#ff0082',
    'pink-button': '#e00072',
    'pink-soft': '#ff8cc4'
  },
  dark: {
    frame: '#1c131c',
    'frame-2': '#2c202c',
    'frame-3': '#382938',
    'frame-line': '#3d2c3b',
    'frame-text': '#f3ebf1',
    'frame-sub': '#a8929f',
    'frame-dim': '#866b80',
    cream: '#2a1f29',
    'cream-2': '#352834',
    'cream-edge': '#4a3848',
    'cream-ink': '#f3ebf1',
    'cream-sub': '#b9a5b2',
    'cream-dim': '#806b7b',
    blush: '#c8a8a8',
    iris: '#c67afb',
    'iris-ring': '#9d7be6',
    pink: '#ff0082',
    'pink-button': '#e00072',
    'pink-soft': '#ff8cc4'
  }
}

/** The CSS variable of each font role (Tailwind's font-sans, font-serif, font-mono). */
export const FONT_VARS: Record<FontRole, string> = { ui: '--font-sans', display: '--font-serif', mono: '--font-mono' }

/** Zak's fonts (embedded, OFL), and what follows a chosen font when it is missing. */
export const DEFAULT_FONTS: Record<FontRole, string> = { ui: 'DM Sans', display: 'Fraunces', mono: 'JetBrains Mono' }
const FALLBACKS: Record<FontRole, string> = {
  ui: "system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif",
  display: 'Georgia, serif',
  mono: 'ui-monospace, monospace'
}

export const EMPTY_APPEARANCE: Appearance = {
  colors: { light: {}, dark: {} },
  fonts: { ui: null, display: null, mono: null }
}

const isColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

/** A font family name, as typed: letters, digits, spaces and a few signs; nothing that could end the CSS value. */
export function cleanFontName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim().replace(/\s+/g, ' ')
  return name.length > 0 && name.length <= 64 && /^[\p{L}\p{N} ._-]+$/u.test(name) ? name : null
}

/** Anything read from the settings file (edited by hand or by an agent): unknown or invalid values are dropped. */
export function normalizeAppearance(raw: unknown): Appearance {
  const value = (raw ?? {}) as { colors?: Record<string, Record<string, unknown>>; fonts?: Record<string, unknown> }
  const colors = { light: {}, dark: {} } as Appearance['colors']
  for (const scheme of ['light', 'dark'] as const) {
    for (const token of COLOR_TOKENS) {
      const color = value.colors?.[scheme]?.[token]
      if (isColor(color) && color.toLowerCase() !== DEFAULT_COLORS[scheme][token]) colors[scheme][token] = color.toLowerCase()
    }
  }
  const fonts = { ...EMPTY_APPEARANCE.fonts }
  for (const role of ['ui', 'display', 'mono'] as const) {
    const name = cleanFontName(value.fonts?.[role])
    fonts[role] = name && name !== DEFAULT_FONTS[role] ? name : null
  }
  return { colors, fonts }
}

/** Applies changes (null: back to Zak's own), then normalizes. */
export function patchAppearance(current: Appearance, patch: AppearancePatch): Appearance {
  const next = { colors: { light: { ...current.colors.light }, dark: { ...current.colors.dark } }, fonts: { ...current.fonts } }
  for (const scheme of ['light', 'dark'] as const) {
    for (const [token, color] of Object.entries(patch.colors?.[scheme] ?? {})) {
      if (color === null) delete (next.colors[scheme] as Record<string, string>)[token]
      else (next.colors[scheme] as Record<string, unknown>)[token] = color
    }
  }
  for (const [role, font] of Object.entries(patch.fonts ?? {})) (next.fonts as Record<string, unknown>)[role] = font
  return normalizeAppearance(next)
}

/** The three colors a palette is made from; every other token follows. */
export interface PaletteSeeds {
  frame: string
  panel: string
  accent: string
}
type Colors = Partial<Record<ColorToken, string>>

const channels = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
/** `a` with `share` (0–1) of `b`. */
const mix = (a: string, b: string, share: number): string => {
  const other = channels(b)
  return `#${channels(a).map((v, i) => Math.round(v + (other[i]! - v) * share).toString(16).padStart(2, '0')).join('')}`
}
const luminance = (hex: string): number => {
  const [r, g, b] = channels(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
/** WCAG contrast between two colors (1–21). */
export const contrastOf = (a: string, b: string): number => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high! + 0.05) / (low! + 0.05)
}
/** The dark or light ink that reads best on `surface`, tinted with it. */
const inkOn = (surface: string): string => {
  const ink = contrastOf('#000000', surface) > contrastOf('#ffffff', surface) ? '#000000' : '#ffffff'
  return mix(ink, surface, 0.1)
}
/** `color` pushed towards `ink` until it reads on `surface`. */
const readable = (color: string, ink: string, surface: string, ratio: number): string => {
  let result = color
  for (let share = 0.1; share <= 1 && contrastOf(result, surface) < ratio; share += 0.1) result = mix(color, ink, share)
  return result
}

/** Every color of the frame, the panel and the violet accents, from three (the pinks stay Zak's). */
export function paletteFrom({ frame, panel, accent }: PaletteSeeds): Colors {
  const onFrame = inkOn(frame)
  const ink = inkOn(panel)
  return {
    frame,
    'frame-2': mix(frame, onFrame, 0.08),
    'frame-3': mix(frame, onFrame, 0.14),
    'frame-line': mix(frame, onFrame, 0.18),
    'frame-text': onFrame,
    'frame-sub': readable(mix(frame, onFrame, 0.6), onFrame, frame, 4.5),
    'frame-dim': mix(frame, onFrame, 0.45),
    cream: panel,
    'cream-2': mix(panel, ink, 0.06),
    'cream-edge': mix(panel, ink, 0.15),
    'cream-ink': ink,
    'cream-sub': readable(mix(panel, ink, 0.65), ink, mix(panel, ink, 0.06), 4.5),
    'cream-dim': mix(panel, ink, 0.4),
    blush: mix(panel, ink, 0.45),
    iris: accent,
    'iris-ring': mix(accent, frame, 0.15)
  }
}

export type PaletteId = 'zak' | 'ocean' | 'forest' | 'terracotta' | 'rose' | 'graphite'

/** Ready-made colors, for both themes: the welcome page and zak://appearance offer them. */
export const PALETTES: { id: PaletteId; light: PaletteSeeds; dark: PaletteSeeds }[] = [
  {
    id: 'zak',
    light: { frame: '#2e1f2d', panel: '#f3edea', accent: '#c67afb' },
    dark: { frame: '#1c131c', panel: '#2a1f29', accent: '#c67afb' }
  },
  {
    id: 'ocean',
    light: { frame: '#14263b', panel: '#edf3f7', accent: '#6db3f2' },
    dark: { frame: '#0d1722', panel: '#182531', accent: '#6db3f2' }
  },
  {
    id: 'forest',
    light: { frame: '#1d2f27', panel: '#f0f3ec', accent: '#7fcf9b' },
    dark: { frame: '#111b16', panel: '#1b2821', accent: '#7fcf9b' }
  },
  {
    id: 'terracotta',
    light: { frame: '#3a211b', panel: '#f8f0e9', accent: '#f0a07c' },
    dark: { frame: '#1e1210', panel: '#2c1e19', accent: '#f0a07c' }
  },
  {
    id: 'rose',
    light: { frame: '#3a1c2b', panel: '#faeff3', accent: '#ff9ec4' },
    dark: { frame: '#1e0f17', panel: '#2d1b24', accent: '#ff9ec4' }
  },
  {
    id: 'graphite',
    light: { frame: '#26272b', panel: '#f2f2f3', accent: '#aab4f5' },
    dark: { frame: '#141517', panel: '#202124', accent: '#aab4f5' }
  }
]

/** The change that puts a ready-made palette in place of every color chosen before (fonts stay). */
export function palettePatch(id: PaletteId): AppearancePatch {
  const palette = PALETTES.find((p) => p.id === id)!
  const colors = (scheme: ColorScheme): Partial<Record<ColorToken, string | null>> => ({
    ...Object.fromEntries(COLOR_TOKENS.map((token) => [token, null])),
    ...(id === 'zak' ? {} : paletteFrom(palette[scheme]))
  })
  return { colors: { light: colors('light'), dark: colors('dark') } }
}

/** The palette in use, or null when the colors are the user's own. */
export function currentPalette(appearance: Appearance): PaletteId | null {
  const key = (colors: Appearance['colors']): string => JSON.stringify([colors.light, colors.dark].map((c) => COLOR_TOKENS.map((token) => c[token] ?? null)))
  const mine = key(appearance.colors)
  return PALETTES.find(({ id }) => key(patchAppearance(EMPTY_APPEARANCE, palettePatch(id)).colors) === mine)?.id ?? null
}

/**
 * Colors that no one picks but that follow the panel and the accent (styles.css): the tools' cards
 * and selections, and the texts of the settings. Without it a green panel kept violet selections.
 */
function followingColors(scheme: ColorScheme, overrides: Colors): [string, string][] {
  if (!(['cream', 'cream-2', 'cream-ink', 'iris'] as const).some((token) => overrides[token])) return []
  const c = { ...DEFAULT_COLORS[scheme], ...overrides }
  const selection = mix(c.cream, c.iris, 0.28)
  const selected = readable(c.iris, c['cream-ink'], selection, 4.5)
  return [
    ['raised', mix(c.cream, luminance(c.cream) > 0.4 ? '#ffffff' : c['cream-ink'], luminance(c.cream) > 0.4 ? 0.6 : 0.06)],
    ['field', luminance(c.cream) > 0.4 ? c['cream-2'] : mix(c.cream, '#000000', 0.2)],
    ['iris-bg', selection],
    ['iris-text', selected],
    ['iris-ink', inkOn(c.iris)],
    ['ink', c['cream-ink']],
    ['title', c['cream-ink']],
    ['sub', c['cream-sub']],
    ['violet', selected],
    ['track', c['cream-edge']]
  ].map(([name, value]) => [`--color-${name}`, value!])
}

const fontStack = (role: FontRole, name: string): string => `'${name}', ${FALLBACKS[role]}`

/**
 * CSS for the interface and the internal pages, inserted after a mod's theme so it wins.
 * Private windows keep their own colors (body.private), like with a mod theme.
 */
export function appearanceCss(appearance: Appearance): string {
  const declarations = (entries: [string, string][]): string => entries.map(([name, value]) => `  ${name}: ${value} !important;`).join('\n')
  const colors = (scheme: ColorScheme): [string, string][] => [
    ...Object.entries(appearance.colors[scheme]).map(([token, color]): [string, string] => [`--color-${token}`, color as string]),
    ...followingColors(scheme, appearance.colors[scheme])
  ]
  const fonts = (['ui', 'display', 'mono'] as const).flatMap((role): [string, string][] => {
    const name = appearance.fonts[role]
    return name ? [[FONT_VARS[role], fontStack(role, name)]] : []
  })
  // Each theme's colors only in that theme (popovers stay light in dark mode, as in styles.css).
  const blocks: string[] = []
  // Fonts everywhere, private windows included (only their colors tell them apart).
  if (fonts.length > 0) blocks.push(`html body {\n${declarations(fonts)}\n}`)
  const light = colors('light')
  if (light.length > 0) {
    blocks.push(`@media not (prefers-color-scheme: dark) {\nhtml body:not(.private) {\n${declarations(light)}\n}\n}`)
    blocks.push(`@media (prefers-color-scheme: dark) {\nhtml body.overlay:not(.private) {\n${declarations(light)}\n}\n}`)
  }
  const dark = colors('dark')
  if (dark.length > 0) {
    // …and the panels of Zak's tools over the page, which follow the theme (.tool-surface).
    blocks.push(`@media (prefers-color-scheme: dark) {\nhtml body:not(.private):not(.overlay),\nhtml body.overlay .tool-surface {\n${declarations(dark)}\n}\n}`)
  }
  return blocks.join('\n')
}
