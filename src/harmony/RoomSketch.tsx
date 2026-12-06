/**
 * A little drawing of a room wall: ceiling, walls, crown and baseboard trim,
 * a door with casing, and the room's own floor colour. Shows a whole palette
 * in place, so it reads as a room rather than four loose chips.
 */
interface Props {
  walls: string
  trim: string
  ceiling: string
  door: string
  floor?: string
  className?: string
}

export function RoomSketch({ walls, trim, ceiling, door, floor = '#9a8f84', className }: Props) {
  return (
    <svg className={className} viewBox="0 0 120 84" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
      {/* ceiling seen in perspective */}
      <path d="M0 0h120L108 12H12z" fill={ceiling} />
      {/* side walls slightly shaded so the corners read */}
      <path d="M0 0l12 12v58L0 84z" fill={walls} />
      <path d="M120 0l-12 12v58l12 14z" fill={walls} />
      <path d="M0 0l12 12v58L0 84z M120 0l-12 12v58l12 14z" fill="#000" opacity="0.07" />
      <rect x="12" y="12" width="96" height="58" fill={walls} />
      {/* crown moulding and baseboard */}
      <rect x="12" y="12" width="96" height="2.6" fill={trim} />
      <rect x="12" y="66" width="96" height="4" fill={trim} />
      {/* door with casing */}
      <rect x="68" y="30" width="24" height="40" fill={trim} />
      <rect x="70.5" y="32.5" width="19" height="37.5" fill={door} />
      <circle cx="86.5" cy="52" r="1" fill={trim} />
      {/* floor */}
      <path d="M12 70h96l12 14H0z" fill={floor} />
      <path d="M0 0h120v84H0z" fill="none" stroke="#000" strokeOpacity="0.12" />
    </svg>
  )
}
