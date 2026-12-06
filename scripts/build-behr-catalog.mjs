#!/usr/bin/env node
/**
 * Build the app's Behr colour catalogue: public/data/behr-colors.json
 *
 *   node scripts/build-behr-catalog.mjs                # default source (pinned snapshot, see below)
 *   node scripts/build-behr-catalog.mjs --input file.json   # a file you saved yourself
 *   node scripts/build-behr-catalog.mjs --url https://...   # any URL in one of the accepted formats
 *
 * Where the data comes from
 * -------------------------
 * Every colour comes from Behr's own public colour index,
 *   https://www.behr.com/colors/color-detail/query-index.json?limit=10000
 * (fields: color-code, color-name, rgbhex, lrv, color-family, archived, ...).
 * behr.com refuses automated downloads from most servers, so by default we read the
 * snapshot of that index published in the MIT-licensed coryking/colormapper project,
 * pinned to one commit and checked against a SHA-256 hash so it can't change under us.
 *
 * Accepted input formats:
 *   - Behr's raw index:            { total, data: [{ "color-code", "color-name", "rgbhex", "lrv", ... }] }
 *   - colormapper's snapshot:      { metadata, colors: [{ code, name, hex, lrv, family, archived, ... }] }
 *
 * Nothing is invented: a record missing a code, name or valid hex stops the build.
 * As an independent check, Behr publishes LRV separately from hex, and LRV is (close to)
 * the relative luminance of the colour, so the script recomputes luminance from each hex
 * and fails if they disagree, which would mean hexes were mangled or guessed.
 * If a record has no LRV, an estimate from the hex is stored and flagged `lrvEst`.
 */
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUTPUT = resolve(ROOT, 'public/data/behr-colors.json')

const DEFAULT_SOURCE = {
  url: 'https://raw.githubusercontent.com/coryking/colormapper/bca35f32ece766ce1e7fdf885cc5e6e789904326/data/behr.json',
  sha256: 'cf5f027e06b24a1a4237dd0182421a027fbe10c7f88c22ea36c7628e309de758',
  description: "Behr's public colour index (behr.com query-index.json), snapshot retrieved 2026-08-29, via coryking/colormapper (MIT) commit bca35f3",
}

/** Families Behr uses for hue. "Marquee" is a product line, not a hue, so those get a hue family computed from the colour. */
const HUE_FAMILIES = ['White', 'Neutral', 'Gray', 'Black', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple']

const args = process.argv.slice(2)
const opt = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

function lin(c) {
  c /= 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
function luminance100(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16)))
  return 100 * (0.2126 * r + 0.7152 * g + 0.0722 * b)
}
function lch(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16)))
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
  const y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
  const L = 116 * f(y) - 16, A = 500 * (f(x) - f(y)), B = 200 * (f(y) - f(z))
  return { L, C: Math.hypot(A, B), h: ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360 }
}
/** Hue family for colours Behr files under a non-hue family (Marquee). */
function hueFamily(hex) {
  const { L, C, h } = lch(hex)
  if (C < 6) return L > 88 ? 'White' : L < 22 ? 'Black' : 'Gray'
  if (C < 14 && h > 40 && h < 110) return L > 90 ? 'White' : 'Neutral'
  if (h < 40 || h >= 345) return 'Red'
  if (h < 70) return 'Orange'
  if (h < 105) return 'Yellow'
  if (h < 190) return 'Green'
  if (h < 290) return 'Blue'
  return 'Purple'
}

function normalise(raw) {
  if (Array.isArray(raw?.data)) {
    if (typeof raw.total === 'number' && raw.total !== raw.data.length) throw new Error(`Index says ${raw.total} colours but has ${raw.data.length}`)
    return raw.data.map((r) => ({
      code: r['color-code'], name: r['color-name'], hex: r.rgbhex ? `#${String(r.rgbhex).replace('#', '')}` : undefined,
      lrv: r.lrv, family: r['color-family'], archived: r.archived === true || r.archived === 'true',
    }))
  }
  if (Array.isArray(raw?.colors)) return raw.colors
  throw new Error('Unrecognised input format (expected Behr index { data: [...] } or { colors: [...] })')
}

async function load() {
  const input = opt('--input')
  const url = opt('--url') ?? (input ? undefined : DEFAULT_SOURCE.url)
  let text, source
  if (input) {
    text = await readFile(resolve(input), 'utf8')
    source = `local file ${input}`
  } else {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status} for ${url}`)
    text = await res.text()
    source = url === DEFAULT_SOURCE.url ? DEFAULT_SOURCE.description : url
  }
  const sha256 = createHash('sha256').update(text).digest('hex')
  if (url === DEFAULT_SOURCE.url && sha256 !== DEFAULT_SOURCE.sha256) throw new Error(`Pinned snapshot hash mismatch: got ${sha256}`)
  return { raw: JSON.parse(text), source, sha256 }
}

async function main() {
  const { raw, source, sha256 } = await load()
  const records = normalise(raw)
  const seen = new Set()
  const colors = []
  const lrvMisfits = []
  let estimated = 0
  for (const r of records) {
    const code = String(r.code ?? '').trim()
    const name = String(r.name ?? '').trim()
    const hex = String(r.hex ?? '').trim().toLowerCase()
    if (!code || !name || !/^#[0-9a-f]{6}$/.test(hex)) throw new Error(`Incomplete record: ${JSON.stringify(r)}`)
    const key = code.toUpperCase()
    if (seen.has(key)) throw new Error(`Duplicate colour code ${code}`)
    seen.add(key)

    const y = luminance100(hex)
    const lrvNum = r.lrv === null || r.lrv === undefined || r.lrv === '' ? NaN : Number(r.lrv)
    const color = { code, name, hex }
    if (Number.isFinite(lrvNum) && lrvNum > 0) {
      color.lrv = lrvNum
      if (Math.abs(lrvNum - y) > 6) lrvMisfits.push(`${code} ${name}: LRV ${lrvNum} vs luminance ${y.toFixed(1)}`)
    } else {
      color.lrv = Math.round(y)
      color.lrvEst = true
      estimated++
    }
    const fam = r.family && HUE_FAMILIES.includes(r.family) ? r.family : hueFamily(hex)
    color.family = fam
    if (r.family && !HUE_FAMILIES.includes(r.family)) color.collection = r.family
    if (r.archived) color.retired = true
    colors.push(color)
  }

  // A handful of saturated yellows sit ~3 off (Behr measures LRV on the physical chip);
  // anything beyond a few percent of records means the hexes don't belong to these LRVs.
  if (lrvMisfits.length > colors.length * 0.01) {
    throw new Error(`${lrvMisfits.length} colours have an LRV that doesn't match their hex:\n${lrvMisfits.slice(0, 20).join('\n')}`)
  }

  colors.sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }))
  const retired = colors.filter((c) => c.retired).length
  const out = {
    meta: {
      brand: 'Behr',
      source,
      sourceSha256: sha256,
      retrievedAt: raw?.metadata?.retrieved_at ?? new Date().toISOString().slice(0, 10),
      builtAt: new Date().toISOString().slice(0, 10),
      count: colors.length,
      retired,
      lrvEstimated: estimated,
      note: 'Color names and codes belong to Behr. On-screen colors are approximations of physical paint.',
    },
    colors,
  }
  await mkdir(dirname(OUTPUT), { recursive: true })
  // One colour per line: small, and diffs stay readable when the catalogue is refreshed.
  const body = `{"meta":${JSON.stringify(out.meta, null, 1)},\n"colors":[\n${colors.map((c) => JSON.stringify(c)).join(',\n')}\n]}\n`
  await writeFile(OUTPUT, body)
  console.log(`Wrote ${colors.length} Behr colours (${colors.length - retired} current, ${retired} retired, ${estimated} with estimated LRV, ${lrvMisfits.length} LRV outliers within tolerance) to ${OUTPUT}`)
}

main().catch((err) => {
  console.error(`\nCatalogue NOT written: ${err.message}`)
  process.exit(1)
})
