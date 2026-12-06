/**
 * Words for how the photo is touched: "Tap" on the iPad, "Click" with a mouse,
 * and pinch-to-zoom vs scroll-to-zoom. Decided once from the main pointer.
 */
const fine = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches

/** True when the main pointer is a mouse or trackpad. */
export const MOUSE = fine
/** "Tap" or "Click". */
export const TAP = fine ? 'Click' : 'Tap'
/** "tap" or "click". */
export const tap = fine ? 'click' : 'tap'
/** "pinch to zoom" or "scroll to zoom". */
export const ZOOM_HOW = fine ? 'scroll to zoom' : 'pinch to zoom'
