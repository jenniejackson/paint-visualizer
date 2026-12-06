/**
 * Review automatically detected surfaces: each detected region can be painted
 * as one of the room's surfaces, as a new surface, or not at all. Nothing is
 * changed until "Use these".
 */
import type { Surface } from '../projects/db'
import type { TrimResult } from '../ml/analyze'
import { REGION_LABELS, REGION_TINTS, type RegionKind } from '../ml/regions'
import type { DetectedMask } from './useDetection'
import { IconClose } from '../ui/icons'

/** surface id, 'new' (create a surface named after the region) or 'none'. */
export type Assignment = Record<string, string>

interface Props {
  masks: DetectedMask[]
  trim: TrimResult
  surfaces: Surface[]
  assignment: Assignment
  onAssign: (kind: RegionKind, target: string) => void
  focus: RegionKind | null
  onFocus: (kind: RegionKind | null) => void
  onApply: () => void
  onDismiss: () => void
  onRedetect: () => void
  running: boolean
  onClose: () => void
  /** Tap-to-fix is possible (the detection kept its outlined pieces). */
  canFix: boolean
  /** The piece last tapped on the photo, and what it's in now. */
  tapped: { kind: RegionKind | null } | null
  onFix: (kind: RegionKind | null) => void
  onUntap: () => void
}

/** What a tapped piece can be changed to, in the order people look for them. */
const FIX_KINDS: RegionKind[] = ['walls', 'ceiling', 'trim', 'door', 'cabinets', 'floor', 'window']

const TRIM_MISSING: Record<Exclude<TrimResult, { found: true }>['reason'], string> = {
  'same-color': "The trim looks the same color as the walls, so it can't be told apart. Open Trim and use Select to tap each piece.",
  'too-little': 'Only a few bits looked like trim, so none is suggested. Open Trim and use Select to tap each piece.',
  'no-edges': "No edges between walls and the floor, doors or windows were found, which is where trim usually is. Open Trim and use Select to tap it.",
}

const pct = (a: number) => (a < 0.01 ? 'under 1%' : `${Math.round(a * 100)}%`)

export function SuggestionsPanel(p: Props) {
  const anyUsed = p.masks.some((m) => (p.assignment[m.kind] ?? 'none') !== 'none')
  const trimMissing = !p.trim.found || !p.masks.some((m) => m.kind === 'trim')
  return (
    <aside className="color-panel paint-panel suggest-panel" aria-label="Detected surfaces">
      <div className="panel-head">
        <h2 className="panel-title">Found in this photo</h2>
        <button type="button" className="icon-btn" aria-label="Close detected surfaces" onClick={p.onClose}><IconClose /></button>
      </div>
      <div className="panel-body">
        <p className="paint-intro">
          Choose what each area is painted as, then tap <strong>Use these</strong>.
          {p.canFix
            ? <> Something named wrong? <strong>Tap it on the photo</strong> to change it.</>
            : <> You can tidy any edge afterward with Brush, Eraser or Select.</>}
        </p>
        {p.tapped && (
          <div className="fix-box" role="group" aria-label="Change the tapped area">
            <div className="fix-head">
              <span className="suggestion-name">This area is</span>
              <button type="button" className="link-btn" onClick={p.onUntap}>Done</button>
            </div>
            <div className="fix-options">
              {FIX_KINDS.map((k) => {
                const [r, g, b] = REGION_TINTS[k]
                return (
                  <button key={k} type="button" className="fix-option" aria-pressed={p.tapped!.kind === k} onClick={() => p.onFix(k)}>
                    <span className="suggestion-key" style={{ '--tint': `rgb(${r} ${g} ${b})` } as React.CSSProperties} aria-hidden="true" />
                    {REGION_LABELS[k]}
                  </button>
                )
              })}
              <button type="button" className="fix-option" aria-pressed={p.tapped.kind === null} onClick={() => p.onFix(null)}>
                <span className="suggestion-key fix-none" aria-hidden="true" />
                None of these
              </button>
            </div>
          </div>
        )}
        {p.masks.length === 0 ? (
          <p className="suggest-empty">Nothing paintable was found in this photo. Mark surfaces with the Brush or Select tools instead.</p>
        ) : (
          <ul className="suggestions">
            {p.masks.map((m) => {
              const target = p.assignment[m.kind] ?? 'none'
              const [r, g, b] = REGION_TINTS[m.kind]
              const focused = p.focus === m.kind
              return (
                <li key={m.kind} className={`suggestion${target === 'none' ? ' unused' : ''}${focused ? ' focused' : ''}`}>
                  <button type="button" className="suggestion-main" aria-pressed={focused}
                    onClick={() => p.onFocus(focused ? null : m.kind)}
                    title={focused ? 'Show all areas' : `Show only ${REGION_LABELS[m.kind].toLowerCase()}`}>
                    <span className="suggestion-key" style={{ '--tint': `rgb(${r} ${g} ${b})` } as React.CSSProperties} aria-hidden="true" />
                    <span className="suggestion-text">
                      <span className="suggestion-name">{REGION_LABELS[m.kind]}</span>
                      <span className="suggestion-meta">{pct(m.area)} of the photo</span>
                    </span>
                  </button>
                  <label className="suggestion-target">
                    <span className="visually-hidden">Paint {REGION_LABELS[m.kind].toLowerCase()} as</span>
                    <select className="input" value={target} onChange={(e) => p.onAssign(m.kind, e.target.value)}>
                      {p.surfaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      {!p.surfaces.some((s) => s.name.toLowerCase() === REGION_LABELS[m.kind].toLowerCase()) && (
                        <option value="new">New surface: {REGION_LABELS[m.kind]}</option>
                      )}
                      <option value="none">Don't paint</option>
                    </select>
                  </label>
                  {m.kind === 'trim' && (
                    <p className="suggestion-note">Trim is found from its color and where it sits, so check it closely before painting.</p>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {trimMissing && (
          <div className="suggestion-missing">
            <span className="suggestion-name">Trim not found</span>
            <p>{p.trim.found ? TRIM_MISSING['too-little'] : TRIM_MISSING[p.trim.reason]}</p>
          </div>
        )}
        <div className="suggest-actions">
          <button type="button" className="btn btn-primary" disabled={!anyUsed} onClick={p.onApply}>Use these</button>
          <button type="button" className="btn" onClick={p.onDismiss}>Not now</button>
          <button type="button" className="link-btn" disabled={p.running} onClick={p.onRedetect}>
            {p.running ? 'Detecting…' : 'Detect again'}
          </button>
        </div>
      </div>
    </aside>
  )
}
