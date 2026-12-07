/**
 * The list of things to paint in this room. Each surface's colour and sheen
 * apply to every photo of the room; its area is marked per photo with the
 * brush, eraser and shape tools.
 */
import { useEffect, useMemo, useState } from 'react'
import type { Surface } from '../projects/db'
import type { Catalog, CatalogColor } from '../catalog/catalog'
import { stripFor } from '../catalog/strip'
import { colorOf } from './surfaceColor'
import { SHEENS, SHEEN_LABELS, type Sheen } from '../color/recolor'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { IconClose, IconEye, IconEyeOff, IconPlus } from '../ui/icons'

interface Props {
  surfaces: Surface[]
  catalog: Catalog | null
  activeId: string | null
  hasArea: (id: string) => boolean
  onActivate: (id: string | null) => void
  onChooseColor: (s: Surface) => void
  /** Switch the surface to another Behr colour straight away (lighter / darker steps). */
  onSetColor: (s: Surface, c: CatalogColor) => void
  onUpdate: (id: string, patch: Partial<Pick<Surface, 'name' | 'sheen' | 'hidden'>>) => void
  onClearArea: (id: string) => void
  onDelete: (id: string) => void
  onAdd: (name: string) => void
  onClose: () => void
}

export function SurfacesPanel(props: Props) {
  const { surfaces, activeId, hasArea, onActivate, onClose, onAdd } = props
  const [newName, setNewName] = useState('')
  const add = () => {
    if (!newName.trim()) return
    onAdd(newName)
    setNewName('')
  }
  const anyArea = surfaces.some((s) => hasArea(s.id))
  const needsColor = surfaces.filter((s) => hasArea(s.id) && !colorOf(props.catalog, s)).map((s) => s.name.toLowerCase())

  return (
    <aside className="color-panel paint-panel" aria-label="Surfaces to paint">
      <div className="panel-head">
        <h2 className="panel-title">Surfaces</h2>
        <button type="button" className="icon-btn" aria-label="Close surfaces" onClick={onClose}><IconClose /></button>
      </div>
      <div className="panel-body">
        {!anyArea && (
          <p className="paint-intro">
            Pick a surface, choose its Behr color, then mark where it is in the photo. Colors apply to every photo in this room.
          </p>
        )}
        {needsColor.length > 0 && (
          <p className="paint-intro">
            Marked but not painted yet: {listText(needsColor)}. Tap one and choose a color to see it on the photo.
          </p>
        )}
        <ul className="surfaces" aria-label="Surfaces">
          {surfaces.map((s) => (
            <SurfaceRow key={s.id} {...props} surface={s} active={s.id === activeId} painted={hasArea(s.id)} anyArea={anyArea} onActivate={onActivate} />
          ))}
        </ul>
        <form className="add-surface" onSubmit={(e) => { e.preventDefault(); add() }}>
          <label htmlFor="new-surface" className="visually-hidden">New surface name</label>
          <input id="new-surface" className="input" placeholder="Add a surface, e.g. Accent wall" value={newName}
            onChange={(e) => setNewName(e.target.value)} enterKeyHint="done" autoComplete="off" />
          <button type="submit" className="btn" disabled={!newName.trim()}><IconPlus width={18} height={18} /> Add</button>
        </form>
        <p className="disclaimer">
          Screen colors are approximations. Always check a real Behr sample in your room's light before buying.
        </p>
      </div>
    </aside>
  )
}

function SurfaceRow({ surface: s, active, painted, anyArea, catalog, onActivate, onChooseColor, onSetColor, onUpdate, onClearArea, onDelete }: Props & {
  surface: Surface
  active: boolean
  painted: boolean
  /** Something is marked in this photo (until then, "not marked" would be on every row). */
  anyArea: boolean
}) {
  const color = colorOf(catalog, s)
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(s.name)
  const [confirmDelete, setConfirmDelete] = useState(false)
  useEffect(() => setName(s.name), [s.name])
  const status = s.hidden ? 'Hidden' : !painted && anyArea && color ? 'Not marked yet' : null

  return (
    <li className={active ? 'surface active' : 'surface'}>
      <div className="surface-line">
        <button type="button" className="surface-main" aria-expanded={active} onClick={() => onActivate(active ? null : s.id)}>
          <span className={color ? 'surface-chip' : 'surface-chip no-color'} style={color ? { background: color.hex } : undefined} aria-hidden="true" />
          <span className="surface-text">
            <span className="surface-name">{s.name}</span>
            <span className="surface-color">
              {color ? `${color.name}, ${color.code}` : 'No color yet'}
            </span>
            <span className="surface-meta">
              {SHEEN_LABELS[s.sheen]}
              {status && <span className="surface-status">{status}</span>}
            </span>
          </span>
        </button>
        <button type="button" className="icon-btn" aria-pressed={!s.hidden} aria-label={s.hidden ? `Show ${s.name}` : `Hide ${s.name}`}
          onClick={() => onUpdate(s.id, { hidden: !s.hidden })}>
          {s.hidden ? <IconEyeOff /> : <IconEye />}
        </button>
      </div>

      {active && (
        <div className="surface-edit">
          <div className="surface-actions">
            <button type="button" className="btn btn-primary" onClick={() => onChooseColor(s)}>{color ? 'Change color' : 'Choose color'}</button>
            <label className="sheen">
              <span>Sheen</span>
              <select className="input" value={s.sheen} onChange={(e) => onUpdate(s.id, { sheen: e.target.value as Sheen })}>
                {SHEENS.map((k) => <option key={k} value={k}>{SHEEN_LABELS[k]}</option>)}
              </select>
            </label>
          </div>
          {color && catalog && <ShadeStrip catalog={catalog} color={color} onPick={(c) => onSetColor(s, c)} />}
          {renaming ? (
            <form className="rename" onSubmit={(e) => { e.preventDefault(); onUpdate(s.id, { name }); setRenaming(false) }}>
              <label htmlFor={`rename-${s.id}`} className="visually-hidden">Surface name</label>
              <input id={`rename-${s.id}`} className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
              <button type="submit" className="btn">Save</button>
              <button type="button" className="btn" onClick={() => { setName(s.name); setRenaming(false) }}>Cancel</button>
            </form>
          ) : (
            <div className="surface-more">
              <button type="button" className="link-btn" onClick={() => setRenaming(true)}>Rename</button>
              {painted && <button type="button" className="link-btn" onClick={() => onClearArea(s.id)}>Clear in this photo</button>}
              <button type="button" className="link-btn danger" onClick={() => setConfirmDelete(true)}>Delete</button>
            </div>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${s.name}?`}
        message="Its color and the areas you marked will be removed from every photo in this room."
        confirmLabel="Delete surface"
        danger
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => { setConfirmDelete(false); onDelete(s.id) }}
      />
    </li>
  )
}

function listText(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/**
 * Lighter and darker Behr paints of the same hue as the surface's colour, light
 * to dark. One tap switches the surface, so it shows on the photo straight away.
 */
function ShadeStrip({ catalog, color, onPick }: { catalog: Catalog; color: CatalogColor; onPick: (c: CatalogColor) => void }) {
  const strip = useMemo(() => stripFor(catalog, color), [catalog, color])
  // Keep the strip steady while stepping through it: recompute only from the colour first shown.
  const [anchor, setAnchor] = useState(color)
  const steps = useMemo(() => (strip.includes(anchor) && strip.includes(color) ? stripFor(catalog, anchor) : strip), [catalog, anchor, color, strip])
  useEffect(() => { if (!steps.includes(color)) setAnchor(color) }, [steps, color])
  if (steps.length < 2) return null
  const i = steps.indexOf(color)
  return (
    <div className="shade-strip">
      <div className="shade-head">
        <span>Lighter or darker</span>
        <span className="shade-step-btns">
          <button type="button" className="link-btn" disabled={i <= 0} onClick={() => onPick(steps[i - 1])}>Lighter</button>
          <button type="button" className="link-btn" disabled={i < 0 || i >= steps.length - 1} onClick={() => onPick(steps[i + 1])}>Darker</button>
        </span>
      </div>
      <ol className="shade-steps" aria-label={`Lighter and darker versions of ${color.name}`}>
        {steps.map((c) => (
          <li key={c.code}>
            <button type="button" className={c === color ? 'shade current' : 'shade'} style={{ background: c.hex }}
              aria-current={c === color ? 'true' : undefined} aria-label={`${c.name}, ${c.code}, LRV ${c.lrv}`} title={`${c.name} (${c.code})`}
              onClick={() => c !== color && onPick(c)} />
          </li>
        ))}
      </ol>
    </div>
  )
}
