/**
 * Ideas for a room: its fixed elements (floor, cabinets, sofa, tile...) and
 * their colours, palettes of Behr colours that suit them, and Surprise me.
 */
import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { repo } from '../projects/repo'
import type { CatalogColor } from '../catalog/catalog'
import type { FixedElement } from '../projects/db'
import { describeColor } from '../color/extract'
import { hexToLab } from '../color/lab'
import { IconBack, IconCheck, IconClose, IconDice, IconForward, IconLock, IconPhoto, IconPlus, IconStar } from '../ui/icons'
import { useObjectUrl } from '../ui/useObjectUrl'
import { RoomSketch } from './RoomSketch'
import { MOODS, MOOD_GROUPS, PALETTE_ROLES, SCHEME_TITLES, moodById, type Locks, type MoodId, type Palette, type PaletteIssue, type PaletteRole, type RoleColors } from './palettes'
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
  /** Locked colours: Surprise me and the suggestions keep them. */
  locks: Locks
  onToggleLock: (role: PaletteRole, color: CatalogColor) => void
  onUnlockAll: () => void
  /** The colours on the photo now, by role, and what the palette check found. */
  current: RoleColors
  issues: PaletteIssue[]
  neutrals: { lights: CatalogColor[]; darks: CatalogColor[]; why: string } | null
  /** Roles that have a surface in this room. */
  hasRole: Set<PaletteRole>
  onSwap: (role: PaletteRole, c: CatalogColor) => void
  canUndoSwap: boolean
  onUndoSwap: () => void
  onClose: () => void
}

/** Favouriting and locking a palette's colours. */
interface ColorActions {
  favorites: Set<string>
  onFavorite: (c: CatalogColor) => void
  locks: Locks
  onLock: (role: PaletteRole, c: CatalogColor) => void
}

const ROLES = [['walls', 'Walls'], ['trim', 'Trim'], ['ceiling', 'Ceiling'], ['door', 'Door, accent']] as const

export function HarmonyPanel(p: Props) {
  const [closeUp, setCloseUp] = useState(false)
  const favoriteCodes = useLiveQuery(() => repo.listFavorites(), [], [] as string[])
  const actions: ColorActions = useMemo(() => ({
    favorites: new Set(favoriteCodes),
    onFavorite: (c) => void repo.toggleFavorite(c.code),
    locks: p.locks,
    onLock: p.onToggleLock,
  }), [favoriteCodes, p.locks, p.onToggleLock])
  const locked = PALETTE_ROLES.filter((r) => p.locks[r])
  /** Which section the last swap came from, so its Undo shows there. */
  const [swapFrom, setSwapFrom] = useState<'check' | 'neutrals' | null>(null)
  const swap = (from: 'check' | 'neutrals', role: PaletteRole, c: CatalogColor) => { setSwapFrom(from); p.onSwap(role, c) }
  const undoLink = (from: 'check' | 'neutrals') => p.canUndoSwap && swapFrom === from && (
    <p className="swap-undo" role="status">Changed on your photo. <button type="button" className="link-btn" onClick={p.onUndoSwap}>Undo</button></p>
  )
  const currentRoles = PALETTE_ROLES.filter((r) => p.current[r])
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
          {locked.length > 0 && (
            <div className="locked-box" role="group" aria-label="Locked colors">
              <div className="locked-head">
                <span><IconLock width={16} height={16} /> Keeping these. Surprise me changes the rest.</span>
                <button type="button" className="link-btn" onClick={p.onUnlockAll}>Unlock all</button>
              </div>
              <ul className="locked-list">
                {locked.map((r) => {
                  const c = p.locks[r]!
                  return (
                    <li key={r}>
                      <span className="role-chip" style={{ background: c.hex }} aria-hidden="true" />
                      <span className="locked-text"><span className="locked-role">{ROLE_NAMES[r]}</span> {c.name} <span className="role-code">{c.code}</span></span>
                      <button type="button" className="icon-btn" aria-label={`Unlock ${ROLE_NAMES[r].toLowerCase()} (${c.name})`} onClick={() => p.onToggleLock(r, c)}>
                        <IconClose width={18} height={18} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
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
              canUndo={p.canUndo && p.appliedId === p.surprise.id} onUndo={p.onUndo} save={p.save} actions={actions} label={p.surpriseStep.count > 1 ? `Surprise ${p.surpriseStep.index + 1} of ${p.surpriseStep.count}` : 'Your surprise'} />
          )}
        </div>

        <section className="ideas-section" aria-labelledby="check-title">
          <h3 id="check-title" className="ideas-heading">Check my colors</h3>
          {currentRoles.length === 0 ? (
            <p className="paint-intro">Put colors on the walls, trim, ceiling or door, or try a palette, and they'll be checked here.</p>
          ) : (
            <>
              <ul className="current-colors" aria-label="Colors on your photo">
                {currentRoles.map((r) => {
                  const c = p.current[r]!
                  const flagged = p.issues.some((i) => i.role === r)
                  return (
                    <li key={r} className={flagged ? 'flagged' : undefined}>
                      <span className="role-chip" style={{ background: c.hex }} aria-hidden="true" />
                      <span className="current-text"><span className="locked-role">{ROLE_NAMES[r]}</span> {c.name}{flagged && <span className="visually-hidden"> (see note below)</span>}</span>
                    </li>
                  )
                })}
              </ul>
              {p.issues.length === 0 ? (
                <p className="check-ok"><IconCheck width={16} height={16} /> These colors work well together and with your room.</p>
              ) : (
                <ul className="issues">
                  {p.issues.map((i, n) => (
                    <li key={`${i.role}${i.kind}${n}`} className="issue">
                      <p className="issue-text"><strong>{ISSUE_TITLES[i.kind]} {ROLE_NAMES[i.role].toLowerCase()}.</strong> {i.text}</p>
                      {i.swap && (
                        <div className="issue-swap">
                          <span className="swap-pair" aria-hidden="true">
                            <span className="role-chip" style={{ background: p.current[i.role]?.hex }} />
                            <IconForward width={16} height={16} />
                            <span className="role-chip" style={{ background: i.swap.hex }} />
                          </span>
                          <span className="role-text">Try <span className="role-name">{i.swap.name}</span> <span className="role-code">{i.swap.code}</span></span>
                          <FavButton color={i.swap} actions={actions} />
                          <button type="button" className="btn" onClick={() => swap('check', i.role, i.swap!)}>Use it</button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {undoLink('check')}
            </>
          )}
        </section>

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
                  canUndo={p.canUndo && p.appliedId === pal.id} onUndo={p.onUndo} save={p.save} actions={actions} />
              </li>
            ))}
          </ul>
        </section>

        {p.neutrals && (p.neutrals.lights.length > 0 || p.neutrals.darks.length > 0) && (
          <section className="ideas-section" aria-labelledby="neutrals-title">
            <h3 id="neutrals-title" className="ideas-heading">Whites and darks that go with it</h3>
            <p className="paint-intro">{p.neutrals.why}</p>
            <h4 className="neutral-heading">Whites and light neutrals, for trim and ceilings</h4>
            <ul className="neutrals">
              {p.neutrals.lights.map((c) => (
                <NeutralRow key={c.code} color={c} actions={actions} uses={(['trim', 'ceiling'] as const).filter((r) => p.hasRole.has(r))}
                  current={p.current} onUse={(r) => swap('neutrals', r, c)} />
              ))}
            </ul>
            <h4 className="neutral-heading">Darks, for a door, railings or frames</h4>
            <ul className="neutrals">
              {p.neutrals.darks.map((c) => (
                <NeutralRow key={c.code} color={c} actions={actions} uses={(['door'] as const).filter((r) => p.hasRole.has(r))}
                  current={p.current} onUse={(r) => swap('neutrals', r, c)} />
              ))}
            </ul>
            {undoLink('neutrals')}
          </section>
        )}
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

function PaletteCard({ palette, floorHex, applied, onApply, canUndo, onUndo, label, save, actions }: {
  palette: Palette
  actions: ColorActions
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
        <h4 className="palette-title">{actions.locks.walls?.code === palette.walls.code ? `With a ${palette.door.name} door` : palette.walls.name}</h4>
        <p className="palette-why">{palette.why}</p>
      </div>
      <dl className="palette-roles">
        {ROLES.map(([k, name]) => <Role key={k} role={k} name={name} color={palette[k]} actions={actions} />)}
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

const ROLE_NAMES: Record<PaletteRole, string> = { walls: 'Walls', trim: 'Trim', ceiling: 'Ceiling', door: 'Door, accent' }

function Role({ role, name, color, actions }: { role: PaletteRole; name: string; color: CatalogColor; actions: ColorActions }) {
  const locked = actions.locks[role]?.code === color.code
  return (
    <div className={locked ? 'palette-role locked' : 'palette-role'}>
      <dt>{name}</dt>
      <dd>
        <span className="role-chip" style={{ background: color.hex }} aria-hidden="true" />
        <span className="role-text"><span className="role-name">{color.name}</span> <span className="role-code">{color.code}</span></span>
        <FavButton color={color} actions={actions} />
        <button type="button" className={locked ? 'role-btn on' : 'role-btn'} aria-pressed={locked}
          aria-label={locked ? `Unlock ${color.name} for ${name.toLowerCase()}` : `Lock ${color.name} for ${name.toLowerCase()}`}
          title={locked ? 'Locked: Surprise me keeps it' : 'Lock: keep this and try new colors with it'}
          onClick={() => actions.onLock(role, color)}>
          <IconLock open={!locked} width={20} height={20} />
        </button>
      </dd>
    </div>
  )
}

const ISSUE_TITLES = { dark: 'Very dark', vivid: 'Very bright', clash: 'Undertone clash on the' } as const

function FavButton({ color, actions }: { color: CatalogColor; actions: ColorActions }) {
  const fav = actions.favorites.has(color.code)
  return (
    <button type="button" className={fav ? 'role-btn on' : 'role-btn'} aria-pressed={fav}
      aria-label={`${fav ? 'Remove' : 'Add'} ${color.name} ${fav ? 'from' : 'to'} favorites`} title={fav ? 'In your favorites' : 'Add to favorites'}
      onClick={() => actions.onFavorite(color)}>
      <IconStar filled={fav} width={20} height={20} />
    </button>
  )
}

function NeutralRow({ color, actions, uses, current, onUse }: {
  color: CatalogColor
  actions: ColorActions
  uses: PaletteRole[]
  current: RoleColors
  onUse: (r: PaletteRole) => void
}) {
  return (
    <li className="neutral">
      <span className="role-chip" style={{ background: color.hex }} aria-hidden="true" />
      <span className="role-text"><span className="role-name">{color.name}</span> <span className="role-code">{color.code} · LRV {color.lrv}</span></span>
      <FavButton color={color} actions={actions} />
      {uses.map((r) => {
        const on = current[r]?.code === color.code
        return (
          <button key={r} type="button" className="btn neutral-use" disabled={on} aria-label={on ? `${color.name} is on the ${r}` : `Use ${color.name} on the ${r}`}
            onClick={() => onUse(r)}>{on ? <><IconCheck width={14} height={14} /> {USE_NAMES[r]}</> : USE_NAMES[r]}</button>
        )
      })}
    </li>
  )
}

const USE_NAMES: Record<PaletteRole, string> = { walls: 'Walls', trim: 'Trim', ceiling: 'Ceiling', door: 'Door' }
