import { useState } from 'react'
import { IconClose, IconShare } from '../ui/icons'
import { isAppleTouch, isStandalone, promptInstall, usePwa } from './pwa'

const DISMISSED = 'pv-install-tip-dismissed'

/**
 * A small, dismissible note on the rooms screen about installing the app.
 * Safari has no install button of its own to call, so on the iPad it explains
 * Share > Add to Home Screen; Chrome and Edge get an Install button.
 */
export function InstallTip() {
  const { installPrompt, installed } = usePwa()
  const [dismissed, setDismissed] = useState(() => {
    try { return localStorage.getItem(DISMISSED) === '1' } catch { return false }
  })
  if (dismissed || installed || isStandalone()) return null
  const apple = isAppleTouch()
  if (!installPrompt && !apple) return null
  const dismiss = () => {
    try { localStorage.setItem(DISMISSED, '1') } catch { /* private mode */ }
    setDismissed(true)
  }
  return (
    <aside className="install-tip tip" aria-label="Install the app">
      <div className="install-tip-text">
        {apple ? (
          <>
            <p>
              <strong>Use it like an app.</strong> Tap <IconShare width={18} height={18} className="inline-icon" aria-label="Share" /> Share,
              then <strong>Add to Home Screen</strong>. It opens full screen and works without the internet.
            </p>
            <p className="install-tip-note">
              The Home Screen app keeps its own rooms, separate from Safari. To bring a room along, save a backup of it here (the
              download button on its card), then choose Open a backup in the app.
            </p>
          </>
        ) : (
          <p>
            <strong>Install Paint Visualizer as an app</strong> to open it in its own window, even without the internet.
          </p>
        )}
      </div>
      <div className="install-tip-actions">
        {installPrompt && <button type="button" className="btn btn-primary" onClick={() => void promptInstall()}>Install</button>}
        <button type="button" className="icon-btn" aria-label="Hide this tip" onClick={dismiss}><IconClose /></button>
      </div>
    </aside>
  )
}
