/**
 * Undo/redo for mask edits. Each step stores only the changed rectangle
 * (before and after), and the history keeps to a memory budget so long
 * sessions on an iPad don't run out of memory.
 */
import { readRect, writeRect, type Mask, type Rect } from './mask'

export interface MaskEdit<K = string> {
  /** Which mask the edit belongs to (e.g. a surface id). */
  key: K
  rect: Rect
  before: Uint8Array
  after: Uint8Array
}

/** One undo step: usually one edit, or several applied together (e.g. accepting detected surfaces). */
type Step<K> = MaskEdit<K>[]
const stepBytes = <K>(s: Step<K>) => s.reduce((n, e) => n + e.before.length * 2, 0)

export class MaskHistory<K = string> {
  private undoStack: Step<K>[] = []
  private redoStack: Step<K>[] = []
  private bytes = 0
  private budgetBytes: number
  constructor(budgetBytes = 48 * 1024 * 1024) {
    this.budgetBytes = budgetBytes
  }

  /** Record an edit from a copy of the whole mask taken before it, plus the changed rectangle. */
  record(key: K, mask: Mask, beforeData: Uint8Array, rect: Rect): MaskEdit<K> {
    const edit = this.makeEdit(key, mask, beforeData, rect)
    this.push(edit)
    return edit
  }

  makeEdit(key: K, mask: Mask, beforeData: Uint8Array, rect: Rect): MaskEdit<K> {
    return { key, rect, before: readRect({ ...mask, data: beforeData }, rect), after: readRect(mask, rect) }
  }

  push(edit: MaskEdit<K>): void {
    this.pushStep([edit])
  }

  /** Several edits that undo and redo together. */
  pushStep(step: Step<K>): void {
    if (!step.length) return
    this.undoStack.push(step)
    this.bytes += stepBytes(step)
    for (const s of this.redoStack) this.bytes -= stepBytes(s)
    this.redoStack = []
    while (this.bytes > this.budgetBytes && this.undoStack.length > 1) {
      this.bytes -= stepBytes(this.undoStack.shift()!)
    }
  }

  get canUndo() { return this.undoStack.length > 0 }
  get canRedo() { return this.redoStack.length > 0 }

  /** Undo the last step into the masks `get(key)` returns; returns its edits (or null). */
  undoStep(get: (key: K) => Mask | undefined): Step<K> | null {
    const s = this.undoStack.pop()
    if (!s) return null
    for (const e of [...s].reverse()) {
      const m = get(e.key)
      if (m) writeRect(m, e.rect, e.before)
    }
    this.redoStack.push(s)
    return s
  }

  redoStep(get: (key: K) => Mask | undefined): Step<K> | null {
    const s = this.redoStack.pop()
    if (!s) return null
    for (const e of s) {
      const m = get(e.key)
      if (m) writeRect(m, e.rect, e.after)
    }
    this.undoStack.push(s)
    return s
  }

  /** Like `undoStep`, returning the step's first edit. */
  undo(get: (key: K) => Mask | undefined): MaskEdit<K> | null {
    return this.undoStep(get)?.[0] ?? null
  }

  redo(get: (key: K) => Mask | undefined): MaskEdit<K> | null {
    return this.redoStep(get)?.[0] ?? null
  }

  /** Forget edits for a mask that no longer exists (e.g. a deleted surface). */
  drop(key: K): void {
    const keep = (s: Step<K>) => s.filter((e) => e.key !== key)
    this.undoStack = this.undoStack.map(keep).filter((s) => s.length)
    this.redoStack = this.redoStack.map(keep).filter((s) => s.length)
    this.bytes = [...this.undoStack, ...this.redoStack].reduce((n, s) => n + stepBytes(s), 0)
  }
}
