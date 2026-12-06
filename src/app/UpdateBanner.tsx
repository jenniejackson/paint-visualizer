import { useState } from 'react'
import { applyUpdate, usePwa } from './pwa'

/** "A new version is ready" with a Reload button, once an update has downloaded. */
export function UpdateBanner() {
  const { updateReady } = usePwa()
  const [later, setLater] = useState(false)
  if (!updateReady || later) return null
  return (
    <div className="update-banner" role="status">
      <span>A new version of the app is ready. Your work is saved.</span>
      <button type="button" className="btn" onClick={() => setLater(true)}>Later</button>
      <button type="button" className="btn btn-primary" onClick={applyUpdate}>Reload</button>
    </div>
  )
}
