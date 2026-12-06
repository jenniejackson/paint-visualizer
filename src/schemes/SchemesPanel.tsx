/**
 * Saved colour schemes for the room: save the colours on the photo now, put
 * a saved one back on the photo, rename, duplicate, delete; and the ways in
 * to Compare, the Final room view and the Shopping list.
 */
import { useEffect, useState } from 'react'
import type { Scheme, Surface } from '../projects/db'
import { schemeMatches, schemePalette } from '../projects/repo'
import { SHEENS, SHEEN_LABELS, type Sheen } from '../color/recolor'
import { codeKey, type Catalog } from '../catalog/catalog'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { IconCart, IconClose, IconCompare, IconPhoto } from '../ui/icons'
import { currentChoices, schemeChoices, type PaintChoice } from './roomRender'

interface Props {
  schemes: Scheme[]
  surfaces: Surface[]
  catalog: Catalog | null
  onSave: (name: string) => void
  onApply: (id: string) => void
  onUpdate: (id: string) => void
  onRename: (id: string, name: string) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  /** Change one surface in a saved scheme; `onRoom` also changes the photo. */
  onEditEntry: (id: string, surfaceId: string, patch: { colorCode?: string | null; sheen?: Sheen }, onRoom: boolean) => void
  onCompare: () => void
  onFinalView: () => void
  onShoppingList: () => void
  onClose: () => void
}

/** A suggested name for the colours on the photo now: the wall colour's name. */
export function suggestName(surfaces: Surface[], catalog: Catalog | null, taken: string[]): string {
  const walls = surfaces.find((s) => s.kind === 'walls' && s.colorCode) ?? surfaces.find((s) => s.colorCode)
  const color = walls?.colorCode && catalog?.byCode.get(codeKey(walls.colorCode))
  const base = color ? color.name : 'My colors'
  if (!taken.includes(base)) return base
  for (let i = 2; ; i++) if (!taken.includes(`${base} ${i}`)) return `${base} ${i}`
}

export function SchemeSwatches({ choices, catalog }: { choices: PaintChoice[]; catalog: Catalog | null }) {
  const shown = choices.filter((c) => c.colorCode)
  if (!shown.length) return <p className="scheme-none">No colors chosen</p>
  return (
    <ul className="scheme-swatches">
      {shown.map((c) => {
        const color = catalog?.byCode.get(codeKey(c.colorCode!))
        return (
          <li key={c.surfaceId}>
            <span className="scheme-swatch" style={{ background: color?.hex }} aria-hidden="true" />
            <span className="scheme-swatch-text">
              <span className="scheme-swatch-surface">{c.name}</span>
              <span className="scheme-swatch-name">{color ? color.name : c.colorCode}</span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}

export function SchemesPanel(props: Props) {
  const { schemes, surfaces, catalog, onSave, onClose } = props
  const now = currentChoices(surfaces)
  const anyColor = now.some((c) => c.colorCode)
  const matching = schemes.find((s) => schemeMatches(s, surfaces))
  const [naming, setNaming] = useState<string | null>(null)

  return (
    <aside className="color-panel paint-panel schemes-panel" aria-label="Color schemes">
      <div className="panel-head">
        <h2 className="panel-title">Schemes</h2>
        <button type="button" className="icon-btn" aria-label="Close schemes" onClick={onClose}><IconClose /></button>
      </div>
      <div className="panel-body">
        <div className="scheme-actions">
          <button type="button" className="btn" disabled={!anyColor && schemes.length === 0} onClick={props.onCompare}>
            <IconCompare width={20} height={20} /> Compare schemes
          </button>
          <button type="button" className="btn" disabled={!anyColor && schemes.length === 0} onClick={props.onFinalView}>
            <IconPhoto width={20} height={20} /> Final room view
          </button>
          <button type="button" className="btn" disabled={!anyColor && schemes.length === 0} onClick={props.onShoppingList}>
            <IconCart width={20} height={20} /> Shopping list
          </button>
        </div>

        <section className="scheme-card scheme-now" aria-label="Colors on the photo now">
          <div className="scheme-card-head">
            <h3>On the photo now</h3>
            {matching && <span className="scheme-badge">Saved as {matching.name}</span>}
          </div>
          <SchemeSwatches choices={now} catalog={catalog} />
          {naming === null ? (
            !matching && (
              <button type="button" className="btn btn-primary" disabled={!anyColor}
                onClick={() => setNaming(suggestName(surfaces, catalog, schemes.map((s) => s.name)))}>
                Save as a scheme
              </button>
            )
          ) : (
            <form className="rename" onSubmit={(e) => { e.preventDefault(); onSave(naming); setNaming(null) }}>
              <label htmlFor="scheme-name" className="visually-hidden">Scheme name</label>
              <input id="scheme-name" className="input" value={naming} autoFocus onFocus={(e) => e.target.select()}
                onChange={(e) => setNaming(e.target.value)} enterKeyHint="done" autoComplete="off" />
              <button type="submit" className="btn btn-primary">Save</button>
              <button type="button" className="btn" onClick={() => setNaming(null)}>Cancel</button>
            </form>
          )}
          {!anyColor && <p className="paint-intro">Choose colors in Paint, Colors or Ideas, then save them here to compare later.</p>}
        </section>

        {schemes.length > 0 && <h3 className="scheme-list-title">Saved schemes</h3>}
        <ul className="scheme-list" aria-label="Saved schemes">
          {schemes.map((s) => (
            <SchemeRow key={s.id} {...props} scheme={s} onPhoto={s.id === matching?.id} canUpdate={anyColor && s.id !== matching?.id} />
          ))}
        </ul>
        {schemes.length === 0 && anyColor && (
          <p className="paint-intro">Save a few schemes to compare them side by side and see them in every photo of the room.</p>
        )}
      </div>
    </aside>
  )
}

function SchemeRow({ scheme, surfaces, catalog, onPhoto, canUpdate, onApply, onUpdate, onRename, onDuplicate, onDelete, onEditEntry }: Props & {
  scheme: Scheme
  onPhoto: boolean
  canUpdate: boolean
}) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(scheme.name)
  const [confirm, setConfirm] = useState<'delete' | 'update' | null>(null)
  const [editing, setEditing] = useState(false)
  useEffect(() => setName(scheme.name), [scheme.name])
  // Editing shows the scheme on the photo, so each change can be seen.
  const startEdit = () => {
    if (!onPhoto) onApply(scheme.id)
    setEditing(true)
  }
  const choices = schemeChoices(scheme, surfaces)
  const palette = schemePalette(scheme)

  return (
    <li className={onPhoto ? 'scheme-card on-photo' : 'scheme-card'}>
      <div className="scheme-card-head">
        {renaming ? (
          <form className="rename" onSubmit={(e) => { e.preventDefault(); onRename(scheme.id, name); setRenaming(false) }}>
            <label htmlFor={`scheme-${scheme.id}`} className="visually-hidden">Scheme name</label>
            <input id={`scheme-${scheme.id}`} className="input" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn">Save</button>
            <button type="button" className="btn" onClick={() => { setName(scheme.name); setRenaming(false) }}>Cancel</button>
          </form>
        ) : (
          <h3>{scheme.name}</h3>
        )}
        {onPhoto && !renaming && <span className="scheme-badge">On the photo</span>}
      </div>
      {editing ? (
        <div className="scheme-edit">
          <p className="paint-intro">Swap this palette's colors between surfaces. Changes show on the photo and are saved in the scheme.</p>
          {choices.map((c) => {
            const color = c.colorCode ? catalog?.byCode.get(codeKey(c.colorCode)) : undefined
            return (
              <div key={c.surfaceId} className="scheme-edit-row">
                <span className={color ? 'scheme-swatch' : 'scheme-swatch no-color'} style={color ? { background: color.hex } : undefined} aria-hidden="true" />
                <span className="scheme-edit-name">{c.name}</span>
                <label className="visually-hidden" htmlFor={`sc-${scheme.id}-${c.surfaceId}`}>{c.name} color</label>
                <select id={`sc-${scheme.id}-${c.surfaceId}`} className="input" value={c.colorCode ?? ''}
                  onChange={(e) => onEditEntry(scheme.id, c.surfaceId, { colorCode: e.target.value || null }, true)}>
                  {palette.map((code) => {
                    const pc = catalog?.byCode.get(codeKey(code))
                    return <option key={code} value={code}>{pc ? `${pc.name} (${pc.code})` : code}</option>
                  })}
                  <option value="">No color</option>
                </select>
                <label className="visually-hidden" htmlFor={`ss-${scheme.id}-${c.surfaceId}`}>{c.name} sheen</label>
                <select id={`ss-${scheme.id}-${c.surfaceId}`} className="input scheme-edit-sheen" value={c.sheen}
                  onChange={(e) => onEditEntry(scheme.id, c.surfaceId, { sheen: e.target.value as Sheen }, true)}>
                  {SHEENS.map((k) => <option key={k} value={k}>{SHEEN_LABELS[k]}</option>)}
                </select>
              </div>
            )
          })}
          <button type="button" className="btn btn-primary" onClick={() => setEditing(false)}>Done</button>
        </div>
      ) : (
        <>
          <SchemeSwatches choices={choices} catalog={catalog} />
          <div className="surface-actions">
            {!onPhoto && <button type="button" className="btn btn-primary" onClick={() => onApply(scheme.id)}>Show on photo</button>}
          </div>
        </>
      )}
      {!renaming && !editing && (
        <div className="surface-more">
          <button type="button" className="link-btn" onClick={startEdit}>Edit colors</button>
          <button type="button" className="link-btn" onClick={() => setRenaming(true)}>Rename</button>
          <button type="button" className="link-btn" onClick={() => onDuplicate(scheme.id)}>Duplicate</button>
          {canUpdate && <button type="button" className="link-btn" onClick={() => setConfirm('update')}>Replace with colors on photo</button>}
          <button type="button" className="link-btn danger" onClick={() => setConfirm('delete')}>Delete</button>
        </div>
      )}
      <ConfirmDialog
        open={confirm === 'delete'}
        title={`Delete ${scheme.name}?`}
        message="The saved scheme is removed. The colors on the photo stay as they are."
        confirmLabel="Delete scheme"
        danger
        onCancel={() => setConfirm(null)}
        onConfirm={() => { setConfirm(null); onDelete(scheme.id) }}
      />
      <ConfirmDialog
        open={confirm === 'update'}
        title={`Replace ${scheme.name}?`}
        message="Its colors and sheens will be replaced with the ones on the photo now."
        confirmLabel="Replace"
        onCancel={() => setConfirm(null)}
        onConfirm={() => { setConfirm(null); onUpdate(scheme.id) }}
      />
    </li>
  )
}
