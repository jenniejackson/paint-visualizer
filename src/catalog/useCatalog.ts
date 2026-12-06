/** Loads the Behr catalogue once (about 100 KB gzipped) and shares it across the app. */
import { useEffect, useState } from 'react'
import { buildCatalog, type Catalog, type CatalogFile } from './catalog'

let pending: Promise<Catalog> | null = null

export function loadCatalog(): Promise<Catalog> {
  pending ??= fetch(`${import.meta.env.BASE_URL}data/behr-colors.json`)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json() as Promise<CatalogFile>
    })
    .then(buildCatalog)
    .catch((err) => {
      pending = null
      throw err
    })
  return pending
}

export function useCatalog(): { catalog: Catalog | null; error: string | null; retry: () => void } {
  const [catalog, setCatalog] = useState<Catalog | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    setError(null)
    loadCatalog().then(
      (c) => live && setCatalog(c),
      (err) => {
        console.error(err)
        if (live) setError("The Behr color list couldn't be loaded. Check your connection and try again.")
      },
    )
    return () => {
      live = false
    }
  }, [attempt])
  return { catalog, error, retry: () => setAttempt((n) => n + 1) }
}
