import { describe, expect, it } from 'vitest'
import { hexToLab, lchToLab } from '../src/color/lab'
import { classifyUndertone } from '../src/color/undertone'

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
