/** Small inline icons (stroke = currentColor). Decorative: always paired with text or an aria-label. */
import type { SVGProps } from 'react'

const base = (props: SVGProps<SVGSVGElement>) => ({
  width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, ...props,
})

export const IconPlus = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 5v14M5 12h14" /></svg>
export const IconMinus = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M5 12h14" /></svg>
export const IconBack = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M15 5l-7 7 7 7" /></svg>
export const IconForward = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M9 5l7 7-7 7" /></svg>
export const IconFit = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
export const IconRotate = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></svg>
export const IconTrash = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
export const IconPhoto = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M21 16l-5-5-8 8" /></svg>
export const IconDrop = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 3.5s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" /></svg>
export const IconInfo = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.01" /></svg>
export const IconClose = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M6 6l12 12M18 6L6 18" /></svg>
export const IconPencil = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4 20h4L19 9l-4-4L4 16v4z" /></svg>
export const IconSearch = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
export const IconStar = (p: SVGProps<SVGSVGElement> & { filled?: boolean }) => {
  const { filled, ...rest } = p
  return <svg {...base(rest)} fill={filled ? 'currentColor' : 'none'}><path d="M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4.1-4 5.7-.8z" /></svg>
}
export const IconEyedropper = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M14.5 5.5l4 4M17 3.5a2.1 2.1 0 0 1 3 3l-2 2-3-3zM15 7.5l-9 9V19h2.5l9-9" /></svg>
export const IconSwatches = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><rect x="3.5" y="3.5" width="7" height="17" rx="1.5" /><path d="M10.5 8.5l4.6-3.4a1.5 1.5 0 0 1 2.1.3l1.5 2a1.5 1.5 0 0 1-.3 2.1L10.5 15" /><path d="M10.5 15.5h8a1.5 1.5 0 0 1 1.5 1.5v2a1.5 1.5 0 0 1-1.5 1.5h-11" /><circle cx="7" cy="17" r="1" /></svg>
export const IconHand = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-6.5a1.5 1.5 0 0 1 3 0V11m0-5a1.5 1.5 0 0 1 3 0v5m0-3a1.5 1.5 0 0 1 3 0v6.5a6.5 6.5 0 0 1-6.5 6.5h-1a6 6 0 0 1-4.6-2.2L4.3 15.4a1.6 1.6 0 0 1 2.4-2.1L8 14.6" /></svg>
export const IconBrush = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M19.5 3.5l-8.8 8.8M13.6 14.4l-4-4M9.6 14.4c-1.9-.6-4 .5-4.4 2.6-.3 1.5-.7 2.6-1.7 3.5 3.3.6 6.6-.3 7.6-2.7.5-1.2.1-2.6-1.5-3.4z" /></svg>
export const IconEraser = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M8.5 20H20M4.6 14.6l9.9-9.9a2 2 0 0 1 2.8 0l2.5 2.5a2 2 0 0 1 0 2.8L11 18.8a4 4 0 0 1-2.8 1.2H7.8a2 2 0 0 1-1.4-.6l-1.8-1.8a2 2 0 0 1 0-3zM8.5 10.7l5.3 5.3" /></svg>
export const IconShape = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M5 18L7 6l10 2 2 10z" /><circle cx="5" cy="18" r="1.6" fill="currentColor" /><circle cx="7" cy="6" r="1.6" fill="currentColor" /><circle cx="17" cy="8" r="1.6" fill="currentColor" /><circle cx="19" cy="18" r="1.6" fill="currentColor" /></svg>
export const IconUndo = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
export const IconRedo = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M15 14l5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></svg>
export const IconEye = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></svg>
export const IconEyeOff = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4 4l16 16M10 6.1A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.9 3.6M6.4 7.7A15.8 15.8 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.3-1.1M9.9 9.9a2.8 2.8 0 0 0 4 4" /></svg>
export const IconRoller = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><rect x="3" y="3.5" width="15" height="6" rx="1.5" /><path d="M18 6.5h2.5V12H11v3.5" /><rect x="9.5" y="15.5" width="3" height="5.5" rx="1" /></svg>
export const IconCompare = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 2.5v19" /><path d="M3 4l9 0v16H5a2 2 0 0 1-2-2z" fill="currentColor" opacity="0.25" stroke="none" /></svg>
export const IconWand = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4 20L15 9M13 7l4 4" /><path d="M18 3v3M16.5 4.5h3M20.5 9v2M19.5 10h2M9 3.5v2M8 4.5h2" /></svg>
export const IconSparkle = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9L12 17.5l-1.9-5.1L5 10.5l5.1-1.9z" /><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" /></svg>
export const IconSun = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" /></svg>
export const IconBroom = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M20 4l-7.5 7.5" /><path d="M10.5 9.5l4 4c-.6 3.3-2.6 5.9-5.5 7L3.5 15c1.1-2.9 3.7-4.9 7-5.5z" /><path d="M6.5 18.5l2-2M9 20l1.5-2" /></svg>
export const IconPalette = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.3 0 1.9-.9 1.6-1.9-.4-1.2.4-2.3 1.7-2.3h1.9a3.3 3.3 0 0 0 3.3-3.3c0-5.3-3.8-9.5-8.5-9.5z" /><circle cx="7.8" cy="11" r="1.2" /><circle cx="10.5" cy="7.3" r="1.2" /><circle cx="15" cy="7.8" r="1.2" /></svg>
export const IconDice = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><rect x="4" y="4" width="16" height="16" rx="3.5" /><circle cx="9" cy="9" r="1.1" fill="currentColor" /><circle cx="15" cy="15" r="1.1" fill="currentColor" /><circle cx="15" cy="9" r="1.1" fill="currentColor" /><circle cx="9" cy="15" r="1.1" fill="currentColor" /><circle cx="12" cy="12" r="1.1" fill="currentColor" /></svg>
export const IconCart = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M3 4h2.5l2.2 10.5h10.6L20.5 7H6.6" /><circle cx="9.5" cy="19" r="1.4" /><circle cx="17" cy="19" r="1.4" /></svg>
export const IconBookmark = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M6.5 3.5h11v17l-5.5-4-5.5 4z" /></svg>
export const IconPrint = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M7 9V3.5h10V9M7 17H4.5V9h15v8H17" /><rect x="7" y="13.5" width="10" height="7" /></svg>
export const IconCopy = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><rect x="8.5" y="8.5" width="11" height="12" rx="1.5" /><path d="M15.5 8.5V5a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 5v9.5A1.5 1.5 0 0 0 6 16h2.5" /></svg>
export const IconDownload = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14" /></svg>
export const IconUpload = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 19.5h14" /></svg>
export const IconKeyboard = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><rect x="2.5" y="6" width="19" height="12" rx="2" /><path d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7 14h10" /></svg>
export const IconShare = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 14V3.5M8 7.5l4-4 4 4M7 11H5.5v9.5h13V11H17" /></svg>
export const IconChevronDown = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M6 9l6 6 6-6" /></svg>
export const IconCheck = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
export const IconLock = (p: SVGProps<SVGSVGElement> & { open?: boolean }) => {
  const { open, ...rest } = p
  return <svg {...base(rest)}><rect x="5" y="10.5" width="14" height="9.5" rx="2" fill={open ? 'none' : 'currentColor'} fillOpacity={open ? 0 : 0.2} /><path d={open ? 'M8.5 10.5V7.5a3.5 3.5 0 0 1 6.8-1.2' : 'M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3'} /></svg>
}
