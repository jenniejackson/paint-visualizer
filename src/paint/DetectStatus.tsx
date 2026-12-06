/** Floating card over the photo while surfaces are being detected (or if that failed). */
import { downloadText, useModelStatus } from '../ml/useModelStatus'
import { IconSparkle } from '../ui/icons'

export function DetectStatus({ running, error, onRetry }: { running: boolean; error: string | null; onRetry: () => void }) {
  const status = useModelStatus('segment')
  const download = downloadText(status)
  const slow = status.device?.kind === 'wasm'
  const pct = download ? Math.round((status.loaded / status.total) * 100) : null
  return (
    <div className={error && !running ? 'detect-card error' : 'detect-card'} role="status" aria-live="polite">
      <IconSparkle className="detect-icon" />
      <div className="detect-text">
        {running ? (
          <>
            <strong>Finding walls, ceiling, doors and trim…</strong>
            {download ? (
              <>
                <span>Downloading the room model, {download}. This happens once; after that it's saved on this device.</span>
                <span className="detect-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
              </>
            ) : (
              <span>{slow ? "This device can't use its graphics chip for this, so it can take up to a minute." : 'This takes a few seconds.'}</span>
            )}
          </>
        ) : (
          <>
            <strong>Surfaces weren't detected</strong>
            <span>{error}</span>
            <button type="button" className="link-btn" onClick={onRetry}>Try again</button>
          </>
        )}
      </div>
    </div>
  )
}
