import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove, horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { ExtensionBarSettings } from '@shared/types'
import { orderExtensions } from '@shared/extensionBar'
import { t } from '@shared/i18n'
import { CustomIcon } from '../components/CustomIcon'

export interface BarItem {
  id: string
  name: string
  /** Its own icon, shown while none is chosen. */
  own: JSX.Element
}

/**
 * The extension icons as the window shows them (end of the toolbar, left to right), at the head of
 * Réglages → Extensions: drag one (or Space then the arrows) to change the order. Which ones are
 * shown and their icon are set in each extension's own settings, below.
 */
export function BarPreview(props: { items: BarItem[]; bar: ExtensionBarSettings; onChange: (bar: ExtensionBarSettings) => void; hint?: string }): JSX.Element {
  const ordered = orderExtensions(props.items, props.bar)
  const ids = ordered.map((item) => item.id)
  const shown = ordered.filter((item) => !props.bar.hidden.includes(item.id))
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const onDragEnd = ({ active, over }: DragEndEvent): void => {
    if (!over || active.id === over.id) return
    // The whole order (hidden ones included), so that one shown again comes back to its place.
    props.onChange({ ...props.bar, order: arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))) })
  }

  return (
    <div id="extension-bar" className="mt-4 scroll-mt-16 min-[900px]:scroll-mt-6">
      <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-cream-edge bg-raised px-3 py-2.5">
        <span className="text-[12px] font-medium text-cream-sub">{t('Dans la barre')}</span>
        {shown.length === 0 ? (
          <span className="text-[12px] text-cream-sub">{t('Aucune icône affichée.')}</span>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
            <SortableContext items={shown.map((item) => item.id)} strategy={horizontalListSortingStrategy}>
              <ol className="m-0 flex list-none flex-wrap items-center gap-1.5 p-0" data-testid="extension-bar-list" aria-label={t('Icônes dans la barre, dans l’ordre')}>
                {shown.map((item) => (
                  <Tile key={item.id} item={item} icon={props.bar.icons[item.id]} />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
      </div>
      <p className="m-0 mt-1.5 text-[11px] text-cream-sub">
        {props.hint ?? t('Glisse une icône pour changer l’ordre. Pour la remplacer par un emoji ou une image : réglages de son extension, ci-dessous (une extension Chrome peut aussi y être masquée).')}
      </p>
    </div>
  )
}

function Tile({ item, icon }: { item: BarItem; icon?: string }): JSX.Element {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id })
  return (
    <li
      ref={setNodeRef}
      data-testid="extension-bar-item"
      data-extension-id={item.id}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? 'z-10' : ''}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        aria-label={t('Déplacer {name}', { name: item.name })}
        title={item.name}
        className={`grid size-[34px] cursor-grab place-items-center rounded-[10px] border bg-cream text-cream-ink outline-none focus-visible:ring-2 focus-visible:ring-iris-ring active:cursor-grabbing ${
          isDragging ? 'border-iris-ring' : 'border-transparent hover:border-cream-edge'
        }`}
      >
        {icon ? <CustomIcon icon={icon} size={20} /> : item.own}
      </button>
    </li>
  )
}
