import { currentPalette, PALETTES, type Appearance, type ColorScheme, type PaletteId } from '@shared/appearance'
import { t } from '@shared/i18n'

const NAMES: Record<PaletteId, string> = {
  zak: 'Zak',
  ocean: t('Océan'),
  forest: t('Forêt'),
  terracotta: t('Terracotta'),
  rose: t('Rose poudré'),
  graphite: t('Graphite')
}

/** The ready-made palettes, each drawn as a small window in its own colors (zak://welcome, zak://appearance). */
export function PalettePicker(props: { appearance: Appearance; scheme: ColorScheme; onPick: (id: PaletteId) => void }): JSX.Element {
  const current = currentPalette(props.appearance)
  return (
    <div role="radiogroup" aria-label={t('Thèmes de couleurs')} className="grid grid-cols-2 gap-3 min-[560px]:grid-cols-3">
      {PALETTES.map((palette) => {
        const { frame, panel, accent } = palette[props.scheme]
        const on = current === palette.id
        return (
          <button
            key={palette.id}
            type="button"
            role="radio"
            aria-checked={on}
            data-palette={palette.id}
            onClick={() => props.onPick(palette.id)}
            className={`flex cursor-pointer flex-col gap-2 rounded-[12px] border bg-raised p-2 text-left text-[12px] font-medium text-cream-ink ${
              on ? 'border-iris ring-1 ring-iris' : 'border-cream-edge hover:border-cream-dim'
            }`}
          >
            <span aria-hidden className="relative block h-[62px] w-full overflow-hidden rounded-[8px]" style={{ background: frame }}>
              <span className="absolute top-[10px] bottom-[6px] left-[6px] w-[68%] rounded-[5px]" style={{ background: panel }} />
              <span className="absolute top-[18px] left-[14px] h-[6px] w-[38%] rounded-full" style={{ background: accent }} />
              <span className="absolute top-[14px] right-[8%] size-[12px] rounded-[4px]" style={{ background: accent }} />
            </span>
            <span className="px-0.5">{NAMES[palette.id]}</span>
          </button>
        )
      })}
    </div>
  )
}
