/**
 * Preview the room under other light: a slider through time-of-day presets.
 * An approximation (see src/color/lighting.ts), and it says so.
 */
import { useEffect, useRef, useState } from 'react'
import { LIGHTING_PRESETS } from '../color/lighting'
import { IconSun } from '../ui/icons'

export function LightingControl({ index, onIndex }: { index: number; onIndex: (i: number) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const preset = LIGHTING_PRESETS[index]
  const changed = index !== 0

  // Close when tapping elsewhere or pressing Escape.
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', down)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', down)
      window.removeEventListener('keydown', key)
    }
  }, [open])

  return (
    <div className="lighting" ref={ref}>
      <button type="button" className="stage-btn" aria-expanded={open} aria-pressed={changed} onClick={() => setOpen((o) => !o)}
        title="Preview other lighting">
        <IconSun width={18} height={18} /> {changed ? preset.label : 'Lighting'}
      </button>
      {open && (
        <div className="lighting-pop" role="group" aria-label="Lighting preview">
          <label className="lighting-slider">
            <span className="visually-hidden">Lighting</span>
            <input type="range" min={0} max={LIGHTING_PRESETS.length - 1} step={1} value={index}
              aria-valuetext={preset.label} list="lighting-stops" onChange={(e) => onIndex(Number(e.target.value))} />
          </label>
          <ol className="lighting-stops" id="lighting-stops">
            {LIGHTING_PRESETS.map((p, i) => (
              <li key={p.id}>
                <button type="button" aria-pressed={i === index} onClick={() => onIndex(i)}>{p.label}</button>
              </li>
            ))}
          </ol>
          <p className="lighting-desc">{preset.description}</p>
          <p className="lighting-note">
            A rough preview: it shifts the light's color and brightness but can't move real shadows or sun patches.
            For the truest look, add photos of the room taken at those times.
          </p>
        </div>
      )}
    </div>
  )
}
