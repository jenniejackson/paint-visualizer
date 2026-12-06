import { describe, expect, it } from 'vitest'
import { hexToLab, lchToLab } from '../src/color/lab'
import { classifyUndertone, familyLean, hueDiff, meanHue } from '../src/color/undertone'

const u = (hex: string) => classifyUndertone(hexToLab(hex))

describe('undertone classification', () => {
  it('calls true grays, whites and blacks neutral with no undertone', () => {
    for (const hex of ['#ffffff', '#808080', '#000000', '#868988' /* Slate Rock */, '#3f4041' /* Totally Black */]) {
      expect(u(hex)).toMatchObject({ temperature: 'neutral', hue: null, strength: 'none', label: 'Neutral, no undertone' })
    }
  })

  it('reads warm whites and greiges as warm with a yellow undertone', () => {
    expect(u('#f1ede0').label).toBe('Warm, yellow undertone') // Swiss Coffee
    expect(u('#ece2cc').label).toBe('Warm, yellow undertone') // Ivory Lace
    expect(u('#c4c0bb').label).toBe('Warm, slight yellow undertone') // Natural Gray
  })

  it('reads cool grays as cool', () => {
    expect(u('#c9cfcc')).toMatchObject({ temperature: 'cool', hue: 'blue-green', strength: 'slight' }) // Light French Gray
    expect(u('#bcc7c5')).toMatchObject({ temperature: 'cool', hue: 'blue-green' }) // Misty Morn
    expect(u('#b8c0cc')).toMatchObject({ temperature: 'cool', hue: 'blue' })
  })

  it('names strong colours by temperature and hue', () => {
    expect(u('#794049').label).toBe('Warm red') // Wine Tasting
    expect(u('#1d3b6a').label).toBe('Cool blue')
    expect(u('#2f6b3a').label).toBe('Neutral green')
  })

  it('calls light, soft reds pink', () => {
    expect(u('#f2d3dd').hue).toBe('pink') // Scented Valentine
  })

  it('walks the hue circle: warm side, cool side, neutral in between', () => {
    const at = (h: number) => classifyUndertone(lchToLab({ L: 70, C: 10, h }))
    for (const h of [0, 20, 50, 80, 100, 120, 350]) expect(at(h).temperature).toBe('warm')
    for (const h of [170, 200, 250, 280, 300]) expect(at(h).temperature).toBe('cool')
    for (const h of [140, 330]) expect(at(h).temperature).toBe('neutral')
    expect(at(359.9).hue).toBe(at(0).hue)
  })
})

describe('warmer and cooler within a family', () => {
  const at = (h: number, C = 20) => lchToLab({ L: 55, C, h })
  it('measures signed hue differences across 0°', () => {
    expect(hueDiff(350, 10)).toBe(20)
    expect(hueDiff(10, 350)).toBe(-20)
    expect(meanHue([350, 10])).toBeCloseTo(0, 5)
  })
  it('calls green-leaning blues warmer and violet-leaning blues cooler', () => {
    expect(familyLean(at(205), 'Blue', 236)).toMatchObject({ lean: 'warmer', label: 'Warmer blue, leans green' })
    expect(familyLean(at(265), 'Blue', 236)).toMatchObject({ lean: 'cooler', label: 'Cooler blue, leans violet' })
    expect(familyLean(at(238), 'Blue', 236)).toMatchObject({ lean: 'middle', label: 'Classic blue' })
  })
  it('calls red-leaning purples warmer and blue-leaning purples cooler', () => {
    expect(familyLean(at(320), 'Purple', 300).lean).toBe('warmer')
    expect(familyLean(at(280), 'Purple', 300).lean).toBe('cooler')
  })
  it('follows the usual direction for the other families', () => {
    expect(familyLean(at(110), 'Green', 135).lean).toBe('warmer') // olive / sage
    expect(familyLean(at(165), 'Green', 135).lean).toBe('cooler') // mint / teal
    expect(familyLean(at(75), 'Yellow', 86).lean).toBe('warmer') // gold
    expect(familyLean(at(100), 'Yellow', 86).lean).toBe('cooler') // lemon
    expect(familyLean(at(35), 'Red', 15).lean).toBe('warmer') // orange-red
    expect(familyLean(at(355), 'Red', 15).lean).toBe('cooler') // crimson, across 0°
  })
  it('gives near-grays no lean', () => {
    expect(familyLean(at(200, 1), 'Blue', 236).lean).toBe('middle')
  })
})
