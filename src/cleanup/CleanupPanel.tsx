/**
 * The Clean up panel: what it can and can't do, what's been removed from this
 * photo (before and after, side by side), Undo, Restore, and the model choice.
 */
import { useMemo, useState } from 'react'
import type { CleanupPatch } from '../projects/db'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { IconClose, IconUndo } from '../ui/icons'
import { useObjectUrl } from '../ui/useObjectUrl'
import { cleanupDownloadText, useCleanupStatus } from './client'
import { CLEANUP_MODELS, type CleanupModelId } from './protocol'

interface Props {
  patches: CleanupPatch[]
  model: CleanupModelId
  onModel: (m: CleanupModelId) => void
  removing: boolean
  error: string | null
  notice?: string | null
  onDismissNotice?: () => void
  lastMs: number | null
  onUndo: () => void
  onRestore: () => void
  /** Hold to show the photo as taken. */
  onHoldOriginal: (on: boolean) => void
  onClose: () => void
}

export function CleanupPanel(p: Props) {
  const [confirmRestore, setConfirmRestore] = useState(false)
  const status = useCleanupStatus()
  const download = p.removing ? cleanupDownloadText(status) : null
  const pct = download ? Math.round((status.loaded / status.total) * 100) : null
  const n = p.patches.length
  const hold = {
    onPointerDown: () => p.onHoldOriginal(true),
    onPointerUp: () => p.onHoldOriginal(false),
    onPointerLeave: () => p.onHoldOriginal(false),
    onPointerCancel: () => p.onHoldOriginal(false),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === ' ' || e.key === 'Enter') p.onHoldOriginal(true) },
    onKeyUp: () => p.onHoldOriginal(false),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  }

  return (
    <aside className="color-panel paint-panel cleanup-panel" aria-label="Clean up">
      <div className="panel-head">
        <h2 className="panel-title">Clean up</h2>
        <button type="button" className="icon-btn" aria-label="Close clean up" onClick={p.onClose}><IconClose /></button>
      </div>
      <div className="panel-body">
        <p className="paint-intro">
          Tap clutter like clothes on the floor or things on a counter, or brush over it, then tap <strong>Remove</strong>.
          It's erased and filled in from what's around it. Paint colors show on top of the cleaned photo.
        </p>

        {p.removing && (
          <div className="cleanup-progress" role="status" aria-live="polite">
            <strong>{download ? 'Downloading the clean-up model' : status.step === 'Starting the model' ? 'Starting the model…' : 'Filling in…'}</strong>
            {download ? (
              <>
                <span>{download}. This happens once; after that it's saved on this device. Wi-Fi recommended.</span>
                <span className="detect-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
              </>
            ) : (
              <span>{status.device?.kind === 'wasm' && p.model === 'lama' ? 'This can take up to a minute on this device.' : 'This usually takes a few seconds.'}</span>
            )}
          </div>
        )}
        {p.error && !p.removing && <p className="cleanup-error" role="alert">{p.error}</p>}
        {p.notice && (
          <div className="cleanup-progress" role="status">
            <span>{p.notice}</span>
            <button type="button" className="link-btn" onClick={p.onDismissNotice}>OK</button>
          </div>
        )}

        {n > 0 ? (
          <section className="cleanup-section" aria-label="Removed from this photo">
            <div className="cleanup-section-head">
              <h3>{n === 1 ? '1 thing removed' : `${n} things removed`}</h3>
              {p.lastMs != null && <span className="muted">last took {Math.max(1, Math.round(p.lastMs / 1000))} s</span>}
            </div>
            <div className="surface-actions">
              <button type="button" className="btn" onClick={p.onUndo} disabled={p.removing}><IconUndo width={18} height={18} /> Undo last</button>
              <button type="button" className="btn hold-btn" {...hold}>Hold to see original</button>
              <button type="button" className="link-btn danger" onClick={() => setConfirmRestore(true)} disabled={p.removing}>Restore original photo</button>
            </div>
            <ol className="removals">
              {p.patches.slice().reverse().map((patch) => <Removal key={patch.id} patch={patch} />)}
            </ol>
          </section>
        ) : (
          <ul className="cleanup-tips">
            <li>Works best on small and medium things on floors, rugs, counters and beds.</li>
            <li>Include the shadow under a thing, or a faint outline can stay. Brush over it.</li>
            <li>Big areas come out softer than the rest of the photo. Remove a big pile in a few smaller pieces.</li>
            <li>It can only erase. It can't make a bed, fold clothes or put things away.</li>
          </ul>
        )}

        <details className="cleanup-model">
          <summary>Model: {CLEANUP_MODELS[p.model].label}</summary>
          <div className="cleanup-model-body" role="radiogroup" aria-label="Clean-up model">
            {(Object.values(CLEANUP_MODELS)).map((m) => (
              <label key={m.id} className="cleanup-model-option">
                <input type="radio" name="cleanup-model" checked={p.model === m.id} onChange={() => p.onModel(m.id)} disabled={p.removing} />
                <span>
                  <strong>{m.label}</strong>
                  <span className="muted">{m.note}</span>
                </span>
              </label>
            ))}
            <p className="muted small">Both run on this device; the photo never leaves it.</p>
          </div>
        </details>
      </div>
      <ConfirmDialog
        open={confirmRestore}
        title="Restore the original photo?"
        message="Everything removed from this photo comes back. Painted areas stay."
        confirmLabel="Restore original"
        danger
        onCancel={() => setConfirmRestore(false)}
        onConfirm={() => { setConfirmRestore(false); p.onRestore() }}
      />
    </aside>
  )
}

function Removal({ patch }: { patch: CleanupPatch }) {
  const before = useMemo(() => new Blob([patch.before as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), [patch.before])
  const after = useMemo(() => new Blob([patch.after as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }), [patch.after])
  const b = useObjectUrl(before), a = useObjectUrl(after)
  return (
    <li className="removal">
      <figure>
        {b && <img src={b} alt="Before" />}
        <figcaption>Before</figcaption>
      </figure>
      <figure>
        {a && <img src={a} alt="After" />}
        <figcaption>After</figcaption>
      </figure>
    </li>
  )
}
