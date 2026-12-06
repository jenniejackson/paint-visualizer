/**
 * Ideas for a room: its fixed elements (floor, cabinets, sofa, tile...) and
 * their colours, palettes of Behr colours that suit them, and Surprise me.
 */
import { useMemo, useState } from 'react'
import type { CatalogColor } from '../catalog/catalog'
import type { FixedElement } from '../projects/db'
import { describeColor } from '../color/extract'
import { hexToLab } from '../color/lab'
import { IconBack, IconCheck, IconClose, IconDice, IconForward, IconPhoto, IconPlus } from '../ui/icons'
import { useObjectUrl } from '../ui/useObjectUrl'
import { RoomSketch } from './RoomSketch'
import { MOODS, MOOD_GROUPS, SCHEME_TITLES, moodById, type MoodId, type Palette } from './palettes'
import { CloseUpDialog, type CloseUpResult } from './CloseUpDialog'
import { LabelPicker } from './LabelPicker'
import { TAP } from '../ui/pointer'

export interface SelectInfo {
  include: boolean
  onInclude: (on: boolean) => void
  points: number
  hasMask: boolean
  status: string | null
  onClear: () => void
}

interface Props {
  ready: boolean
  elements: FixedElement[]
  palettes: Palette[]
  surprise: Palette | null
  appliedId: string | null
  canUndo: boolean
  onUndo: () => void
  onApply: (p: Palette) => void
  /** Save the palette on the room as a scheme; `saved` = the room's colours already match a saved scheme. */
  save: { saved: boolean; onSave: (p: Palette) => void }
  onSurprise: () => void
  /** Position in this visit's surprises (index -1 when none yet). */
  surpriseStep: { index: number; count: number }
  onSurpriseStep: (dir: -1 | 1) => void
  mood: MoodId | null
  onMood: (m: MoodId | null) => void
  floorHex?: string
  /** Picking a fixed element from the room photo with Select. */
  adding: { label: string } | null
  onStartAdd: () => void
  onAddLabel: (label: string) => void
  onConfirmAdd: () => void
  onCancelAdd: () => void
  select: SelectInfo
  onAddCloseUp: (r: CloseUpResult) => void
  onRemoveElement: (id: string) => void
  onRemoveSwatch: (id: string, index: number) => void
  repicking: { id: string; index: number } | null
  onRepick: (id: string, index: number) => void
  onCancelRepick: () => void
  /** Open the closest Behr paints for a furnishing colour. */
  onFindPaint: (hex: string, label: string, fromPhoto: boolean) => void
  onClose: () => void
}

const ROLES = [['walls', 'Walls'], ['trim', 'Trim'], ['ceiling', 'Ceiling'], ['door', 'Door, accent']] as const

export function HarmonyPanel(p: Props) {
  const [closeUp, setCloseUp] = useState(false)
  return (
    <aside className="color-panel paint-panel ideas-panel" aria-label="Color ideas for this room">
      <div className="panel-head">
        <h2 className="panel-title">Ideas for this room</h2>
        <button type="button" className="icon-btn" aria-label="Close ideas" onClick={p.onClose}><IconClose /></button>
      </div>
      <div className="panel-body">
        <div className="surprise">
          <details className="moods" open={p.mood !== null || undefined}>
            <summary>Mood or style: <strong>{p.mood ? moodById(p.mood).label : 'Any'}</strong></summary>
            <div className="mood-groups">
              <div className="label-chips" role="group" aria-label="Any mood">
                <button type="button" aria-pressed={p.mood === null} onClick={() => p.onMood(null)}>Any</button>
              </div>
              {MOOD_GROUPS.map((g) => (
                <div key={g.id} className="mood-group" role="group" aria-labelledby={`mood-${g.id}`}>
                  <span id={`mood-${g.id}`} className="mood-group-label">{g.label}</span>
                  <div className="label-chips">
                    {MOODS.filter((m) => m.group === g.id).map((m) => (
                      <button key={m.id} type="button" aria-pressed={p.mood === m.id} onClick={() => p.onMood(m.id)}>{m.label}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </details>
          <div className="surprise-row">
            {p.surpriseStep.count > 1 && (
              <button type="button" className="btn surprise-step" aria-label="Back to the previous surprise" title="Previous surprise"
                disabled={p.surpriseStep.index <= 0} onClick={() => p.onSurpriseStep(-1)}>
                <IconBack /> Back
              </button>
            )}
            <button type="button" className="btn btn-primary surprise-btn" disabled={!p.ready} onClick={p.onSurprise}>
              <IconDice /> Surprise me
            </button>
            {p.surpriseStep.count > 1 && (
              <button type="button" className="btn surprise-step" aria-label="Forward to the next surprise" title="Next surprise"
                disabled={p.surpriseStep.index >= p.surpriseStep.count - 1} onClick={() => p.onSurpriseStep(1)}>
                <IconForward />
              </button>
            )}
          </div>
          <p className="surprise-note">
            {p.elements.length
              ? 'A new palette for walls, trim, ceiling and door each tap, chosen to suit your room.'
              : 'A new palette each tap. Add your floor or furniture below and the ideas will suit them.'}
          </p>
          {p.surprise && (
            <PaletteCard palette={p.surprise} floorHex={p.floorHex} applied={p.appliedId === p.surprise.id} onApply={p.onApply}
              canUndo={p.canUndo && p.appliedId === p.surprise.id} onUndo={p.onUndo} save={p.save} label={p.surpriseStep.count > 1 ? `Surprise ${p.surpriseStep.index + 1} of ${p.surpriseStep.count}` : 'Your surprise'} />
          )}
        </div>

        <section className="ideas-section" aria-labelledby="room-colors-title">
          <h3 id="room-colors-title" className="ideas-heading">What's in your room</h3>
          <p className="paint-intro">Floors, cabinets and furniture in the photo, plus pictures of art, rugs, bedding or anything you plan to add. Palettes and surprises are picked to suit these colors.</p>
          {p.elements.length > 0 && (
            <ul className="elements">
              {p.elements.map((e) => (
                <ElementRow key={e.id} element={e} repicking={p.repicking?.id === e.id ? p.repicking.index : null}
                  onRemove={() => p.onRemoveElement(e.id)} onRemoveSwatch={(i) => p.onRemoveSwatch(e.id, i)}
                  onRepick={(i) => p.onRepick(e.id, i)} onCancelRepick={p.onCancelRepick} onFindPaint={p.onFindPaint} />
              ))}
            </ul>
          )}
          {p.adding ? (
            <div className="add-box" role="group" aria-label="Add something from the photo">
              <p className="add-step"><strong>{TAP} it in the photo.</strong> {TAP} more spots to grow the outline, or switch to Not part to trim it.</p>
              <div className="add-row">
                <div className="dock-seg" role="group" aria-label="Taps mark">
                  <button type="button" aria-pressed={p.select.include} onClick={() => p.select.onInclude(true)}>Part of it</button>
                  <button type="button" aria-pressed={!p.select.include} onClick={() => p.select.onInclude(false)}>Not part</button>
                </div>
                {p.select.points > 0 && <button type="button" className="link-btn" onClick={p.select.onClear}>Start over</button>}
              </div>
              {p.select.status && <p className="dock-note" role="status">{p.select.status}</p>}
              <LabelPicker value={p.adding.label} onChange={p.onAddLabel} />
              <div className="suggest-actions">
                <button type="button" className="btn btn-primary" disabled={!p.select.hasMask} onClick={p.onConfirmAdd}>Add its colors</button>
                <button type="button" className="btn" onClick={p.onCancelAdd}>Cancel</button>
              </div>
            </div>
          ) : (
            <div className="add-actions">
              <button type="button" className="btn" onClick={p.onStartAdd}><IconPlus width={18} height={18} /> {TAP} something in the photo</button>
              <button type="button" className="btn" onClick={() => setCloseUp(true)}><IconPhoto width={18} height={18} /> Add a picture of furniture, art or a rug</button>
            </div>
          )}
        </section>

        <section className="ideas-section" aria-labelledby="palettes-title">
          <h3 id="palettes-title" className="ideas-heading">Palettes for this room</h3>
          {!p.ready && <p className="panel-msg" role="status">Loading Behr colors…</p>}
          <ul className="palettes">
            {p.palettes.map((pal) => (
              <li key={pal.id}>
                <PaletteCard palette={pal} floorHex={p.floorHex} applied={p.appliedId === pal.id} onApply={p.onApply}
                  canUndo={p.canUndo && p.appliedId === pal.id} onUndo={p.onUndo} save={p.save} />
              </li>
            ))}
          </ul>
        </section>
        <p className="disclaimer">
          Screen colors are approximations. Always check a real Behr sample in your room's light before buying.
        </p>
      </div>
      <CloseUpDialog open={closeUp} onClose={() => setCloseUp(false)} onAdd={(r) => { setCloseUp(false); p.onAddCloseUp(r) }} />
    </aside>
  )
}

function ElementRow({ element: e, repicking, onRemove, onRemoveSwatch, onRepick, onCancelRepick, onFindPaint }: {
  onFindPaint: (hex: string, label: string, fromPhoto: boolean) => void
  element: FixedElement
  repicking: number | null
  onRemove: () => void
  onRemoveSwatch: (i: number) => void
  onRepick: (i: number) => void
  onCancelRepick: () => void
}) {
  const [open, setOpen] = useState<number | null>(null)
  const thumb = useMemo(() => (e.thumb ? new Blob([e.thumb as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }) : undefined), [e.thumb])
  const url = useObjectUrl(thumb)
  const shown = open !== null && open < e.colors.length ? open : null
  const desc = shown !== null ? describeColor(hexToLab(e.colors[shown].hex)).text : null
  return (
    <li className="element">
      <div className="element-line">
        {url && <img className="element-thumb" src={url} alt="" />}
        <span className="element-text">
          <span className="element-name">{e.label}</span>
          <span className="element-meta">{e.source === 'detected' ? 'Found in the photo' : e.source === 'closeup' ? 'Added picture' : 'Picked in the photo'}</span>
        </span>
        <button type="button" className="icon-btn" aria-label={`Remove ${e.label}`} onClick={onRemove}><IconClose width={18} height={18} /></button>
      </div>
      <div className="element-swatches" role="group" aria-label={`${e.label} colors`}>
        {e.colors.map((c, i) => (
          <button key={`${c.hex}${i}`} type="button" className="element-swatch" aria-pressed={shown === i}
            style={{ background: c.hex, flexGrow: Math.max(0.6, c.weight * 5) }}
            aria-label={`${describeColor(hexToLab(c.hex)).text}, ${Math.round(c.weight * 100)}%`}
            onClick={() => { setOpen(shown === i ? null : i); if (repicking !== null) onCancelRepick() }} />
        ))}
      </div>
      {shown !== null && (
        <div className="swatch-detail">
          <span className="swatch-desc">{desc}</span>
          {repicking === shown ? (
            <span className="swatch-actions">
              <span className="dock-note" role="status">{TAP} the photo where this color is</span>
              <button type="button" className="link-btn" onClick={onCancelRepick}>Cancel</button>
            </span>
          ) : (
            <span className="swatch-actions">
              <button type="button" className="link-btn" onClick={() => onFindPaint(e.colors[shown].hex, e.label, e.source !== 'closeup')}>Closest Behr paints</button>
              <button type="button" className="link-btn" onClick={() => onRepick(shown)}>Pick again from photo</button>
              {e.colors.length > 1 && <button type="button" className="link-btn danger" onClick={() => { onRemoveSwatch(shown); setOpen(null) }}>Remove color</button>}
            </span>
          )}
        </div>
      )}
    </li>
  )
}

function PaletteCard({ palette, floorHex, applied, onApply, canUndo, onUndo, label, save }: {
  palette: Palette
  save: Props['save']
  floorHex?: string
  applied: boolean
  onApply: (p: Palette) => void
  canUndo: boolean
  onUndo: () => void
  label?: string
}) {
  return (
    <article className={applied ? 'palette applied' : 'palette'} aria-label={`${label ?? kindOf(palette)} palette`}>
      <RoomSketch className="palette-sketch" walls={palette.walls.hex} trim={palette.trim.hex} ceiling={palette.ceiling.hex} door={palette.door.hex} floor={floorHex} />
      <div className="palette-head">
        <p className="palette-kind">{label ? `${label} · ${kindOf(palette)}` : kindOf(palette)}</p>
        <h4 className="palette-title">{palette.walls.name}</h4>
        <p className="palette-why">{palette.why}</p>
      </div>
      <dl className="palette-roles">
        {ROLES.map(([k, name]) => <Role key={k} role={name} color={palette[k]} />)}
      </dl>
      <div className="palette-actions">
        {applied ? (
          <>
            <span className="palette-on" role="status"><IconCheck width={16} height={16} /> On your photo</span>
            <button type="button" className="btn" disabled={save.saved} onClick={() => save.onSave(palette)}>
              {save.saved ? 'Saved in Schemes' : 'Save as a scheme'}
            </button>
            {canUndo && <button type="button" className="link-btn" onClick={onUndo}>Undo</button>}
          </>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => onApply(palette)}>Try it on the photo</button>
        )}
      </div>
    </article>
  )
}

/** "Calm", "Complementary"…: what kind of palette it is. */
export const kindOf = (p: Palette) => (p.mood ? moodById(p.mood).label : SCHEME_TITLES[p.scheme])

function Role({ role, color }: { role: string; color: CatalogColor }) {
  return (
    <div className="palette-role">
      <dt>{role}</dt>
      <dd><span className="role-chip" style={{ background: color.hex }} aria-hidden="true" /><span className="role-name">{color.name}</span> <span className="role-code">{color.code}</span></dd>
    </div>
  )
}
