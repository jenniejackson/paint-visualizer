/**
 * Before/after: a draggable divider over the photo (unpainted on the left),
 * and one button that toggles it (tap) or shows the unpainted photo (hold).
 */
import { useRef } from 'react'
import { IconCompare } from '../ui/icons'

/** How long a press must last to count as "hold for before" rather than a tap. */
const HOLD_MS = 280

/**
 * One Before/after button: tap for the slider, press and hold to see the
 * photo without paint until you let go.
 */
export function CompareButtons({ compare, onCompare, onHold }: {
  compare: boolean
  onCompare: (on: boolean) => void
  onHold: (on: boolean) => void
}) {
  const timer = useRef(0)
  const held = useRef(false)
  const down = () => {
    held.current = false
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { held.current = true; onHold(true) }, HOLD_MS)
  }
  const up = (cancelled: boolean) => {
    clearTimeout(timer.current)
    if (held.current) onHold(false)
    else if (!cancelled) onCompare(!compare)
    held.current = false
  }
  return (
    <button
      type="button"
      className="stage-btn"
      aria-pressed={compare}
      title="Tap for a before/after slider (C). Press and hold to see the photo before painting (hold \)."
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); down() }}
      onPointerUp={() => up(false)}
      onPointerCancel={() => up(true)}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); onCompare(!compare) } }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <IconCompare width={18} height={18} /> Before / after
    </button>
  )
}

export function SplitDivider({ split, onSplit }: { split: number; onSplit: (s: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const move = (clientX: number) => {
    const parent = ref.current?.parentElement
    if (!parent) return
    const r = parent.getBoundingClientRect()
    onSplit(Math.min(0.98, Math.max(0.02, (clientX - r.left) / r.width)))
  }
  return (
    <div className="split" ref={ref} style={{ left: `${split * 100}%` }}>
      <span className="split-label before">Before</span>
      <span className="split-label after">After</span>
      <div
        className="split-handle"
        role="slider"
        tabIndex={0}
        aria-label="Before and after divider"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(split * 100)}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); move(e.clientX) }}
        onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e.clientX) }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.02
          if (e.key === 'ArrowLeft') onSplit(Math.max(0.02, split - step))
          else if (e.key === 'ArrowRight') onSplit(Math.min(0.98, split + step))
          else return
          e.preventDefault()
        }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 6l-6 6 6 6M15 6l6 6-6 6" />
        </svg>
      </div>
    </div>
  )
}
