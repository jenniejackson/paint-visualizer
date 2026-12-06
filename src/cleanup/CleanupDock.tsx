/**
 * Tool bar while cleaning up: mark clutter by tapping it (Segment Anything)
 * and touch up the outline with the brush and eraser, then Remove.
 */
import type { CSSProperties } from 'react'
import { IconBrush, IconEraser, IconHand, IconRedo, IconUndo, IconWand } from '../ui/icons'
import { MAX_BRUSH, MIN_BRUSH } from '../paint/ToolDock'
import { TAP, ZOOM_HOW } from '../ui/pointer'

export type CleanupTool = 'select' | 'brush' | 'erase' | 'move'

const TOOLS: { id: CleanupTool; label: string; Icon: typeof IconBrush }[] = [
  { id: 'move', label: 'Move', Icon: IconHand },
  { id: 'select', label: TAP, Icon: IconWand },
  { id: 'brush', label: 'Brush', Icon: IconBrush },
  { id: 'erase', label: 'Eraser', Icon: IconEraser },
]

interface Props {
  tool: CleanupTool
  onTool: (t: CleanupTool) => void
  size: number
  onSize: (n: number) => void
  include: boolean
  onInclude: (on: boolean) => void
  /** Taps on the current thing. */
  points: number
  /** Status of tap-to-select, e.g. "Getting the photo ready…", or null. */
  selectStatus: string | null
  hasMarks: boolean
  removing: boolean
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onKeep: () => void
  onClear: () => void
  onRemove: () => void
}

export function CleanupDock(p: Props) {
  const note = p.tool === 'select'
    ? p.selectStatus ?? (p.points ? 'Touch up the outline with Brush or Eraser' : `${TAP} a thing to outline it`)
    : p.tool === 'move' ? `Drag to move, ${ZOOM_HOW}`
    : p.tool === 'erase' ? 'Brush over marks to take them back'
    : 'Brush to add to the marks, e.g. a shadow'
  return (
    <div className="tool-dock cleanup-dock" role="toolbar" aria-label="Clean up">
      <div className="dock-row">
        <div className="dock-tools" role="group" aria-label="Tool">
          {TOOLS.map(({ id, label, Icon }) => (
            <button key={id} type="button" className="dock-btn" aria-pressed={p.tool === id} onClick={() => p.onTool(id)}>
              <Icon />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="dock-history" role="group" aria-label="Marking history">
          <button type="button" className="dock-btn icon" aria-label="Undo marking" title="Undo marking (⌘Z)" disabled={!p.canUndo || p.removing} onClick={p.onUndo}><IconUndo /></button>
          <button type="button" className="dock-btn icon" aria-label="Redo marking" title="Redo marking (⇧⌘Z)" disabled={!p.canRedo || p.removing} onClick={p.onRedo}><IconRedo /></button>
        </div>
        <button type="button" className="btn btn-primary dock-remove" disabled={!p.hasMarks || p.removing} onClick={p.onRemove}>
          {p.removing ? 'Removing…' : 'Remove'}
        </button>
      </div>
      <div className="dock-row dock-options">
        {(p.tool === 'brush' || p.tool === 'erase') && (
          <label className="dock-size">
            <span className="visually-hidden">Brush size</span>
            <span className="size-dot" style={{ '--d': `${Math.max(4, Math.min(28, p.size / 4))}px` } as CSSProperties} aria-hidden="true" />
            <input type="range" min={MIN_BRUSH} max={MAX_BRUSH} step={2} value={p.size} onChange={(e) => p.onSize(Number(e.target.value))} />
          </label>
        )}
        {p.tool === 'select' && (
          <div className="dock-seg" role="group" aria-label="Taps include or exclude">
            <button type="button" aria-pressed={p.include} onClick={() => p.onInclude(true)}>Include</button>
            <button type="button" aria-pressed={!p.include} onClick={() => p.onInclude(false)}>Exclude</button>
          </div>
        )}
        <span className="dock-note" role="status">{note}</span>
        {p.tool === 'select' && p.points > 0 && (
          <button type="button" className="dock-text-btn" onClick={p.onKeep} title="Keep this marked and tap something else">Mark another</button>
        )}
        {p.hasMarks && <button type="button" className="dock-text-btn" onClick={p.onClear}>Clear</button>}
      </div>
    </div>
  )
}
