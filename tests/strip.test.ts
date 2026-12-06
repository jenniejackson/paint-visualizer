import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildCatalog, codeKey, type CatalogFile } from '../src/catalog/catalog'
import { stripFor } from '../src/colors/ColorDetail'

const catalog = buildCatalog(JSON.parse(readFileSync(resolve(__dirname, '../public/data/behr-colors.json'), 'utf8')) as CatalogFile)

describe('paint-card strip', () => {
  it('includes the colour, ordered light to dark, without duplicates', () => {
    for (const code of ['PPU18-10', '12', 'M500-5', 'S-H-110', 'N460-5']) {
      const color = catalog.byCode.get(codeKey(code))!
      const strip = stripFor(catalog, color)
      expect(strip).toContain(color)
      expect(strip.length).toBeGreaterThan(2)
      expect(strip.length).toBeLessThanOrEqual(7)
      expect(new Set(strip).size).toBe(strip.length)
      for (let i = 1; i < strip.length; i++) expect(strip[i].lab.L).toBeLessThan(strip[i - 1].lab.L)
    }
  })
})
