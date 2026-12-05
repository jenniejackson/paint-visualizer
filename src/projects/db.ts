/**
 * Local storage in IndexedDB (via Dexie). Nothing leaves the device.
 *
 * A project is one room; it holds several photos (e.g. one per wall plus a
 * panorama). Later milestones add surfaces, masks and schemes per project.
 */
import Dexie, { type EntityTable } from 'dexie'
import type { Gains } from '../color/whiteBalance'
import type { PhotoKind } from '../photo/sizing'

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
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
   * Optional edited version of `working` with the same size (e.g. clutter
   * removed by a future inpainting step). When present, everything downstream
   * (white balance, masks, recolouring) uses it instead of `working`.
   */
  edited?: Blob
  thumb: Blob
  width: number
  height: number
  originalWidth: number
  originalHeight: number
  /** `undefined` until the user has done (or skipped) the white-balance step. */
  whiteBalance?: WhiteBalance
  createdAt: number
}

export class PaintDB extends Dexie {
  projects!: EntityTable<Project, 'id'>
  photos!: EntityTable<Photo, 'id'>

  constructor(name = 'paint-visualizer') {
    super(name)
    this.version(1).stores({
      projects: 'id, updatedAt',
      photos: 'id, projectId, [projectId+createdAt]',
    })
  }
}

export const db = new PaintDB()
