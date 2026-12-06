/**
 * Shopping list and paint estimate for one scheme, or a sample list of the
 * shortlisted colours. Prints cleanly (Print / Save as PDF) and copies as text.
 */
import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Scheme, Surface } from '../projects/db'
import { repo } from '../projects/repo'
import type { Catalog } from '../catalog/catalog'
import { SHEENS, SHEEN_LABELS, type Sheen } from '../color/recolor'
import { IconClose, IconCopy, IconPrint } from '../ui/icons'
import { ChipDots, schemeOptions } from './CompareView'
import { DEFAULT_ROOM, ROOM_TYPES, num, purchaseText, type RoomSize, type RoomType } from './estimate'
import { buyLines, listRows, lrvText, sampleLines, samplesText, shoppingText } from './shopping'

type Mode = 'paint' | 'samples'

export function ShoppingList({ projectId, surfaces, schemes, catalog, roomName, onClose }: {
  projectId: string
  surfaces: Surface[]
  schemes: Scheme[]
  catalog: Catalog
  roomName: string
  onClose: () => void
}) {
  const options = useMemo(() => schemeOptions(surfaces, schemes), [surfaces, schemes])
  const [optionKey, setOptionKey] = useState(options[0]?.key ?? '')
  const option = options.find((o) => o.key === optionKey) ?? options[0]
  const [mode, setMode] = useState<Mode>('paint')
  const saved = useLiveQuery(() => repo.getRoomSize(projectId), [projectId])
  const room: RoomSize = saved ?? DEFAULT_ROOM
  const update = (patch: Partial<RoomSize>) => void repo.saveRoomSize(projectId, patch)
  const favorites = useLiveQuery(() => repo.listFavorites(), [], [] as string[])
  const [withFavorites, setWithFavorites] = useState(false)
  const [unticked, setUnticked] = useState<Set<string>>(new Set())
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const rows = option ? listRows(option.choices, surfaces, room, catalog) : []
  const buys = buyLines(rows)
  const samples = sampleLines(options, catalog, withFavorites ? favorites : [])
  const chosenSamples = samples.filter((s) => !unticked.has(s.color.code))
  const title = `${roomName}${option && mode === 'paint' ? ` (${option.title})` : ''}`

  const setSheen = (surfaceId: string, sheen: Sheen) => {
    if (!option) return
    if (option.key === 'now') void repo.updateSurface(surfaceId, { sheen })
    else void repo.setSchemeSheen(option.key, surfaceId, sheen)
  }

  const copy = async () => {
    const text = mode === 'paint' ? shoppingText(title, rows, room) : samplesText(roomName, chosenSamples)
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (err) {
      console.error(err)
    }
  }

  return (
    <div className="overlay-screen shopping" role="dialog" aria-modal="true" aria-label="Shopping list">
      <header className="overlay-bar no-print">
        <div className="segmented" role="group" aria-label="List">
          <button type="button" aria-pressed={mode === 'paint'} onClick={() => setMode('paint')}>Paint to buy</button>
          <button type="button" aria-pressed={mode === 'samples'} onClick={() => setMode('samples')}>Samples</button>
        </div>
        <div className="overlay-bar-actions">
          <button type="button" className="btn" onClick={() => void copy()}><IconCopy width={20} height={20} /> {copied ? 'Copied' : 'Copy'}</button>
          <button type="button" className="btn" onClick={() => window.print()}><IconPrint width={20} height={20} /> Print or PDF</button>
          <button type="button" className="icon-btn" aria-label="Close shopping list" onClick={onClose}><IconClose /></button>
        </div>
      </header>

      <div className="shopping-body">
        <h1 className="shopping-title">{mode === 'paint' ? 'Paint shopping list' : 'Color samples to buy'}: {mode === 'paint' ? title : roomName}</h1>

        {mode === 'paint' && options.length > 1 && (
          <div className="compare-choose no-print" role="radiogroup" aria-label="Scheme">
            {options.map((o) => (
              <button key={o.key} type="button" role="radio" aria-checked={o.key === option?.key}
                className={o.key === option?.key ? 'pick-chip on' : 'pick-chip'} onClick={() => setOptionKey(o.key)}>
                <ChipDots choices={o.choices} catalog={catalog} />
                {o.title}
              </button>
            ))}
          </div>
        )}

        {mode === 'paint' && (
          <>
            <RoomForm room={room} measured={!!saved?.measured} onChange={update} />

            <section className="shop-section" aria-labelledby="buy-title">
              <h2 id="buy-title">What to buy</h2>
              {buys.length === 0 && <p className="muted">No colors chosen in this scheme yet.</p>}
              <ul className="buy-list">
                {buys.map((b) => (
                  <li key={`${b.color.code}|${b.sheen}`}>
                    <span className="shop-swatch" style={{ background: b.color.hex }} aria-hidden="true" />
                    <span className="buy-text">
                      <strong>{purchaseText(b.purchase)}</strong>
                      <span>{b.color.name} {b.color.code}, {SHEEN_LABELS[b.sheen]}</span>
                      <span className="muted">For {b.surfaces.join(', ')} · about {b.gallons.toFixed(1)} gal needed</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="shop-section" aria-labelledby="detail-title">
              <h2 id="detail-title">By surface</h2>
              <ul className="shop-rows">
                {rows.map((r) => {
                  const custom = r.surface.kind === 'custom' ? room.custom[r.surface.id] : undefined
                  return (
                    <li key={r.surface.id} className="shop-row">
                      <div className="shop-row-head">
                        <span className="shop-swatch big" style={{ background: r.color.hex }} aria-hidden="true" />
                        <div className="shop-row-text">
                          <h3>{r.surface.name}</h3>
                          <p><strong>{r.color.name}</strong> {r.color.code}</p>
                          <p className="muted">{r.color.hex.toUpperCase()} · {lrvText(r.color)}</p>
                        </div>
                        <div className="shop-row-amount">
                          <strong>{purchaseText(r.estimate.purchase)}</strong>
                          <span className="muted">{Math.round(r.estimate.area)} sq ft · {r.estimate.gallons.toFixed(2)} gal</span>
                        </div>
                      </div>
                      <div className="shop-row-sheen">
                        <label className="sheen">
                          <span>Sheen</span>
                          <select className="input" value={r.sheen} onChange={(e) => setSheen(r.surface.id, e.target.value as Sheen)}>
                            {SHEENS.map((k) => <option key={k} value={k}>{SHEEN_LABELS[k]}</option>)}
                          </select>
                        </label>
                        <span className="print-only">{SHEEN_LABELS[r.sheen]}</span>
                        <p className="sheen-advice">
                          {r.advice.sheen === r.sheen ? 'Recommended. ' : `Usually ${SHEEN_LABELS[r.advice.sheen].toLowerCase()} here. `}
                          {r.advice.why}
                        </p>
                      </div>
                      {r.surface.kind === 'custom' && (
                        <div className="custom-area no-print">
                          <NumberField label="Area, sq ft" value={custom?.area ?? 0}
                            onValue={(area) => update({ custom: { ...room.custom, [r.surface.id]: { area, ofWalls: custom?.ofWalls ?? /wall/i.test(r.surface.name) } } })} />
                          <label className="switch">
                            <input type="checkbox" checked={custom?.ofWalls ?? /wall/i.test(r.surface.name)}
                              onChange={(e) => update({ custom: { ...room.custom, [r.surface.id]: { area: custom?.area ?? 0, ofWalls: e.target.checked } } })} />
                            <span>Part of the walls (taken off the Walls amount)</span>
                          </label>
                          {room.length > 0 && room.height > 0 && !custom?.area && (
                            <button type="button" className="link-btn" onClick={() => update({ custom: { ...room.custom, [r.surface.id]: { area: Math.round(Math.max(room.length, room.width) * room.height), ofWalls: custom?.ofWalls ?? /wall/i.test(r.surface.name) } } })}>
                              Use one long wall ({num(Math.max(room.length, room.width))} × {num(room.height)} ft)
                            </button>
                          )}
                        </div>
                      )}
                      <details className="shop-math">
                        <summary>How this was worked out</summary>
                        <ul>{r.estimate.steps.map((s, i) => <li key={i}>{s}</li>)}</ul>
                      </details>
                    </li>
                  )
                })}
              </ul>
            </section>
            <p className="disclaimer">
              Estimates only: walls that are textured, patched, or changing from a dark to a light color (or the other way) can need a
              primer or a third coat. Buy a little extra for touch-ups. Screen colors are approximations; check a real Behr sample in
              your room's light before buying.
            </p>
          </>
        )}

        {mode === 'samples' && (
          <section className="shop-section" aria-labelledby="samples-title">
            <h2 id="samples-title" className="visually-hidden">Samples</h2>
            <p className="muted no-print">Every color in your saved schemes{options.some((o) => o.key === 'now') ? ' and on the photo now' : ''}. Untick any you don't need.</p>
            <label className="switch no-print">
              <input type="checkbox" checked={withFavorites} onChange={(e) => setWithFavorites(e.target.checked)} />
              <span>Include favorite colors ({favorites.length})</span>
            </label>
            <ul className="sample-list">
              {samples.map((s) => {
                const on = !unticked.has(s.color.code)
                return (
                  <li key={s.color.code} className={on ? 'sample-row' : 'sample-row off'}>
                    <label>
                      <input type="checkbox" className="no-print" checked={on} onChange={() => setUnticked((u) => {
                        const n = new Set(u)
                        if (on) n.add(s.color.code)
                        else n.delete(s.color.code)
                        return n
                      })} />
                      <span className="shop-swatch big" style={{ background: s.color.hex }} aria-hidden="true" />
                      <span className="shop-row-text">
                        <strong>{s.color.name}</strong> {s.color.code}
                        <span className="muted">{s.color.hex.toUpperCase()} · {lrvText(s.color)}</span>
                        <span className="muted">{s.usedIn.join('; ')}</span>
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
            <p><strong>{chosenSamples.length} sample{chosenSamples.length === 1 ? '' : 's'}</strong> (one sample size of each).</p>
            <p className="disclaimer">
              Paint each sample on a large card or a patch of wall, and look at it in morning, daytime and evening light before deciding.
            </p>
          </section>
        )}
      </div>
    </div>
  )
}

function RoomForm({ room, measured, onChange }: { room: RoomSize; measured: boolean; onChange: (p: Partial<RoomSize>) => void }) {
  return (
    <section className="shop-section room-form" aria-labelledby="room-title">
      <h2 id="room-title">Room size</h2>
      {!measured && <p className="muted no-print">These are example sizes. Enter your room's to get your amounts.</p>}
      <div className="field-grid">
        <NumberField label="Length, ft" value={room.length} onValue={(length) => onChange({ length })} />
        <NumberField label="Width, ft" value={room.width} onValue={(width) => onChange({ width })} />
        <NumberField label="Ceiling height, ft" value={room.height} onValue={(height) => onChange({ height })} />
        <NumberField label="Doors" value={room.doors} whole onValue={(doors) => onChange({ doors })} />
        <NumberField label="Windows" value={room.windows} whole onValue={(windows) => onChange({ windows })} />
        <label className="field room-type">
          <span>Room type</span>
          <select className="input" value={room.roomType} onChange={(e) => onChange({ roomType: e.target.value as RoomType })}>
            {ROOM_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
          <span className="print-only">{ROOM_TYPES.find((t) => t.value === room.roomType)?.label}</span>
        </label>
      </div>
      <p className="print-only">
        Doors {num(room.doorWidth)} × {num(room.doorHeight)} ft{room.doorBothSides ? ', both sides' : ''}; windows {num(room.windowWidth)} × {num(room.windowHeight)} ft;
        trim {num(room.trimInches)} in wide{room.crown ? ' plus crown molding' : ''}; {room.coats} coats at {room.coverage} sq ft per gallon.
      </p>
      <details className="room-more">
        <summary>Door and window sizes, coats and coverage</summary>
        <div className="field-grid">
          <NumberField label="Door width, ft" value={room.doorWidth} onValue={(doorWidth) => onChange({ doorWidth })} />
          <NumberField label="Door height, ft" value={room.doorHeight} onValue={(doorHeight) => onChange({ doorHeight })} />
          <NumberField label="Window width, ft" value={room.windowWidth} onValue={(windowWidth) => onChange({ windowWidth })} />
          <NumberField label="Window height, ft" value={room.windowHeight} onValue={(windowHeight) => onChange({ windowHeight })} />
          <NumberField label="Coats" value={room.coats} whole onValue={(coats) => onChange({ coats: Math.max(1, coats) })} />
          <NumberField label="Sq ft per gallon" value={room.coverage} whole onValue={(coverage) => onChange({ coverage: Math.max(50, coverage) })} />
          <NumberField label="Trim width, in" value={room.trimInches} onValue={(trimInches) => onChange({ trimInches })} />
        </div>
        <label className="switch">
          <input type="checkbox" checked={room.doorBothSides} onChange={(e) => onChange({ doorBothSides: e.target.checked })} />
          <span>Paint both sides of the doors</span>
        </label>
        <label className="switch">
          <input type="checkbox" checked={room.crown} onChange={(e) => onChange({ crown: e.target.checked })} />
          <span>Crown molding along the ceiling</span>
        </label>
        <p className="muted">Behr's interior paints cover roughly 250 to 400 sq ft per gallon per coat; 350 is a safe middle.</p>
      </details>
    </section>
  )
}

/** A number input that lets you type freely ("12.", "") and reports valid numbers. */
function NumberField({ label, value, onValue, whole }: { label: string; value: number; onValue: (n: number) => void; whole?: boolean }) {
  const [text, setText] = useState(num(value))
  const [focused, setFocused] = useState(false)
  useEffect(() => { if (!focused) setText(num(value)) }, [value, focused])
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        inputMode={whole ? 'numeric' : 'decimal'}
        value={text}
        onFocus={(e) => { setFocused(true); e.target.select() }}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          setText(e.target.value)
          const n = Number(e.target.value.replace(',', '.'))
          if (e.target.value.trim() !== '' && Number.isFinite(n) && n >= 0) onValue(whole ? Math.round(n) : n)
        }}
      />
    </label>
  )
}
