/**
 * Before/after: a draggable divider over the photo (unpainted on the left)
 * and a button to hold for the unpainted photo.
 */
import { useRef } from 'react'
import { IconCompare } from '../ui/icons'

export function CompareButtons({ compare, onCompare, onHold }: {
  compare: boolean
  onCompare: (on: boolean) => void
  onHold: (on: boolean) => void
}) {
  return (
    <div className="compare-buttons">
      <button type="button" className="stage-btn" aria-pressed={compare} onClick={() => onCompare(!compare)} title="Before/after slider (C)">
        <IconCompare width={18} height={18} /> Compare
      </button>
      <button
        type="button"
        className="stage-btn"
        title="Hold to see the photo without paint (hold \\)"
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onHold(true) }}
        onPointerUp={() => onHold(false)}
        onPointerCancel={() => onHold(false)}
        onLostPointerCapture={() => onHold(false)}
        onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onHold(true) } }}
        onKeyUp={() => onHold(false)}
        onContextMenu={(e) => e.preventDefault()}
      >
        Hold for before
      </button>
    </div>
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
