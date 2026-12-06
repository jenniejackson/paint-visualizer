/**
 * Paint quantity estimate for one room, and practical purchase sizes.
 *
 * All lengths are in feet and areas in square feet (Behr's US sizes). Pure
 * functions, tested in tests/estimate.test.ts. The math is returned as
 * plain-language lines so the shopping list can show how each number was found.
 */
import type { SurfaceKind } from '../projects/db'
import type { Sheen } from '../color/recolor'

export interface RoomSize {
  /** Floor length and width, and wall height (floor to ceiling), in feet. */
  length: number
  width: number
  height: number
  doors: number
  windows: number
  /** Door and window sizes in feet (standard defaults below). */
  doorWidth: number
  doorHeight: number
  windowWidth: number
  windowHeight: number
  /** Paint both faces of each door (e.g. a closet door seen from both rooms). */
  doorBothSides: boolean
  /** Count crown molding along the ceiling as trim. */
  crown: boolean
  /** Trim board width in inches (baseboards and casings), used to turn feet of trim into an area. */
  trimInches: number
  coats: number
  /** Square feet one gallon covers per coat. */
  coverage: number
  roomType: RoomType
  /** Areas for custom surfaces (e.g. Accent wall), by surface id. */
  custom: Record<string, { area: number; ofWalls: boolean }>
}

export type RoomType = 'living' | 'bedroom' | 'kitchen' | 'bathroom' | 'kids' | 'hallway' | 'dining'

export const ROOM_TYPES: { value: RoomType; label: string }[] = [
  { value: 'living', label: 'Living room or family room' },
  { value: 'bedroom', label: 'Bedroom (adults)' },
  { value: 'dining', label: 'Dining room or other low-traffic room' },
  { value: 'kitchen', label: 'Kitchen' },
  { value: 'bathroom', label: 'Bathroom or laundry' },
  { value: 'kids', label: "Kids' room or playroom" },
  { value: 'hallway', label: 'Hallway, entry or stairs' },
]

export const DEFAULT_ROOM: RoomSize = {
  length: 12, width: 12, height: 8,
  doors: 1, windows: 1,
  // A standard interior door is 3 ft × 6 ft 8 in; a typical window about 3 ft × 4 ft.
  doorWidth: 3, doorHeight: 6.67, windowWidth: 3, windowHeight: 4,
  doorBothSides: false, crown: false, trimInches: 4,
  coats: 2, coverage: 350, roomType: 'living', custom: {},
}

/** How a surface is measured. Custom surfaces have an area typed in. */
export type MeasureKind = Exclude<SurfaceKind, 'custom'> | 'custom'

export interface AreaResult {
  /** Square feet to paint (one coat). */
  area: number
  /** How it was worked out, e.g. "2 × (12 + 12) × 8 ft = 384 sq ft". */
  steps: string[]
}

const r1 = (n: number) => Math.round(n * 10) / 10
/** "12", "6.7", no trailing zeros. */
export const num = (n: number) => String(r1(n))
const sq = (n: number) => `${Math.round(n)} sq ft`

/** Sum of custom areas counted as part of the walls (they're taken off the walls). */
function customWallArea(room: RoomSize, customIds: string[]): number {
  return customIds.reduce((s, id) => s + (room.custom[id]?.ofWalls ? Math.max(0, room.custom[id].area || 0) : 0), 0)
}

/**
 * Area of one surface. `customIds` are the room's custom surfaces that have
 * a colour (custom wall areas are subtracted from Walls).
 */
export function surfaceArea(kind: MeasureKind, room: RoomSize, opts: { surfaceId?: string; customIds?: string[] } = {}): AreaResult {
  const L = Math.max(0, room.length), W = Math.max(0, room.width), H = Math.max(0, room.height)
  const perimeter = 2 * (L + W)
  const doorArea = room.doorWidth * room.doorHeight
  const windowArea = room.windowWidth * room.windowHeight
  switch (kind) {
    case 'walls': {
      const gross = perimeter * H
      const steps = [`2 × (${num(L)} + ${num(W)}) × ${num(H)} ft = ${sq(gross)}`]
      let area = gross
      if (room.doors > 0) {
        area -= room.doors * doorArea
        steps.push(`minus ${room.doors} door${room.doors === 1 ? '' : 's'} (${num(room.doorWidth)} × ${num(room.doorHeight)} ft each) = ${sq(room.doors * doorArea)}`)
      }
      if (room.windows > 0) {
        area -= room.windows * windowArea
        steps.push(`minus ${room.windows} window${room.windows === 1 ? '' : 's'} (${num(room.windowWidth)} × ${num(room.windowHeight)} ft each) = ${sq(room.windows * windowArea)}`)
      }
      const custom = customWallArea(room, opts.customIds ?? [])
      if (custom > 0) {
        area -= custom
        steps.push(`minus walls painted another color = ${sq(custom)}`)
      }
      area = Math.max(0, area)
      if (steps.length > 1) steps.push(`= ${sq(area)}`)
      return { area, steps }
    }
    case 'ceiling': {
      const area = L * W
      return { area, steps: [`${num(L)} × ${num(W)} ft = ${sq(area)}`] }
    }
    case 'door': {
      const sides = room.doorBothSides ? 2 : 1
      const area = room.doors * doorArea * sides
      return {
        area,
        steps: [`${room.doors} door${room.doors === 1 ? '' : 's'} × ${num(room.doorWidth)} × ${num(room.doorHeight)} ft${sides === 2 ? ' × 2 sides' : ''} = ${sq(area)}`],
      }
    }
    case 'trim': {
      const base = Math.max(0, perimeter - room.doors * room.doorWidth)
      const doorCasing = room.doors * (2 * room.doorHeight + room.doorWidth)
      const windowCasing = room.windows * 2 * (room.windowWidth + room.windowHeight)
      const crown = room.crown ? perimeter : 0
      const feet = base + doorCasing + windowCasing + crown
      const widthFt = Math.max(0, room.trimInches) / 12
      const area = feet * widthFt
      const parts = [`baseboards ${num(base)} ft`]
      if (doorCasing) parts.push(`door frames ${num(doorCasing)} ft`)
      if (windowCasing) parts.push(`window frames ${num(windowCasing)} ft`)
      if (crown) parts.push(`crown ${num(crown)} ft`)
      return {
        area,
        steps: [parts.join(' + ') + ` = ${num(feet)} ft of trim`, `${num(feet)} ft × ${num(room.trimInches)} in wide = ${sq(area)}`],
      }
    }
    case 'custom': {
      const area = Math.max(0, room.custom[opts.surfaceId ?? '']?.area || 0)
      return { area, steps: area ? [`${sq(area)} (entered)`] : ['Enter its area to estimate it'] }
    }
  }
}

export interface Purchase {
  fiveGallon: number
  gallons: number
  quarts: number
}

/**
 * Practical cans for a number of gallons. Up to half a gallon is bought in
 * quarts; above that, whole gallons, plus a quart when the extra is a
 * quarter gallon or less. Four gallons or more become 5-gallon buckets
 * (a bucket usually costs about the same as four gallons).
 */
export function purchaseFor(gallonsNeeded: number): Purchase {
  const g = Math.max(0, gallonsNeeded)
  // Ignore floating-point dust (e.g. 2.0000001).
  const need = Math.round(g * 1000) / 1000
  if (need <= 0) return { fiveGallon: 0, gallons: 0, quarts: 0 }
  if (need <= 0.5) return { fiveGallon: 0, gallons: 0, quarts: Math.ceil(need / 0.25 - 1e-9) }
  let whole = Math.floor(need)
  const frac = need - whole
  let quarts = 0
  if (frac > 0.25) whole += 1
  else if (frac > 0) quarts = 1
  let fiveGallon = Math.floor(whole / 5)
  whole -= fiveGallon * 5
  if (whole >= 4) {
    fiveGallon += 1
    whole = 0
    quarts = 0
  }
  return { fiveGallon, gallons: whole, quarts }
}

export function purchaseText(p: Purchase): string {
  const parts: string[] = []
  if (p.fiveGallon) parts.push(`${p.fiveGallon} five-gallon bucket${p.fiveGallon === 1 ? '' : 's'}`)
  if (p.gallons) parts.push(`${p.gallons} gallon${p.gallons === 1 ? '' : 's'}`)
  if (p.quarts) parts.push(`${p.quarts} quart${p.quarts === 1 ? '' : 's'}`)
  return parts.length ? parts.join(' + ') : 'Nothing'
}

/** Total gallons a purchase holds. */
export const purchaseGallons = (p: Purchase) => p.fiveGallon * 5 + p.gallons + p.quarts / 4

export interface Estimate {
  area: number
  gallons: number
  purchase: Purchase
  steps: string[]
}

/** Gallons for an area with the room's coats and coverage. */
export function estimateFor(area: AreaResult, room: RoomSize): Estimate {
  const coats = Math.max(1, Math.round(room.coats))
  const coverage = Math.max(50, room.coverage)
  const gallons = (area.area * coats) / coverage
  const purchase = purchaseFor(gallons)
  return {
    area: area.area,
    gallons,
    purchase,
    steps: area.area
      ? [...area.steps, `${sq(area.area)} × ${coats} coat${coats === 1 ? '' : 's'} ÷ ${num(coverage)} sq ft per gallon = ${gallons.toFixed(2)} gallons`, `Buy ${purchaseText(purchase).toLowerCase()}`]
      : area.steps,
  }
}

// ----- sheen recommendations ----------------------------------------------

export interface SheenAdvice {
  sheen: Sheen
  why: string
}

const isWet = (t: RoomType) => t === 'bathroom' || t === 'kitchen'

/**
 * The sheen usually recommended for a surface in a room type: walls eggshell
 * (satin where it gets wet or scuffed, matte in quiet rooms), ceilings flat,
 * trim and doors semi-gloss. Custom surfaces follow walls, except cabinets
 * (semi-gloss) and anything named like trim or a door.
 */
export function recommendedSheen(kind: SurfaceKind, roomType: RoomType, name = ''): SheenAdvice {
  const n = name.toLowerCase()
  if (kind === 'ceiling') {
    return isWet(roomType)
      ? { sheen: 'flat', why: 'Flat hides flaws overhead. In a steamy room, a bath-rated or mildew-resistant ceiling paint helps.' }
      : { sheen: 'flat', why: 'Flat hides bumps and patches overhead and cuts glare.' }
  }
  if (kind === 'trim' || kind === 'door' || (kind === 'custom' && /trim|door|cabinet|molding|moulding|baseboard|railing|banister/.test(n))) {
    return { sheen: 'semi-gloss', why: 'Semi-gloss is tough and wipes clean where hands and shoes touch.' }
  }
  switch (roomType) {
    case 'bathroom':
      return { sheen: 'satin', why: 'Satin stands up to moisture and wiping in bathrooms and laundry rooms.' }
    case 'kitchen':
      return { sheen: 'satin', why: 'Satin wipes clean of splashes and grease in a kitchen.' }
    case 'kids':
      return { sheen: 'satin', why: "Satin scrubs clean of fingerprints and crayon in kids' rooms." }
    case 'hallway':
      return { sheen: 'satin', why: 'Satin handles bumps and scuffs in busy hallways.' }
    case 'dining':
    case 'bedroom':
      return { sheen: 'eggshell', why: 'Eggshell has a soft look and still wipes clean. Matte also works in a quiet room.' }
    case 'living':
      return { sheen: 'eggshell', why: 'Eggshell has a soft look and still wipes clean.' }
  }
}
