/**
 * CIEDE2000 colour difference (ΔE00), following Sharma, Wu & Dalal (2005),
 * "The CIEDE2000 Color-Difference Formula: Implementation Notes,
 * Supplementary Test Data, and Mathematical Observations". kL = kC = kH = 1.
 *
 * Rough guide for paint: < 1 is invisible side by side, 1–2 only shows next
 * to each other, 2–5 is a visible but related colour, > 5 is a different colour.
 */
import type { Lab } from './lab'

const DEG = Math.PI / 180
const POW25_7 = 25 ** 7

export function deltaE2000(x: Lab, y: Lab): number {
  const C1 = Math.hypot(x.a, x.b)
  const C2 = Math.hypot(y.a, y.b)
  const Cbar7 = ((C1 + C2) / 2) ** 7
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + POW25_7)))
  const a1 = (1 + G) * x.a
  const a2 = (1 + G) * y.a
  const C1p = Math.hypot(a1, x.b)
  const C2p = Math.hypot(a2, y.b)
  const hp = (b: number, a: number) => {
    if (a === 0 && b === 0) return 0
    const h = Math.atan2(b, a) / DEG
    return h < 0 ? h + 360 : h
  }
  const h1p = hp(x.b, a1)
  const h2p = hp(y.b, a2)

  const dLp = y.L - x.L
  const dCp = C2p - C1p
  let dhp = 0
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p
    if (dhp > 180) dhp -= 360
    else if (dhp < -180) dhp += 360
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * DEG)

  const Lbarp = (x.L + y.L) / 2
  const Cbarp = (C1p + C2p) / 2
  let hbarp = h1p + h2p
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) hbarp /= 2
    else hbarp = h1p + h2p < 360 ? (hbarp + 360) / 2 : (hbarp - 360) / 2
  }

  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * DEG) +
    0.24 * Math.cos(2 * hbarp * DEG) +
    0.32 * Math.cos((3 * hbarp + 6) * DEG) -
    0.2 * Math.cos((4 * hbarp - 63) * DEG)
  const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2))
  const Cbarp7 = Cbarp ** 7
  const RC = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + POW25_7))
  const Lm = (Lbarp - 50) ** 2
  const SL = 1 + (0.015 * Lm) / Math.sqrt(20 + Lm)
  const SC = 1 + 0.045 * Cbarp
  const SH = 1 + 0.015 * Cbarp * T
  const RT = -Math.sin(2 * dTheta * DEG) * RC

  const l = dLp / SL, c = dCp / SC, h = dHp / SH
  return Math.sqrt(l * l + c * c + h * h + RT * c * h)
}

export type MatchCloseness = 'nearly identical' | 'very close' | 'close' | 'similar' | 'noticeably different'

/** Plain-language label for a ΔE00 value. */
export function describeDeltaE(dE: number): MatchCloseness {
  if (dE < 1) return 'nearly identical'
  if (dE < 2) return 'very close'
  if (dE < 3.5) return 'close'
  if (dE < 6) return 'similar'
  return 'noticeably different'
}
