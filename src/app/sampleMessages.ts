import { TAP } from '../ui/pointer'

/** Friendly messages for rejected white-balance samples. */
export const SAMPLE_MESSAGES = {
  'too-dark': "That spot is too dark to judge. Try something lighter, like the ceiling or trim.",
  clipped: "That spot is too bright (overexposed). Try a white area that isn't in direct light.",
  'too-colorful': "That spot looks too colorful to be white or gray. Try the ceiling, trim or a sheet of paper.",
  empty: `${TAP} inside the photo.`,
} as const
