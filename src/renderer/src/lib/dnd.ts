import { closestCenter, pointerWithin, type CollisionDetection, type UniqueIdentifier } from '@dnd-kit/core'
import type { SortingStrategy } from '@dnd-kit/sortable'

/**
 * One DndContext for the whole chrome UI (tabs can be dropped into the sidebar), so draggable
 * ids are namespaced: `tab:<id>`, `fav:<id>`, `folder:<id>`, and drop zones `zone:root` /
 * `zone:<folderId>` (a folder's grid, or the root mosaic), `row:<n>` (a row of the root mosaic)
 * and `row:new` (under its last row: a new line).
 */
export type DndKind = 'tab' | 'fav' | 'folder' | 'zone' | 'row'

export const dndId = (kind: DndKind, id: string | number): string => `${kind}:${id}`

export function parseDndId(id: UniqueIdentifier): { kind: DndKind; id: string } {
  const text = String(id)
  const i = text.indexOf(':')
  return { kind: text.slice(0, i) as DndKind, id: text.slice(i + 1) }
}

export const ROOT_ZONE = 'root'
export const NEW_ROW = 'new'

/** Which targets each kind of drag can land on. */
const TARGETS: Record<DndKind, DndKind[]> = {
  tab: ['tab', 'fav', 'row', 'zone', 'folder'],
  fav: ['fav', 'row', 'zone', 'folder'],
  folder: ['folder'],
  zone: [],
  row: []
}

/** When the pointer is inside several targets, the most specific wins: a tile, its row, its grid, then the folder. */
const specificity: Record<DndKind, number> = { tab: 0, fav: 0, row: 1, zone: 2, folder: 3 }

/**
 * Pointer-based first (precise across the sidebar's grids: a tile beats the zone around it),
 * then the closest item of the same kind (reordering in the tab strip or the folder list).
 */
export const collisionDetection: CollisionDetection = (args) => {
  const kind = parseDndId(args.active.id).kind
  const allowed = TARGETS[kind]
  const candidates = args.droppableContainers.filter((c) => allowed.includes(parseDndId(c.id).kind))
  const within = pointerWithin({ ...args, droppableContainers: candidates })
  if (within.length > 0) {
    return [...within].sort((a, b) => specificity[parseDndId(a.id).kind] - specificity[parseDndId(b.id).kind])
  }
  // A tab between two others, or a little above or below them: the one nearest the pointer (the
  // ghost's center can be over another tab when they are narrow).
  const pointer = args.pointerCoordinates
  if (kind === 'tab' && pointer) {
    return candidates
      .filter((c) => parseDndId(c.id).kind === 'tab')
      .flatMap((c) => {
        const r = args.droppableRects.get(c.id)
        if (!r) return []
        const dx = Math.max(r.left - pointer.x, 0, pointer.x - r.right)
        const dy = Math.max(r.top - pointer.y, 0, pointer.y - r.bottom)
        return [{ id: c.id, data: { droppableContainer: c, value: Math.hypot(dx, dy) } }]
      })
      .sort((a, b) => a.data.value - b.data.value)
  }
  return closestCenter({
    ...args,
    droppableContainers: candidates.filter((c) => parseDndId(c.id).kind === kind)
  })
}

/** How far over a tab, from the side the dragged tab comes from, a drop still means « side by side ». */
const MERGE_UNTIL = 0.65
/** Once lit, the target lets go a little later, so a trembling hand doesn't flicker between the two. */
const MERGE_HOLD = 0.75
/** Along the strip: half the gap between two tabs. Across it: a hand that drifts up or down. */
const ALONG_SLACK = 4
const ACROSS_SLACK = 20

/**
 * Whether a tab dragged over another one means « show them side by side » rather than « move past
 * it »: yes from the target's near edge to two thirds of the way across, no beyond. The near edge
 * counts, so the target never slides away from a pointer that is coming to it.
 * `rect` is the target's place before the drag, `fromBefore` whether the dragged tab started before it.
 */
export function overMergeZone(
  pointer: { x: number; y: number },
  rect: { left: number; top: number; width: number; height: number },
  { vertical, fromBefore, merging }: { vertical: boolean; fromBefore: boolean; merging: boolean }
): boolean {
  const [along, size, across, thickness] = vertical
    ? [pointer.y - rect.top, rect.height, pointer.x - rect.left, rect.width]
    : [pointer.x - rect.left, rect.width, pointer.y - rect.top, rect.height]
  if (across < -ACROSS_SLACK || across > thickness + ACROSS_SLACK) return false
  const travelled = fromBefore ? along : size - along
  return travelled >= -ALONG_SLACK && travelled < size * (merging ? MERGE_HOLD : MERGE_UNTIL)
}

/**
 * While a tab is held over another to show them side by side, that one stays where it is: the
 * tabs already passed keep their shift, as if the dragged tab were just before the target.
 */
export const holdTarget =
  (strategy: SortingStrategy): SortingStrategy =>
  (args) =>
    strategy({ ...args, overIndex: args.overIndex - Math.sign(args.overIndex - args.activeIndex) })
