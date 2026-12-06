/**
 * Getting a picture from a link or the clipboard, for adding furniture, art,
 * rugs or bedding to a room's colours.
 *
 * The app runs entirely in the browser, and browsers only let a web page read
 * another site's pictures when that site allows it (CORS). Many image links
 * work; most shop product pages and many shop images don't. When a link
 * can't be read, the person is asked to copy the picture itself and paste it.
 */
export class LinkError extends Error {}

const BLOCKED =
  "That site doesn't let other apps load its pictures. Instead, press and hold the picture on the site, choose Copy, then come back and tap Paste picture. A screenshot works too."

/** og:image / twitter:image from a page's HTML. */
export function imageFromHtml(html: string, base: string): string | null {
  const m = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image)["'][^>]*>/i)
  const content = m?.[0].match(/content=["']([^"']+)["']/i)?.[1]
  if (!content) return null
  try { return new URL(content.replace(/&amp;/g, '&'), base).href } catch { return null }
}

async function get(url: string): Promise<Response> {
  try {
    const r = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' })
    if (!r.ok) throw new LinkError(`That link didn't load (error ${r.status}). Check it, or copy and paste the picture instead.`)
    return r
  } catch (err) {
    if (err instanceof LinkError) throw err
    throw new LinkError(BLOCKED)
  }
}

/** A picture from a link: a direct image link, or a page whose preview image can be read. */
export async function imageFromLink(input: string): Promise<Blob> {
  let url: URL
  try { url = new URL(input.trim()) } catch { throw new LinkError('That doesn\'t look like a link. It should start with https://') }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new LinkError('That doesn\'t look like a link. It should start with https://')
  const r = await get(url.href)
  const type = r.headers.get('content-type') ?? ''
  if (type.startsWith('image/')) return r.blob()
  if (type.includes('html')) {
    const img = imageFromHtml(await r.text(), url.href)
    if (img) {
      const r2 = await get(img)
      if ((r2.headers.get('content-type') ?? '').startsWith('image/')) return r2.blob()
    }
    throw new LinkError("No picture was found at that page. Copy the picture itself and tap Paste picture instead.")
  }
  throw new LinkError("That link isn't a picture. Copy the picture itself and tap Paste picture instead.")
}

/** The first picture on the clipboard (needs a tap; Safari shows a small Paste button to confirm). */
export async function imageFromClipboard(): Promise<Blob> {
  if (!navigator.clipboard?.read) throw new LinkError('This browser can\'t paste pictures here. Save the picture to Photos and choose it instead.')
  let items: ClipboardItems
  try { items = await navigator.clipboard.read() } catch { throw new LinkError('Pasting was not allowed. Try again and tap Paste when it appears.') }
  for (const item of items) {
    const type = item.types.find((t) => t.startsWith('image/'))
    if (type) return item.getType(type)
  }
  throw new LinkError('There\'s no picture on the clipboard. Press and hold a picture, choose Copy, then try again.')
}
