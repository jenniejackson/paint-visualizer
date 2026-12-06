/**
 * The list of things to paint in this room. Each surface's colour and sheen
 * apply to every photo of the room; its area is marked per photo with the
 * brush, eraser and shape tools.
 */
import { useEffect, useState } from 'react'
import type { Surface } from '../projects/db'
import type { Catalog } from '../catalog/catalog'
import { colorOf } from './surfaceColor'
import { SHEENS, SHEEN_LABELS, type Sheen } from '../color/recolor'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { IconClose, IconEye, IconEyeOff, IconPlus, IconSparkle } from '../ui/icons'

interface Props {
  surfaces: Surface[]
  catalog: Catalog | null
  activeId: string | null
  hasArea: (id: string) => boolean
  onActivate: (id: string | null) => void
  onChooseColor: (s: Surface) => void
  onUpdate: (id: string, patch: Partial<Pick<Surface, 'name' | 'sheen' | 'hidden'>>) => void
  onClearArea: (id: string) => void
  onDelete: (id: string) => void
  onAdd: (name: string) => void
  onClose: () => void
  detect: { label: string; running: boolean; onClick: () => void }
}

export function SurfacesPanel(props: Props) {
  const { surfaces, activeId, hasArea, onActivate, onClose, onAdd, detect } = props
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
        <button type="button" className="btn detect-btn" disabled={detect.running} onClick={detect.onClick}>
          <IconSparkle width={20} height={20} /> {detect.running ? 'Detecting surfaces…' : detect.label}
        </button>
        <ul className="surfaces" aria-label="Surfaces">
          {surfaces.map((s) => (
            <SurfaceRow key={s.id} {...props} surface={s} active={s.id === activeId} painted={hasArea(s.id)} onActivate={onActivate} />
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

function SurfaceRow({ surface: s, active, painted, catalog, onActivate, onChooseColor, onUpdate, onClearArea, onDelete }: Props & {
  surface: Surface
  active: boolean
  painted: boolean
}) {
  const color = colorOf(catalog, s)
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(s.name)
  const [confirmDelete, setConfirmDelete] = useState(false)
  useEffect(() => setName(s.name), [s.name])
  const status = !painted ? 'Not marked in this photo' : s.hidden ? 'Hidden' : null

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
          <p className="surface-hint">
            {painted
              ? 'Use Select or the brush to add more, and the eraser to tidy edges.'
              : `Tap the ${s.name.toLowerCase()} in the photo with Select, or brush over it. Shape is handy for straight edges.`}
          </p>
          <div className="surface-actions">
            <button type="button" className="btn btn-primary" onClick={() => onChooseColor(s)}>{color ? 'Change color' : 'Choose color'}</button>
            <label className="sheen">
              <span>Sheen</span>
              <select className="input" value={s.sheen} onChange={(e) => onUpdate(s.id, { sheen: e.target.value as Sheen })}>
                {SHEENS.map((k) => <option key={k} value={k}>{SHEEN_LABELS[k]}</option>)}
              </select>
            </label>
          </div>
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
