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

export class MaskHistory<K = string> {
  private undoStack: MaskEdit<K>[] = []
  private redoStack: MaskEdit<K>[] = []
  private bytes = 0
  private budgetBytes: number
  constructor(budgetBytes = 48 * 1024 * 1024) {
    this.budgetBytes = budgetBytes
  }

  /** Record an edit from a copy of the whole mask taken before it, plus the changed rectangle. */
  record(key: K, mask: Mask, beforeData: Uint8Array, rect: Rect): MaskEdit<K> {
    const before = readRect({ ...mask, data: beforeData }, rect)
    const after = readRect(mask, rect)
    const edit = { key, rect, before, after }
    this.push(edit)
    return edit
  }

  push(edit: MaskEdit<K>): void {
    this.undoStack.push(edit)
    this.bytes += edit.before.length * 2
    for (const e of this.redoStack) this.bytes -= e.before.length * 2
    this.redoStack = []
    while (this.bytes > this.budgetBytes && this.undoStack.length > 1) {
      const old = this.undoStack.shift()!
      this.bytes -= old.before.length * 2
    }
  }

  get canUndo() { return this.undoStack.length > 0 }
  get canRedo() { return this.redoStack.length > 0 }

  /** Undo the last edit into the mask `get(key)` returns; returns the edit (or null). */
  undo(get: (key: K) => Mask | undefined): MaskEdit<K> | null {
    const e = this.undoStack.pop()
    if (!e) return null
    const m = get(e.key)
    if (m) writeRect(m, e.rect, e.before)
    this.redoStack.push(e)
    return e
  }

  redo(get: (key: K) => Mask | undefined): MaskEdit<K> | null {
    const e = this.redoStack.pop()
    if (!e) return null
    const m = get(e.key)
    if (m) writeRect(m, e.rect, e.after)
    this.undoStack.push(e)
    return e
  }

  /** Forget edits for a mask that no longer exists (e.g. a deleted surface). */
  drop(key: K): void {
    const keep = (e: MaskEdit<K>) => e.key !== key
    this.undoStack = this.undoStack.filter(keep)
    this.redoStack = this.redoStack.filter(keep)
    this.bytes = [...this.undoStack, ...this.redoStack].reduce((n, e) => n + e.before.length * 2, 0)
  }
}
