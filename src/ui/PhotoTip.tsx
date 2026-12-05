import { IconInfo } from './icons'

export const PHOTO_TIP =
  "For the most accurate results, take regular photos straight-on to each wall in even daylight, with lights the same as when you'll view the room. Panoramas work, but stitching can bend straight edges and vary exposure."

export function PhotoTip() {
  return (
    <aside className="tip" aria-label="Photo tip">
      <IconInfo className="tip-icon" />
      <p>{PHOTO_TIP}</p>
    </aside>
  )
}
