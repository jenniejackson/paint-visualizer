/**
 * The "Photo" menu in the toolbar: the things done once per photo (white
 * balance, clean up, deleting it), kept out of the way of Paint, Ideas,
 * Schemes and Colors.
 */
import { useEffect, useRef, useState } from 'react'
import { IconBroom, IconChevronDown, IconDrop, IconPhoto, IconTrash } from '../ui/icons'

interface Props {
  /** Clean up or white balance is open (the menu button shows as active). */
  active: string | null
  correction: { enabled: boolean; onToggle: (on: boolean) => void } | null
  onWhiteBalance: () => void
  onCleanup: () => void
  onDelete: () => void
}

export function PhotoMenu({ active, correction, onWhiteBalance, onCleanup, onDelete }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false) } }
    window.addEventListener('pointerdown', down)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', down)
      window.removeEventListener('keydown', key)
    }
  }, [open])
  const pick = (fn: () => void) => () => { setOpen(false); fn() }

  return (
    <div className="photo-menu" ref={ref}>
      <button type="button" className={active ? 'btn btn-primary' : 'btn'} aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen((o) => !o)} title="Fix up this photo: white balance, clean up, delete">
        <IconPhoto /> {active ?? 'Photo'} <IconChevronDown width={16} height={16} />
      </button>
      {open && (
        <div className="photo-menu-pop" role="menu" aria-label="Photo">
          <button type="button" role="menuitem" onClick={pick(onWhiteBalance)}>
            <IconDrop /> <span><strong>White balance</strong><small>Correct the color of the light</small></span>
          </button>
          {correction && (
            <label className="photo-menu-switch">
              <input type="checkbox" checked={correction.enabled} onChange={(e) => correction.onToggle(e.target.checked)} />
              <span>Color correction on</span>
            </label>
          )}
          <button type="button" role="menuitem" onClick={pick(onCleanup)}>
            <IconBroom /> <span><strong>Clean up</strong><small>Remove clutter from the photo</small></span>
          </button>
          <hr />
          <button type="button" role="menuitem" className="danger" onClick={pick(onDelete)}>
            <IconTrash /> <span><strong>Delete photo</strong></span>
          </button>
        </div>
      )}
    </div>
  )
}
