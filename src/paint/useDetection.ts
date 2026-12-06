/**
 * Automatic surface detection for one photo: runs SegFormer the first time a
 * fresh photo is opened (after the white-balance step) and keeps the
 * suggestions in IndexedDB so they can be reviewed again later.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Detection, Photo } from '../projects/db'
import { repo } from '../projects/repo'
import { decodeLabels, decodeMask } from '../mask'
import { relabelPiece, type Pieces } from '../ml/relabel'
import { DetectionStopped, detectSurfaces } from '../ml/client'
import type { PhotoImage } from '../photo/usePhotoImage'
import type { PaintController } from './controller'
import { DETECTION_VERSION, type RegionKind } from '../ml/regions'

/** Photos auto-detection has been started for in this session (so it never loops). */
const autoStarted = new Set<string>()

export interface DetectedMask { kind: RegionKind; area: number; data: Uint8Array }

export interface DetectionState {
  /** undefined while loading, null if never run. */
  record: Detection | null | undefined
  masks: DetectedMask[] | null
  running: boolean
  error: string | null
  run: () => void
  /** Outlined pieces, for tap-to-fix (null for older detections). */
  pieces: Pieces | null
  /** Move a piece (a full-size 0/255 mask of it) to another region, or to none. */
  relabel: (piece: Uint8Array, kind: RegionKind | null) => void
}

export function useDetection(photo: Photo, image: PhotoImage | null, paint: PaintController | null, canAutoRun: boolean, onFinished: () => void): DetectionState {
  const record = useLiveQuery(async () => (await repo.getDetection(photo.id)) ?? null, [photo.id])
  const [running, setRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(() => {
    if (!image || running) return
    setRunning(true)
    setError(null)
    const { width, height } = image.base
    detectSurfaces(image.display, width, height)
      .then(async (r) => {
        await repo.saveDetection(photo.id, { width, height, regions: r.regions, trim: r.trim, pieces: r.pieces })
        onFinished()
      })
      .catch((err: unknown) => {
        console.error(err)
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false
        setError(offline || (err instanceof Error && /fetch|network|load/i.test(err.message))
          ? 'Detecting surfaces needs to download its model once. Check the internet connection, then try again.'
          : err instanceof DetectionStopped
            ? 'Detecting stopped partway, most likely because the device ran low on memory. Close other tabs or apps, then try again.'
            : "Surfaces couldn't be detected on this device. You can still mark them with the brush and Select tools.")
      })
      .finally(() => setRunning(false))
  }, [image, running, photo.id, onFinished])

  // First visit to a fresh photo: detect automatically.
  const loaded = !!paint?.isLoaded
  const anyArea = !!paint?.anyArea
  useEffect(() => {
    const stale = !!record && record.status === 'suggested' && (record.version ?? 1) < DETECTION_VERSION
    if ((record !== null && !stale) || !canAutoRun || !image || !loaded || anyArea || autoStarted.has(photo.id)) return
    autoStarted.add(photo.id)
    run()
  }, [record, canAutoRun, image, loaded, anyArea, photo.id, run])

  const masks = useMemo(() => {
    if (!record || !image || record.width !== image.base.width || record.height !== image.base.height) return null
    return record.regions.map((r) => ({ kind: r.kind, area: r.area, data: decodeMask(r.rle, record.width, record.height).data }))
  }, [record, image])

  const pieces = useMemo(() => {
    const p = record?.pieces
    return p ? { width: p.width, height: p.height, data: decodeLabels(p.rle, p.width * p.height) } : null
  }, [record])

  const relabel = useCallback((piece: Uint8Array, kind: RegionKind | null) => {
    if (!masks || !record) return
    const next = relabelPiece(masks, piece, kind)
    void repo.updateDetectionRegions(photo.id, record.width, record.height, next.map((m) => ({ kind: m.kind, area: m.area, mask: m.data })))
  }, [masks, record, photo.id])

  return { record, masks, running, error, run, pieces, relabel }
}
