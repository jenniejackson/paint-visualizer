/**
 * Compact storage for masks: run-length encoding of the byte values.
 * Masks are mostly long runs of 0 or 255 with short anti-aliased edges, so
 * a 2048×1536 mask (3 MB) typically shrinks to a few KB.
 *
 * Format: repeated [value, varint runLength]. Stored in IndexedDB as a
 * Uint8Array (never as a Blob: Safari corrupts re-saved Blobs).
 */
import type { Mask } from './mask'

export function encodeMask(m: Mask): Uint8Array {
  const d = m.data
  const out: number[] = []
  let i = 0
  while (i < d.length) {
    const v = d[i]
    let j = i + 1
    while (j < d.length && d[j] === v) j++
    let run = j - i
    out.push(v)
    while (run >= 0x80) {
      out.push((run & 0x7f) | 0x80)
      run >>>= 7
    }
    out.push(run)
    i = j
  }
  return Uint8Array.from(out)
}

export function decodeMask(bytes: Uint8Array, width: number, height: number): Mask {
  const data = new Uint8Array(width * height)
  let p = 0, o = 0
  while (p < bytes.length && o < data.length) {
    const v = bytes[p++]
    let run = 0, shift = 0, b: number
    do {
      b = bytes[p++]
      run |= (b & 0x7f) << shift
      shift += 7
    } while (b & 0x80 && p < bytes.length)
    const end = Math.min(data.length, o + run)
    if (v) data.fill(v, o, end)
    o = end
  }
  return { width, height, data }
}

/**
 * Run-length encoding for a map of piece ids (-1 = none), as
 * [varint value + 1, varint runLength] pairs. Used for detection pieces.
 */
export function encodeLabels(d: ArrayLike<number>): Uint8Array {
  const out: number[] = []
  const varint = (v: number) => {
    while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v = Math.floor(v / 128) }
    out.push(v)
  }
  let i = 0
  while (i < d.length) {
    const v = d[i]
    let j = i + 1
    while (j < d.length && d[j] === v) j++
    varint(v + 1)
    varint(j - i)
    i = j
  }
  return Uint8Array.from(out)
}

export function decodeLabels(bytes: Uint8Array, n: number): Int32Array {
  const out = new Int32Array(n).fill(-1)
  let p = 0, o = 0
  const varint = () => {
    let v = 0, mul = 1, b: number
    do { b = bytes[p++]; v += (b & 0x7f) * mul; mul *= 128 } while (b & 0x80 && p < bytes.length)
    return v
  }
  while (p < bytes.length && o < n) {
    const v = varint() - 1
    const end = Math.min(n, o + varint())
    out.fill(v, o, end)
    o = end
  }
  return out
}
