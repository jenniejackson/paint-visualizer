import { describe, expect, it } from 'vitest'
import { kelvinToXy, LIGHTING_PRESETS, lightingGains } from '../src/color/lighting'
import { luminance } from '../src/color/srgb'

const preset = (id: string) => LIGHTING_PRESETS.find((p) => p.id === id)!

describe('simulated lighting', () => {
  it('matches known white points', () => {
    const [x, y] = kelvinToXy(6504)
    expect(x).toBeCloseTo(0.3135, 2) // Planckian 6500 K (D65 itself is 0.3127, 0.3290)
    expect(y).toBeCloseTo(0.3237, 2)
    const [xa, ya] = kelvinToXy(2856) // Illuminant A
    expect(xa).toBeCloseTo(0.4476, 2)
    expect(ya).toBeCloseTo(0.4074, 2)
  })

  it('leaves the photo alone for "as photographed"', () => {
    expect(lightingGains(preset('photo'))).toBeNull()
  })

  it('makes warm light warmer and cool light cooler, at the chosen brightness', () => {
    const lamp = lightingGains(preset('lamp'))!
    const overcast = lightingGains(preset('overcast'))!
    expect(lamp[0]).toBeGreaterThan(lamp[2] * 1.5)
    expect(overcast[2]).toBeGreaterThan(overcast[0])
    expect(luminance(...lamp)).toBeCloseTo(preset('lamp').exposure, 5)
    expect(luminance(...overcast)).toBeCloseTo(preset('overcast').exposure, 5)
  })
})
