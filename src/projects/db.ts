/**
 * Local storage in IndexedDB (via Dexie). Nothing leaves the device.
 *
 * A project is one room; it holds several photos (e.g. one per wall plus a
 * panorama). Later milestones add surfaces, masks and schemes per project.
 */
import Dexie, { type EntityTable, type Table } from 'dexie'
import type { Gains } from '../color/whiteBalance'
import type { PhotoKind } from '../photo/sizing'
import type { Sheen } from '../color/recolor'
import type { RegionKind } from '../ml/regions'
import type { TrimResult } from '../ml/analyze'
import type { RoomSize } from '../schemes/estimate'
import type { Straighten } from '../schemes/straighten'

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  /** Small painted picture for the rooms screen, and the colours on it. */
  cover?: Blob
  coverColors?: string[]
  /** The photo the cover was made from. */
  coverPhotoId?: string
}

export type WhiteBalance =
  | { mode: 'none' }
  | { mode: 'sample' | 'auto'; gains: Gains; enabled: boolean; samplePoint?: { x: number; y: number } }

export interface Photo {
  id: string
  projectId: string
  name: string
  kind: PhotoKind
  /** The file exactly as uploaded (kept, never modified). */
  original: Blob
  /** Downscaled, upright JPEG that all processing uses. */
  working: Blob
  /**
   * Optional edited version of `working` with the same size. When present,
   * everything downstream uses it instead of `working`. Never written by the
   * app (photo records are write-once): clutter removal is stored as patches
   * in the `cleanups` table and drawn over this at load time.
   */
  edited?: Blob
  thumb: Blob
  width: number
  height: number
  originalWidth: number
  originalHeight: number
  /**
   * Legacy (v1 only): white balance now lives in `photoSettings`. Copied there
   * by the v2 upgrade; never written any more.
   */
  whiteBalance?: WhiteBalance
  createdAt: number
}

/**
 * Editable per-photo settings, kept apart from the photo's image Blobs.
 *
 * Photo records are WRITE-ONCE: never `update`/`put` a photo after adding it.
 * Safari corrupts Blobs that are read from IndexedDB and saved again
 * (WebKit bug 235687: "WebKitBlobResource error 1"), and any update of a
 * record rewrites every field, Blobs included. Anything that changes after
 * upload goes in this table (or another Blob-free table) instead.
 */
export interface PhotoSettings {
  photoId: string
  /** `undefined` until the user has done (or skipped) the white-balance step. */
  whiteBalance?: WhiteBalance
}

/** A favourite Behr colour (shared by all rooms). */
export interface FavoriteColor {
  code: string
  addedAt: number
}

/** A recently used Behr colour (shared by all rooms). */
export interface RecentColor {
  code: string
  usedAt: number
}

export type SurfaceKind = 'walls' | 'trim' | 'ceiling' | 'door' | 'custom'

/**
 * Something to paint in a room (Walls, Trim, a custom "Accent wall"...).
 * Its colour and sheen apply to every photo of the room; the area it covers
 * is a separate mask per photo (`SurfaceMask`).
 */
export interface Surface {
  id: string
  projectId: string
  name: string
  kind: SurfaceKind
  /** Behr colour code, or undefined until one is chosen. */
  colorCode?: string
  sheen: Sheen
  hidden: boolean
  /** Paint order: higher is drawn on top where areas overlap. */
  order: number
  createdAt: number
}

/**
 * The area a surface covers in one photo, one byte per working-copy pixel,
 * run-length encoded (see src/mask/rle.ts). Stored as a Uint8Array, never a
 * Blob, so it can be rewritten safely on Safari.
 */
export interface SurfaceMask {
  photoId: string
  surfaceId: string
  width: number
  height: number
  rle: Uint8Array
  updatedAt: number
}

/**
 * Surfaces suggested by automatic detection for one photo (see src/ml/).
 * Kept after they're used, so they can be reviewed again and so later steps
 * (e.g. colour harmony) can find the floor and furniture.
 */
export interface Detection {
  photoId: string
  width: number
  height: number
  /** `suggested` until the person uses or dismisses them. */
  status: 'suggested' | 'applied' | 'dismissed'
  regions: { kind: RegionKind; area: number; rle: Uint8Array }[]
  trim: TrimResult
  createdAt: number
  /** Detection method version (see DETECTION_VERSION); missing = 1. */
  version?: number
  /**
   * The outlined pieces the regions were built from (ids, -1 = none) at a
   * medium size, run-length encoded (encodeLabels). Lets a wrongly named piece
   * be fixed with one tap. Missing for older detections.
   */
  pieces?: { width: number; height: number; rle: Uint8Array }
}

/**
 * One clutter removal in a photo: the filled-in pixels as a PNG with soft
 * edges (alpha), drawn over the working copy at (x, y). Stored as bytes, never
 * a Blob (see PhotoSettings). Small JPEG thumbnails of the spot before and
 * after are kept for the list of removals.
 */
export interface CleanupPatch {
  id: string
  x: number
  y: number
  width: number
  height: number
  png: Uint8Array
  before: Uint8Array
  after: Uint8Array
  /** Which model filled it (see src/cleanup/protocol.ts). */
  model: string
  createdAt: number
}

/** Clutter removed from one photo, drawn over the working copy in order. */
export interface Cleanup {
  photoId: string
  width: number
  height: number
  patches: CleanupPatch[]
  updatedAt: number
}

/**
 * A fixed element of a room (floor, cabinets, sofa, a tile sample...) and its
 * dominant colours, used to suggest paint palettes that suit it. Found
 * automatically from detected regions, picked by tapping the room photo, or
 * from a separate close-up photo. Only small bytes are stored, never Blobs
 * (see PhotoSettings).
 */
export interface FixedElement {
  id: string
  projectId: string
  /** e.g. "Floor", "Sofa", "Tile sample". */
  label: string
  source: 'detected' | 'photo' | 'closeup'
  /** For detected elements: which photo and region they came from. */
  photoId?: string
  regionKind?: RegionKind
  /** 1–5 dominant colours, heaviest first; weights add up to 1. */
  colors: { hex: string; weight: number }[]
  /** Small JPEG of the close-up, as bytes. */
  thumb?: Uint8Array
  /** Removed by the person (kept so detection doesn't add it back). */
  hidden?: boolean
  createdAt: number
}

/** One surface's paint in a saved scheme. */
export interface SchemeEntry {
  surfaceId: string
  /** The surface's name when saved (shown if the surface is later deleted or renamed). */
  name: string
  colorCode?: string
  sheen: Sheen
}

/** A saved colour scheme for a room: a colour and sheen for each surface. */
export interface Scheme {
  id: string
  projectId: string
  name: string
  entries: SchemeEntry[]
  /**
   * The colours that make up this scheme's palette (Behr codes), kept even if
   * no surface uses one after editing, so colours can be swapped between
   * surfaces. Missing on older schemes: the entries' colours are used.
   */
  palette?: string[]
  createdAt: number
  updatedAt: number
}

/** A room's measurements and paint settings for the shopping list (see src/schemes/estimate.ts). */
export interface RoomSizeRecord extends RoomSize {
  projectId: string
  /** Whether the person has entered measurements (otherwise defaults are shown). */
  measured: boolean
}

/** How a photo is shown in the final room view: straightening found automatically, and any hand adjustment. */
export interface PhotoView {
  photoId: string
  /** Found from the photo's straight edges (see src/schemes/straighten.ts). */
  auto?: Straighten & { confidence: 'good' | 'rough' | 'none'; version: number }
  /** Set with the sliders; replaces `auto` for this photo. */
  manual?: Straighten
}

/** Final room view settings for a room. */
export interface RoomView {
  projectId: string
  straighten: boolean
  matchLight: boolean
}

export class PaintDB extends Dexie {
  projects!: EntityTable<Project, 'id'>
  photos!: EntityTable<Photo, 'id'>
  photoSettings!: EntityTable<PhotoSettings, 'photoId'>
  favorites!: EntityTable<FavoriteColor, 'code'>
  recents!: EntityTable<RecentColor, 'code'>
  surfaces!: EntityTable<Surface, 'id'>
  masks!: Table<SurfaceMask, [string, string]>
  detections!: EntityTable<Detection, 'photoId'>
  cleanups!: EntityTable<Cleanup, 'photoId'>
  fixed!: EntityTable<FixedElement, 'id'>
  schemes!: EntityTable<Scheme, 'id'>
  roomSizes!: EntityTable<RoomSizeRecord, 'projectId'>
  photoViews!: EntityTable<PhotoView, 'photoId'>
  roomViews!: EntityTable<RoomView, 'projectId'>

  constructor(name = 'paint-visualizer') {
    super(name)
    this.version(1).stores({
      projects: 'id, updatedAt',
      photos: 'id, projectId, [projectId+createdAt]',
    })
    // v2: move editable settings out of photo records (see PhotoSettings).
    // The upgrade only *reads* photos, so their Blobs are never re-saved.
    this.version(2)
      .stores({ photoSettings: 'photoId' })
      .upgrade(async (tx) => {
        const settings: PhotoSettings[] = []
        await tx.table<Photo>('photos').each((p) => {
          if (p.whiteBalance) settings.push({ photoId: p.id, whiteBalance: p.whiteBalance })
        })
        if (settings.length) await tx.table<PhotoSettings>('photoSettings').bulkPut(settings)
      })
    // v3: favourite and recent Behr colours (shared by all rooms).
    this.version(3).stores({
      favorites: 'code, addedAt',
      recents: 'code, usedAt',
    })
    // v4: paint surfaces per room and their masks per photo.
    this.version(4).stores({
      surfaces: 'id, projectId',
      masks: '[photoId+surfaceId], photoId, surfaceId',
    })
    // v5: automatically detected surfaces per photo.
    this.version(5).stores({ detections: 'photoId' })
    // v6: clutter removed from photos (the photo records themselves stay write-once).
    this.version(6).stores({ cleanups: 'photoId' })
    // v7: a room's fixed elements and their colours (for harmony suggestions).
    this.version(7).stores({ fixed: 'id, projectId' })
    // v8: saved colour schemes and room measurements (shopping list).
    this.version(8).stores({ schemes: 'id, projectId', roomSizes: 'projectId' })
    // v9: final room view straightening and settings.
    this.version(9).stores({ photoViews: 'photoId', roomViews: 'projectId' })
  }
}

export const db = new PaintDB()
