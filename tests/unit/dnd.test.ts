import { describe, expect, it } from 'vitest'
import { holdTarget, overMergeZone } from '../../src/renderer/src/lib/dnd'

const rect = { left: 100, top: 8, width: 200, height: 32 }
const strip = { vertical: false, fromBefore: true, merging: false }

describe('dragging a tab over another', () => {
  it('means side by side from the near edge to two thirds across, then a move', () => {
    expect(overMergeZone({ x: 101, y: 20 }, rect, strip)).toBe(true)
    expect(overMergeZone({ x: 220, y: 20 }, rect, strip)).toBe(true)
    expect(overMergeZone({ x: 260, y: 20 }, rect, strip)).toBe(false)
  })

  it('counts from the other side when the tab comes from the right', () => {
    const fromRight = { ...strip, fromBefore: false }
    expect(overMergeZone({ x: 299, y: 20 }, rect, fromRight)).toBe(true)
    expect(overMergeZone({ x: 140, y: 20 }, rect, fromRight)).toBe(false)
  })

  it('lets go later than it catches, and forgives a hand that drifts', () => {
    expect(overMergeZone({ x: 240, y: 20 }, rect, strip)).toBe(false)
    expect(overMergeZone({ x: 240, y: 20 }, rect, { ...strip, merging: true })).toBe(true)
    expect(overMergeZone({ x: 180, y: 55 }, rect, strip)).toBe(true)
    expect(overMergeZone({ x: 180, y: 90 }, rect, strip)).toBe(false)
  })

  it('works down a list too', () => {
    const list = { ...strip, vertical: true }
    expect(overMergeZone({ x: 200, y: 10 }, rect, list)).toBe(true)
    expect(overMergeZone({ x: 200, y: 36 }, rect, list)).toBe(false)
  })

  it('keeps the target in place: the dragged tab stops just before it', () => {
    const seen: number[] = []
    const hold = holdTarget(({ overIndex }) => (seen.push(overIndex), null))
    const args = { activeNodeRect: null, index: 0, rects: [] }
    hold({ ...args, activeIndex: 0, overIndex: 3 })
    hold({ ...args, activeIndex: 3, overIndex: 1 })
    hold({ ...args, activeIndex: 0, overIndex: 1 })
    expect(seen).toEqual([2, 2, 0])
  })
})
