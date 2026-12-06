/**
 * A small three-step guide on a new room's photo: choose a color, mark where
 * it goes, compare before and after. Steps tick themselves off; the guide
 * goes away when all three are done or when closed, and stays away for that room.
 */
import { useEffect, useRef, useState } from 'react'
import { IconCheck, IconClose } from '../ui/icons'
import { TAP } from '../ui/pointer'

const KEY = 'pv-guide-done'

function doneRooms(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]) } catch { return new Set() }
}
function markDone(projectId: string) {
  try { localStorage.setItem(KEY, JSON.stringify([...doneRooms(), projectId].slice(-200))) } catch { /* private mode */ }
}

interface Props {
  projectId: string
  /** False until the painting state has loaded (so rooms already painted never show the guide). */
  ready: boolean
  hasColor: boolean
  hasPaint: boolean
  compared: boolean
  onChooseColor: () => void
  onMark: () => void
  onCompare: () => void
}

export function GettingStarted(p: Props) {
  const [hidden, setHidden] = useState(() => doneRooms().has(p.projectId))
  // A room that already has paint when it opens doesn't need the guide.
  // (Decided a moment after loading, once the saved painting has been applied.)
  const [decided, setDecided] = useState(false)
  const latest = useRef(p)
  latest.current = p
  useEffect(() => {
    if (!p.ready || decided) return
    const t = setTimeout(() => {
      const { hasColor, hasPaint, projectId } = latest.current
      if (hasColor && hasPaint) { markDone(projectId); setHidden(true) }
      setDecided(true)
    }, 500)
    return () => clearTimeout(t)
  }, [p.ready, decided])
  const allDone = p.hasColor && p.hasPaint && p.compared
  useEffect(() => {
    if (!allDone || hidden) return
    markDone(p.projectId)
    const t = setTimeout(() => setHidden(true), 2500)
    return () => clearTimeout(t)
  }, [allDone, hidden, p.projectId])
  if (hidden || !decided) return null

  const steps = [
    { done: p.hasColor, label: 'Choose a color', hint: 'Paint > Walls > Choose color, or try a palette in Ideas', go: p.onChooseColor },
    { done: p.hasPaint, label: 'Mark where it goes', hint: `${TAP} the walls with Select, or brush over them`, go: p.onMark },
    { done: p.compared, label: 'Compare before and after', hint: `${TAP} Before / after under the photo`, go: p.onCompare },
  ]
  const next = steps.findIndex((s) => !s.done)
  return (
    <aside className="guide" aria-label="Getting started">
      <div className="guide-head">
        <strong>{allDone ? 'All set!' : 'Getting started'}</strong>
        <button type="button" className="guide-close" aria-label="Hide getting started" onClick={() => { markDone(p.projectId); setHidden(true) }}>
          <IconClose width={18} height={18} />
        </button>
      </div>
      <ol>
        {steps.map((s, i) => (
          <li key={s.label} className={s.done ? 'done' : i === next ? 'next' : ''}>
            <button type="button" onClick={s.go} disabled={s.done || (i === 2 && !p.hasPaint)}>
              <span className="guide-num" aria-hidden="true">{s.done ? <IconCheck width={14} height={14} /> : i + 1}</span>
              <span className="guide-text">
                <span>{s.label}{s.done && <span className="visually-hidden"> (done)</span>}</span>
                {i === next && <small>{s.hint}</small>}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  )
}
