import { useSyncExternalStore } from 'react'
import { modelStatus, subscribeModels, type ModelStatus } from './client'
import type { ModelName } from './protocol'

/** Download/ready state of one model, for progress UI. */
export function useModelStatus(name: ModelName): ModelStatus {
  return useSyncExternalStore(subscribeModels, () => modelStatus(name))
}

const MB = 1024 * 1024
/** e.g. "12 of 56 MB", or null when there's nothing to download (already cached). */
export function downloadText(s: ModelStatus): string | null {
  if (s.state !== 'loading' || !s.total || s.loaded >= s.total) return null
  return `${Math.round(s.loaded / MB)} of ${Math.round(s.total / MB)} MB`
}
