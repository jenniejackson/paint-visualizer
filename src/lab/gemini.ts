/**
 * Gemini test (lab page only): asks Google's Gemini to outline the surfaces in
 * a photo, or to edit the photo (repaint walls, tidy up). The person's own API
 * key is kept in this browser only (localStorage) and sent only to Google.
 */
import type { RegionKind } from '../ml/regions'

const API = 'https://generativelanguage.googleapis.com/v1beta/models'
const KEY_STORE = 'pv-gemini-key'

/**
 * Free-tier model used for outlining (editable on the page). Google's segmentation docs use
 * gemini-3.8-flash, which answers with polygon outlines; older models send PNG masks that
 * often come back broken.
 */
export const DEFAULT_OUTLINE_MODEL = 'gemini-3.8-flash'
/** Image-editing model ("Nano Banana 2"); needs billing turned on (no free tier). */
export const DEFAULT_EDIT_MODEL = 'gemini-3.1-flash-image'

export const loadKey = () => { try { return localStorage.getItem(KEY_STORE) ?? '' } catch { return '' } }
export const saveKey = (k: string) => { try { if (k) localStorage.setItem(KEY_STORE, k); else localStorage.removeItem(KEY_STORE) } catch { /* private mode */ } }

/**
 * What to ask for, one surface at a time: a short list per call keeps answers small, so the
 * model doesn't run out of room halfway (a long answer is what broke Jennie's first run).
 */
export const OUTLINE_GROUPS: { name: string; labels: string; what: string }[] = [
  { name: 'walls', labels: '"wall"', what: 'the painted walls (drywall or plaster), one entry per wall plane. Include painted wall seen as a reflection in a mirror. Do not include tiled walls, glass, shower doors or the mirrors themselves' },
  { name: 'ceiling', labels: '"ceiling"', what: 'the ceiling' },
  { name: 'trim', labels: '"trim"', what: 'the painted trim: baseboards, door and window casings, crown molding' },
  { name: 'doors and windows', labels: '"door" or "window"', what: 'the doors (not glass shower doors) and windows' },
  { name: 'cabinets', labels: '"cabinet"', what: 'the cabinets and vanities' },
  { name: 'floor', labels: '"floor"', what: 'the floor' },
]

export const outlinePrompt = (g: { labels: string; what: string }) =>
  `Give the segmentation masks for ${g.what} in this room photo. ` +
  'Output a JSON list of segmentation masks where each entry contains the 2D bounding box in the key "box_2d", ' +
  'the segmentation mask in key "mask" as a polygon of [x, y] coordinates normalized to 0-1000, ' +
  `and the text label in the key "label" (use ${g.labels}). If there are none, output [].`

export interface GeminiItem { box_2d: number[]; mask: unknown; label: string }

/** Which of our regions a Gemini label means (null: not one we use). */
export function kindFor(label: string): RegionKind | null {
  const l = label.toLowerCase()
  if (/trim|baseboard|skirting|casing|molding|moulding/.test(l)) return 'trim'
  if (/ceiling/.test(l)) return 'ceiling'
  if (/door/.test(l)) return 'door'
  if (/window/.test(l)) return 'window'
  if (/cabinet|vanity|drawer/.test(l)) return 'cabinets'
  if (/floor/.test(l)) return 'floor'
  if (/wall/.test(l)) return 'walls'
  return null
}

/** The JSON list from a model reply (handles ```json fences, {"boxes": [...]} wrappers and answers cut off partway). */
export function parseItems(text: string): GeminiItem[] {
  const body = text.replace(/^[\s\S]*?```(?:json)?\s*/i, (m) => (m.includes('```') ? '' : m)).replace(/```[\s\S]*$/, '').trim()
  const json = body.startsWith('[') || body.startsWith('{') ? body : text.slice(Math.max(0, text.search(/[[{]/)))
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    data = salvage(json)
  }
  const d = data as { boxes?: unknown; items?: unknown } | unknown[] | null
  const list: unknown[] = Array.isArray(d) ? d : Array.isArray(d?.boxes) ? d.boxes : Array.isArray(d?.items) ? d.items : []
  return list.filter((it): it is GeminiItem => {
    const x = it as GeminiItem
    return !!x && Array.isArray(x.box_2d) && x.box_2d.length === 4 && x.box_2d.every((v) => typeof v === 'number') && typeof x.label === 'string'
  })
}

/** The complete entries of a list that was cut off partway (keeps every whole {...} before the break). */
function salvage(json: string): unknown[] {
  const start = json.indexOf('[')
  if (start < 0) return []
  for (let end = json.lastIndexOf('}'); end > start; end = json.lastIndexOf('}', end - 1)) {
    try {
      const v = JSON.parse(json.slice(start, end + 1) + ']')
      if (Array.isArray(v)) return v
    } catch { /* keep shortening */ }
  }
  return []
}

/** Fill a polygon (pixel coordinates) into a w × h 0/1 map (even-odd scanline fill). */
export function fillPolygon(out: Uint8Array, w: number, h: number, pts: [number, number][]) {
  if (pts.length < 3) return
  let y0 = h, y1 = 0
  for (const [, y] of pts) { y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const xs: number[] = []
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(h - 1, Math.ceil(y1)); y++) {
    const cy = y + 0.5
    xs.length = 0
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xa, ya] = pts[i], [xb, yb] = pts[j]
      if ((ya <= cy) !== (yb <= cy)) xs.push(xa + ((cy - ya) / (yb - ya)) * (xb - xa))
    }
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5))
      for (let x = a; x <= b; x++) out[y * w + x] = 1
    }
  }
}

/**
 * A polygon mask's points in photo pixels. Gemini gives [x, y] pairs on a 0–1000 scale; whether
 * they're relative to the whole photo or to the box isn't pinned down, so: if they all fall inside
 * the box when read as whole-photo coordinates, they are; otherwise they're relative to the box.
 */
export function polygonPixels(item: GeminiItem, w: number, h: number): [number, number][] {
  return polygonsPixels(item, w, h)[0] ?? []
}

const isPoint = (p: unknown): p is number[] => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number'

/** Every polygon of an area in photo pixels (a mask may be one polygon or a list of them). */
export function polygonsPixels(item: GeminiItem, w: number, h: number): [number, number][][] {
  if (!Array.isArray(item.mask)) return []
  const polys: number[][][] = isPoint(item.mask[0]) ? [item.mask as number[][]] : (item.mask as unknown[]).filter(Array.isArray).map((p) => (p as unknown[]).filter(isPoint))
  const [by0, bx0, by1, bx1] = item.box_2d
  const tol = 15
  const all = polys.flat()
  const inBox = all.every(([x, y]) => x >= bx0 - tol && x <= bx1 + tol && y >= by0 - tol && y <= by1 + tol)
  return polys.filter((p) => p.length >= 3).map((pts) => pts.map(([x, y]): [number, number] => inBox
    ? [(x / 1000) * w, (y / 1000) * h]
    : [((bx0 + (x / 1000) * (bx1 - bx0)) / 1000) * w, ((by0 + (y / 1000) * (by1 - by0)) / 1000) * h]))
}

/** The area's box as a 0/1 map: used when its outline came back broken. */
export function boxMask(item: GeminiItem, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h)
  const [y0, x0, y1, x1] = item.box_2d
  fillPolygon(out, w, h, [[(x0 / 1000) * w, (y0 / 1000) * h], [(x1 / 1000) * w, (y0 / 1000) * h], [(x1 / 1000) * w, (y1 / 1000) * h], [(x0 / 1000) * w, (y1 / 1000) * h]])
  return out
}

/** Painting order: later kinds win where Gemini's areas overlap (small things sit on top of walls). */
export const PAINT_ORDER: RegionKind[] = ['walls', 'ceiling', 'floor', 'cabinets', 'window', 'door', 'trim']

async function call(model: string, key: string, body: unknown): Promise<{ candidates?: { content?: { parts?: { text?: string; inlineData?: { mimeType: string; data: string }; inline_data?: { mime_type: string; data: string }; thought?: boolean }[] } }[] }> {
  const res = await fetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg: string = json?.error?.message ?? `HTTP ${res.status}`
    throw Object.assign(new Error(msg), { status: res.status })
  }
  return json
}

/** Asks Gemini for outlines of one group of surfaces in a JPEG (base64). */
export async function outline(model: string, key: string, jpeg64: string, prompt: string): Promise<{ items: GeminiItem[]; raw: string }> {
  const contents = [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: jpeg64 } }] }]
  const ask = async () => {
    try {
      // Thinking off (minimal) gives better outlines, per Google's docs.
      return await call(model, key, { contents, generationConfig: { responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'minimal' } } })
    } catch (err) {
      if ((err as { status?: number }).status !== 400 || !/think/i.test((err as Error).message)) throw err
      return call(model, key, { contents, generationConfig: { responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } } })
    }
  }
  let r
  try {
    r = await ask()
  } catch (err) {
    // Free keys allow only a few requests a minute: wait once and try again.
    if ((err as { status?: number }).status !== 429) throw err
    await new Promise((res) => setTimeout(res, 20000))
    r = await ask()
  }
  const raw = (r.candidates?.[0]?.content?.parts ?? []).filter((p) => p.text && !p.thought).map((p) => p.text).join('')
  return { items: parseItems(raw), raw }
}

/** Asks Gemini to edit a JPEG (base64). Returns the edited image as a data URL, plus any text it said. */
export async function edit(model: string, key: string, jpeg64: string, prompt: string): Promise<{ image: string | null; text: string }> {
  const r = await call(model, key, {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: jpeg64 } }] }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
  })
  const parts = (r.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought)
  const img = parts.map((p) => p.inlineData ?? (p.inline_data ? { mimeType: p.inline_data.mime_type, data: p.inline_data.data } : null)).filter(Boolean).pop()
  return { image: img ? `data:${img.mimeType};base64,${img.data}` : null, text: parts.map((p) => p.text ?? '').join(' ').trim() }
}

export const repaintPrompt = (name: string, hex: string) =>
  `Repaint only the painted walls in this photo with the paint color ${name} (${hex}), as it would look on the walls under this room's lighting. ` +
  'Keep everything else exactly the same: the ceiling, trim, doors, tile, mirror frame, fixtures, furniture, objects, lighting, shadows, camera angle and framing. Do not add or remove anything.'

export const TIDY_PROMPT =
  'Tidy up this room as if for a real-estate photo: clear clutter from counters, shelves and the floor, and neatly make any bed. ' +
  'Keep the room itself exactly the same: walls and their colors, ceiling, trim, doors, cabinets, fixtures, furniture, lighting, camera angle and framing.'

/** Per-kind 0/255 masks from Gemini's areas, painted in PAINT_ORDER so small things sit on top of walls. */
export function composeRegions(areas: { kind: RegionKind; mask: Uint8Array }[], w: number, h: number): { kind: RegionKind; area: number; mask: Uint8Array }[] {
  const label = new Int8Array(w * h).fill(-1)
  PAINT_ORDER.forEach((kind, k) => {
    for (const a of areas) if (a.kind === kind) for (let i = 0; i < label.length; i++) if (a.mask[i]) label[i] = k
  })
  const out: { kind: RegionKind; area: number; mask: Uint8Array }[] = []
  PAINT_ORDER.forEach((kind, k) => {
    const mask = new Uint8Array(w * h)
    let n = 0
    for (let i = 0; i < label.length; i++) if (label[i] === k) { mask[i] = 255; n++ }
    if (n) out.push({ kind, area: n / label.length, mask })
  })
  return out
}

/** Average colour (hex) of the pixels under a mask, or null if the mask is empty. */
export function meanHex(px: Uint8ClampedArray, mask: Uint8Array): string | null {
  let r = 0, g = 0, b = 0, n = 0
  for (let i = 0; i < mask.length; i++) if (mask[i]) { r += px[i * 4]; g += px[i * 4 + 1]; b += px[i * 4 + 2]; n++ }
  if (!n) return null
  const h = (v: number) => Math.round(v / n).toString(16).padStart(2, '0')
  return `#${h(r)}${h(g)}${h(b)}`
}

/** A plain-language message for a failed Gemini call. */
export function friendlyError(err: unknown, editing: boolean): string {
  const msg = err instanceof Error ? err.message : String(err)
  const status = (err as { status?: number })?.status
  if ((status === 400 && /api key/i.test(msg)) || status === 401 || (status === 403 && /key|permission/i.test(msg) && !/billing/i.test(msg)))
    return `Google didn’t accept the key. Check that it was copied in full, or make a new one in Google AI Studio. (${msg})`
  if (editing && (/billing|free tier|limit: ?0|paid/i.test(msg) || status === 429))
    return `Google says photo editing needs billing turned on for this key (it has no free tier; about 4 to 7 cents per edit). Finding surfaces stays free. (${msg})`
  if (status === 429) return `Google’s free limit was reached for now. Wait a minute and try again. (${msg})`
  if (status === 404) return `Google doesn’t know that model name. Check it under Advanced. (${msg})`
  if (/failed to fetch|network/i.test(msg)) return `Couldn’t reach Google. Check the internet connection and try again. (${msg})`
  return msg
}
