/** File type detection. Browsers often report HEIC files with an empty MIME type, so check the bytes too. */

const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']

/** True if the first bytes are an ISO-BMFF `ftyp` box with a HEIF/HEIC brand. */
export function isHeicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false
  const box = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7])
  if (box !== 'ftyp') return false
  const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11])
  return HEIC_BRANDS.includes(brand)
}

export function looksLikeHeicName(name: string, type: string): boolean {
  return /image\/hei[cf]/i.test(type) || /\.hei[cf]$/i.test(name)
}

export async function isHeicFile(file: Blob & { name?: string }): Promise<boolean> {
  if (looksLikeHeicName(file.name ?? '', file.type)) return true
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer())
  return isHeicBytes(head)
}

export const ACCEPT = 'image/jpeg,image/png,image/heic,image/heif,.heic,.heif,.jpg,.jpeg,.png'

export function isSupportedName(name: string, type: string): boolean {
  return /^image\/(jpeg|png|hei[cf])$/i.test(type) || /\.(jpe?g|png|hei[cf])$/i.test(name)
}
