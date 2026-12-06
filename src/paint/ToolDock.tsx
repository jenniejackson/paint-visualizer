/**
 * Floating tool bar over the photo while marking a surface: move, brush,
 * eraser, shape (polygon), brush size, undo/redo.
 */
import type { CSSProperties } from 'react'
import { IconBrush, IconEraser, IconHand, IconRedo, IconShape, IconUndo, IconWand } from '../ui/icons'
import { TAP, tap, ZOOM_HOW } from '../ui/pointer'

export type Tool = 'move' | 'select' | 'brush' | 'erase' | 'shape'
export type ShapeMode = 'add' | 'erase'

export const MIN_BRUSH = 6
export const MAX_BRUSH = 160

interface Props {
  surfaceName: string
  tool: Tool
  onTool: (t: Tool) => void
  size: number
  onSize: (n: number) => void
  shapeMode: ShapeMode
  onShapeMode: (m: ShapeMode) => void
  shapePoints: number
  onFinishShape: () => void
  onCancelShape: () => void
  /** Snap shape corners to the edges of other areas. */
  snap?: boolean
  onSnap?: (on: boolean) => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  showArea: boolean
  onShowArea: (on: boolean) => void
  onDone: () => void
  select: SelectDockProps
}

export interface SelectDockProps {
  /** Taps add points that are part of the area (true) or not (false). */
  include: boolean
  onInclude: (on: boolean) => void
  points: number
  hasMask: boolean
  /** Short status, e.g. "Getting the photo ready…", or null. */
  status: string | null
  onClear: () => void
  onAdd: () => void
  onCut: () => void
}

const TOOLS: { id: Tool; label: string; key: string; Icon: typeof IconBrush }[] = [
  { id: 'move', label: 'Move', key: 'V', Icon: IconHand },
  { id: 'select', label: 'Select', key: 'S', Icon: IconWand },
  { id: 'brush', label: 'Brush', key: 'B', Icon: IconBrush },
  { id: 'erase', label: 'Eraser', key: 'E', Icon: IconEraser },
  { id: 'shape', label: 'Shape', key: 'P', Icon: IconShape },
]

export function ToolDock(p: Props) {
  return (
    <div className="tool-dock" role="toolbar" aria-label={`Mark ${p.surfaceName}`}>
      <div className="dock-row">
        <div className="dock-tools" role="group" aria-label="Tool">
          {TOOLS.map(({ id, label, key, Icon }) => (
            <button key={id} type="button" className="dock-btn" aria-pressed={p.tool === id} onClick={() => p.onTool(id)}
              title={`${label} (${key})`}>
              <Icon />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <div className="dock-history" role="group" aria-label="History">
          <button type="button" className="dock-btn icon" aria-label="Undo" title="Undo (⌘Z)" disabled={!p.canUndo} onClick={p.onUndo}><IconUndo /></button>
          <button type="button" className="dock-btn icon" aria-label="Redo" title="Redo (⇧⌘Z)" disabled={!p.canRedo} onClick={p.onRedo}><IconRedo /></button>
        </div>
        <button type="button" className="dock-text-btn strong dock-done" onClick={p.onDone}>Done</button>
      </div>

      <div className="dock-row dock-options">
        {(p.tool === 'brush' || p.tool === 'erase') && (
          <label className="dock-size" title="Brush size ([ and ])">
            <span className="visually-hidden">Brush size</span>
            <span className="size-dot" style={{ '--d': `${Math.max(4, Math.min(28, p.size / 4))}px` } as CSSProperties} aria-hidden="true" />
            <input type="range" min={MIN_BRUSH} max={MAX_BRUSH} step={2} value={p.size} onChange={(e) => p.onSize(Number(e.target.value))} />
          </label>
        )}
        {p.tool === 'shape' && (
          <div className="dock-shape">
            <div className="dock-seg" role="group" aria-label="Shape adds or cuts out">
              <button type="button" aria-pressed={p.shapeMode === 'add'} onClick={() => p.onShapeMode('add')}>Add</button>
              <button type="button" aria-pressed={p.shapeMode === 'erase'} onClick={() => p.onShapeMode('erase')}>Cut out</button>
            </div>
            {p.shapePoints > 0 ? (
              <>
                <button type="button" className="dock-text-btn" onClick={p.onCancelShape}>Cancel</button>
                <button type="button" className="dock-text-btn strong" disabled={p.shapePoints < 3} onClick={p.onFinishShape}>Finish shape</button>
                <span className="dock-note">Drag a dot to move it</span>
              </>
            ) : (
              <span className="dock-note">{TAP} corners, then {tap} the first one</span>
            )}
          </div>
        )}
        {p.tool === 'select' && (
          <div className="dock-shape">
            <div className="dock-seg" role="group" aria-label="Taps include or exclude">
              <button type="button" aria-pressed={p.select.include} onClick={() => p.select.onInclude(true)}>Include</button>
              <button type="button" aria-pressed={!p.select.include} onClick={() => p.select.onInclude(false)}>Exclude</button>
            </div>
            {p.select.status ? (
              <span className="dock-note" role="status">{p.select.status}</span>
            ) : p.select.points > 0 ? (
              <>
                <button type="button" className="dock-text-btn" onClick={p.select.onClear}>Clear</button>
                <button type="button" className="dock-text-btn" disabled={!p.select.hasMask} onClick={p.select.onCut}>Cut from {p.surfaceName}</button>
                <button type="button" className="dock-text-btn strong" disabled={!p.select.hasMask} onClick={p.select.onAdd}>Add to {p.surfaceName}</button>
              </>
            ) : (
              <span className="dock-note">{TAP} the {p.surfaceName.toLowerCase()} to select it</span>
            )}
          </div>
        )}
        {p.tool === 'move' && <span className="dock-note">Drag to move, {ZOOM_HOW}</span>}
        {p.tool === 'shape' && p.onSnap && (
          <label className="dock-check" title="Corners jump onto the edges and corners of other surfaces, and the photo's edge">
            <input type="checkbox" checked={!!p.snap} onChange={(e) => p.onSnap?.(e.target.checked)} />
            <span>Snap to edges</span>
          </label>
        )}
        <label className="dock-check">
          <input type="checkbox" checked={p.showArea} onChange={(e) => p.onShowArea(e.target.checked)} />
          <span>Show area</span>
        </label>
      </div>
    </div>
  )
}
