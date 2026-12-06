/**
 * Hand a file to the person: on a touch device (the iPad) through the share
 * sheet, where Save to Files and Save Image live; with a mouse, as an ordinary
 * download. Returns false if the share sheet was cancelled.
 */
export async function saveFile(blob: Blob, name: string, title = name.replace(/\.[a-z]+$/i, '')): Promise<boolean> {
  const file = new File([blob], name, { type: blob.type || 'application/octet-stream' })
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  if (touch && nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title })
      return true
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return false
      console.warn('Sharing failed; downloading instead', err)
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
  return true
}
