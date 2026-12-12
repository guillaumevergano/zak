import { describe, expect, it } from 'vitest'
import { chromeBrands } from '../../src/main/userAgent'

const header = (list: { brand: string; version: string }[]): string => list.map((b) => `"${b.brand}";v="${b.version}"`).join(', ')

describe('chromeBrands', () => {
  it('matches the Sec-CH-UA of real Chrome releases', () => {
    expect(header(chromeBrands('120.0.6099.109'))).toBe('"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"')
    expect(header(chromeBrands('131.0.6778.86'))).toBe('"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"')
  })

  it('uses the GREASE brand Chromium itself gives Electron (156: Not:A-Brand v8)', () => {
    expect(chromeBrands('156.0.8078.75')[0]).toEqual({ brand: 'Not:A-Brand', version: '8' })
    expect(chromeBrands('156.0.8078.75', true)).toEqual([
      { brand: 'Not:A-Brand', version: '8.0.0.0' },
      { brand: 'Chromium', version: '156.0.8078.75' },
      { brand: 'Google Chrome', version: '156.0.8078.75' }
    ])
  })
})
