import type { WhiteBalance } from '../projects/db'
import { TAP, tap } from '../ui/pointer'


interface Props {
  wb: WhiteBalance | undefined
  message: string | null
  onAuto: () => void
  onSkip: () => void
  onDone: () => void
  onRemove: () => void
}

/** Bottom sheet shown while choosing a white-balance correction. Taps on the photo pick a sample. */
export function WhiteBalancePanel({ wb, message, onAuto, onSkip, onDone, onRemove }: Props) {
  const firstTime = wb === undefined
  const applied = wb && wb.mode !== 'none'
  return (
    <section className="sheet" aria-label="White balance">
      <h2 className="sheet-title">Correct the lighting color</h2>
      <p>
        {TAP} something that's <strong>white or neutral gray</strong> (ceiling, trim, a sheet of paper).
      </p>
      {applied && !message && (
        <p className="muted">{wb.mode === 'auto' ? 'Auto correction applied.' : `Correction applied from your ${tap}.`} {TAP} another spot to try again.</p>
      )}
      {message && <p className="sheet-msg" role="status">{message}</p>}
      <div className="sheet-actions">
        <button type="button" className="btn" onClick={onAuto}>Auto-correct</button>
        {firstTime ? (
          <button type="button" className="btn" onClick={onSkip}>Skip</button>
        ) : (
          applied && <button type="button" className="btn" onClick={onRemove}>No correction</button>
        )}
        {!firstTime || applied ? (
          <button type="button" className="btn btn-primary" onClick={onDone}>Done</button>
        ) : null}
      </div>
    </section>
  )
}
