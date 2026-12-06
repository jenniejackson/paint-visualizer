import { describe, expect, it } from 'vitest'
import { bestColumns } from '../src/schemes/grid'

describe('compare grid', () => {
  it('puts two side by side when wide and stacked when tall', () => {
    expect(bestColumns(2, 1400, 700, 4 / 3)).toBe(2)
    expect(bestColumns(2, 800, 1000, 4 / 3)).toBe(1)
  })
  it('uses three across for three schemes on a wide desktop window', () => {
    expect(bestColumns(3, 1900, 900, 4 / 3)).toBe(3)
  })
  it('keeps a 2 × 2 grid for four on an iPad', () => {
    expect(bestColumns(4, 1340, 880, 4 / 3)).toBe(2)
    expect(bestColumns(4, 800, 1050, 4 / 3)).toBe(2)
  })
  it('stacks panoramas', () => {
    expect(bestColumns(2, 1340, 880, 4)).toBe(1)
  })
})
