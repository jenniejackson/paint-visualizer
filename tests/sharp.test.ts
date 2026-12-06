import { describe, expect, it } from 'vitest'
import { classProbability, components, groupProbabilities, MIRROR_CLASS } from '../src/ml/analyze'
import { analyzeSharp, composePieces, keepCandidate, pointGrid, stabilityScore, type SamCandidate } from '../src/ml/sharp'
import { resizeFloat } from '../src/mask/refine'
import { H, image, kind, logits, W, type K } from './fixtures/bathroom'

const S = 256

/** A fake Segment Anything mask: +4 inside, -4 outside, on a 256 × 256 grid over the photo. */
function cand(inside: (x: number, y: number) => boolean, score = 0.95): SamCandidate {
  const l = new Float32Array(S * S)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) l[y * S + x] = inside(((x + 0.5) / S) * W, ((y + 0.5) / S) * H) ? 4 : -4
  return { logits: l, size: S, score }
}

/** What a good Segment Anything run might return on the bathroom: each surface, some single tiles, one mask that's too big. */
function candidates(): SamCandidate[] {
  const out: SamCandidate[] = []
  // Each connected stretch of each kind (the right-hand wall strip is separate from the left wall, and so on).
  const kinds: K[] = ['ceiling', 'wall', 'tile', 'glass', 'vanity', 'frame', 'floor', 'counter']
  const grid = new Uint8Array(S * S)
  for (const k of kinds) {
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) grid[y * S + x] = kind(((x + 0.5) / S) * W, ((y + 0.5) / S) * H) === k ? 1 : 0
    components(S, S, (i) => grid[i] === 1, (pix, n) => {
      const l = new Float32Array(S * S).fill(-4)
      for (let j = 0; j < n; j++) l[pix[j]] = 4
      out.push({ logits: l, size: S, score: 0.93 })
    })
  }
  // The mirror: its two reflections separately, and the whole glass.
  out.push(cand((x, y) => kind(x, y) === 'mirror' && x < 240))
  out.push(cand((x, y) => kind(x, y) === 'mirror' && x >= 240))
  out.push(cand((x, y) => kind(x, y) === 'mirror' || kind(x, y) === 'frame', 0.9))
  // A few single tiles.
  for (let t = 0; t < 6; t++) out.push(cand((x, y) => x >= 510 + t * 34 && x < 542 + t * 34 && y >= 150 && y < 216))
  // Too big: walls and ceiling together (smaller masks should win over it).
  out.push(cand((x, y) => kind(x, y) === 'wall' || kind(x, y) === 'ceiling', 0.8))
  // Junk the filters should drop: unsure, and unstable.
  out.push(cand((x, y) => x < 300 && y > 300, 0.4))
  const blurry = new Float32Array(S * S)
  for (let i = 0; i < blurry.length; i++) blurry[i] = (i % S) / S - 0.5
  out.push({ logits: blurry, size: S, score: 0.95 })
  return out
}

function run() {
  const lw = 160, lh = 120
  const lg = logits(lw, lh)
  const probs = groupProbabilities(lg, 150, lw * lh).map((p) => resizeFloat(p, lw, lh, W, H))
  const mirror = resizeFloat(classProbability(lg, 150, lw * lh, MIRROR_CLASS), lw, lh, W, H)
  return analyzeSharp({ probs, mirror, mid: image(), mw: W, mh: H, width: W, height: H, candidates: candidates() })
}

describe('Segment Anything pieces named by SegFormer', () => {
  it('builds a point grid and scores masks', () => {
    expect(pointGrid(2)).toEqual([[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]])
    expect(stabilityScore(new Float32Array([5, 5, -5, -5]))).toBe(1)
    expect(stabilityScore(new Float32Array([0.5, 0.5, -5, -5]))).toBe(0)
    expect(keepCandidate(cand((x) => x < 500))).toBe(true)
    expect(keepCandidate(cand((x) => x < 500, 0.3))).toBe(false)
    expect(keepCandidate(cand(() => true))).toBe(false)
  })

  it('lets smaller masks win where masks overlap', () => {
    const big = cand((x) => x < 600), small = cand((x, y) => x < 200 && y < 200)
    const { pieces, count } = composePieces([small, big], W, H)
    expect(count).toBe(2)
    expect(pieces[100 * W + 100]).not.toBe(pieces[400 * W + 400])
    expect(pieces[400 * W + 900]).toBe(-1)
  })

  const r = run()
  const region = (k: string) => r.regions.find((g) => g.kind === k)
  const covers = (k: string, pred: (x: number, y: number) => boolean) => {
    const m = region(k)!.mask
    let all = 0, got = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (pred(x, y)) { all++; if (m[y * W + x] >= 128) got++ }
    return got / all
  }

  it('finds the walls and ceiling, and leaves tile, glass and the vanity out', () => {
    expect(covers('walls', (x, y) => kind(x, y) === 'wall')).toBeGreaterThan(0.97)
    expect(covers('walls', (x, y) => kind(x, y) === 'tile' || kind(x, y) === 'glass')).toBeLessThan(0.01)
    expect(covers('walls', (x, y) => kind(x, y) === 'vanity')).toBeLessThan(0.01)
    expect(covers('ceiling', (x, y) => kind(x, y) === 'ceiling')).toBeGreaterThan(0.97)
  })

  it('paints the wall seen in the mirror, not the reflected shower', () => {
    expect(covers('walls', (x, y) => kind(x, y) === 'mirror' && x < 236)).toBeGreaterThan(0.9)
    expect(covers('walls', (x, y) => kind(x, y) === 'mirror' && x > 244)).toBeLessThan(0.02)
  })

  it('suggests no door or trim on the shower', () => {
    expect(region('door')).toBeUndefined()
    expect(region('trim')).toBeUndefined()
  })

  it('has straight edges', () => {
    const m = region('walls')!.mask
    let rows = 0, straight = 0
    for (let y = 170; y < 690; y++) {
      let last = -1
      for (let x = 420; x < 560; x++) if (m[y * W + x] >= 128) last = x
      rows++
      if (Math.abs(last - 499) <= 2) straight++
    }
    expect(straight / rows).toBeGreaterThan(0.98)
  })
})
