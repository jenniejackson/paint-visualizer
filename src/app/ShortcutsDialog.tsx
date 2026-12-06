import { useEffect, useRef } from 'react'

const MAC = typeof navigator !== 'undefined' && /Mac|iPad|iPhone/.test(navigator.platform || navigator.userAgent)
const CMD = MAC ? '⌘' : 'Ctrl'

const GROUPS: { title: string; keys: [string, string][] }[] = [
  {
    title: 'Photo',
    keys: [
      ['Scroll', 'Zoom in or out (pinch on a trackpad)'],
      ['+  −  0', 'Zoom in, zoom out, fit the photo'],
      ['Arrow keys', 'Move the photo (click the photo first)'],
      ['Space + drag', 'Move the photo while painting; right-drag works too'],
      ['Double-click', 'Zoom in or back out'],
      ['F', 'Hide the photo list and side panel for a bigger photo (again to bring them back)'],
    ],
  },
  {
    title: 'Paint',
    keys: [
      ['C', 'Compare before and after (slider)'],
      ['Hold \\', 'Show the photo before painting'],
      ['V  S  B  E  P', 'Move, Select, Brush, Eraser, Shape'],
      ['[  ]', 'Smaller or bigger brush'],
      [`${CMD} Z`, 'Undo'],
      [`${CMD} ⇧ Z`, 'Redo'],
      ['Enter', 'Finish a shape'],
      ['Backspace', 'Remove the last corner or Select tap'],
    ],
  },
  {
    title: 'Anywhere',
    keys: [
      ['Esc', 'Cancel a shape or selection, then close the side panel'],
      ['← →', 'Next or previous photo in the final room view'],
      ['?', 'Show this list'],
    ],
  },
]

/** The keyboard shortcuts, for desktop use. Opened with "?" or the Shortcuts button. */
export function ShortcutsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog ref={ref} className="dialog shortcuts-dialog" aria-labelledby="shortcuts-title"
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClick={(e) => { if (e.target === ref.current) onClose() }}>
      <div className="shortcuts-head">
        <h2 id="shortcuts-title">Keyboard shortcuts</h2>
        <button type="button" className="btn" onClick={onClose} autoFocus>Close</button>
      </div>
      <div className="shortcuts-groups">
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h3>{g.title}</h3>
            <dl>
              {g.keys.map(([k, what]) => (
                <div key={k} className="shortcut">
                  <dt>{k.split(/\s{2}/).map((part) => <kbd key={part}>{part}</kbd>)}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </dialog>
  )
}
