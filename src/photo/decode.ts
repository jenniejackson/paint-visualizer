/** Turn an uploaded file into something every browser can decode, plus its EXIF orientation. */
import { isHeicFile } from './formats'
import { browserAppliesOrientation } from './orientation'

export class PhotoError extends Error {}

async function canDecode(blob: Blob): Promise<boolean> {
  try {
    const bmp = await createImageBitmap(blob)
    bmp.close()
    return true
  } catch {
    return false
  }
}

export interface Decodable {
  blob: Blob
  /** Orientation still to apply manually (1 when the browser handles it). */
  orientation: number
  convertedFromHeic: boolean
}

export async function toDecodable(file: File, onStage?: (stage: 'converting') => void): Promise<Decodable> {
  if (await isHeicFile(file)) {
    // Safari on iPad decodes HEIC natively; other browsers need conversion.
    if (await canDecode(file)) return { blob: file, orientation: 1, convertedFromHeic: false }
    onStage?.('converting')
    try {
      const { default: heic2any } = await import('heic2any')
      const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.95 })
      const blob = Array.isArray(out) ? out[0] : out
      // libheif applies the HEIC rotation while converting.
      return { blob, orientation: 1, convertedFromHeic: true }
    } catch (err) {
      console.error(err)
      throw new PhotoError("This HEIC photo couldn't be converted. Try exporting it as JPEG from Photos, or open the app in Safari.")
    }
  }

  let orientation = 1
  if (!(await browserAppliesOrientation())) {
    try {
      const { orientation: readOrientation } = await import('exifr')
      orientation = (await readOrientation(file)) ?? 1
    } catch {
      orientation = 1
    }
  }
  return { blob: file, orientation, convertedFromHeic: false }
}
