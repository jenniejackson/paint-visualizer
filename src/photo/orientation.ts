/**
 * EXIF orientation.
 *
 * Current Safari, Chrome and Firefox apply EXIF orientation when decoding, so
 * usually nothing needs doing. `browserAppliesOrientation` checks this once
 * with a tiny generated JPEG; if it returns false we rotate manually using
 * `orientationTransform`.
 */

/** Width/height after applying orientation (5..8 swap the axes). */
export function orientedSize(orientation: number, width: number, height: number) {
  return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height }
}

/**
 * Canvas transform `[a, b, c, d, e, f]` (for `ctx.setTransform`) that draws a
 * raw (unrotated) image of size (w, h) upright into a canvas of the oriented
 * size. Values per the EXIF spec.
 */
export function orientationTransform(orientation: number, w: number, h: number): [number, number, number, number, number, number] {
  switch (orientation) {
    case 2: return [-1, 0, 0, 1, w, 0]
    case 3: return [-1, 0, 0, -1, w, h]
    case 4: return [1, 0, 0, -1, 0, h]
    case 5: return [0, 1, 1, 0, 0, 0]
    case 6: return [0, 1, -1, 0, h, 0]
    case 7: return [0, -1, -1, 0, h, w]
    case 8: return [0, -1, 1, 0, 0, w]
    default: return [1, 0, 0, 1, 0, 0]
  }
}

/** Build a minimal APP1/EXIF segment carrying only an orientation tag. */
export function exifOrientationSegment(orientation: number): Uint8Array {
  // FFE1, length 34 (includes the 2 length bytes), "Exif\0\0",
  // big-endian TIFF header, IFD with one entry: 0x0112 SHORT 1 = orientation.
  return new Uint8Array([
    0xff, 0xe1, 0x00, 0x22,
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01,
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,
  ])
}

/** Insert an EXIF segment right after the JPEG SOI marker. */
export function withExifOrientation(jpeg: Uint8Array, orientation: number): Uint8Array {
  const seg = exifOrientationSegment(orientation)
  const out = new Uint8Array(jpeg.length + seg.length)
  out.set(jpeg.subarray(0, 2), 0)
  out.set(seg, 2)
  out.set(jpeg.subarray(2), 2 + seg.length)
  return out
}

let cached: Promise<boolean> | null = null

/** Does `createImageBitmap` already apply EXIF orientation? (Cached.) */
export function browserAppliesOrientation(): Promise<boolean> {
  cached ??= (async () => {
    try {
      const c = document.createElement('canvas')
      c.width = 2
      c.height = 1
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg'))
      if (!blob) return true
      const tagged = withExifOrientation(new Uint8Array(await blob.arrayBuffer()), 6)
      const bmp = await createImageBitmap(new Blob([tagged as BlobPart], { type: 'image/jpeg' }))
      const applied = bmp.width === 1 && bmp.height === 2
      bmp.close()
      return applied
    } catch {
      return true
    }
  })()
  return cached
}
