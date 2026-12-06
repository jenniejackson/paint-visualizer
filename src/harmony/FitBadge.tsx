import type { Fit } from './palettes'

const TITLES = { good: 'Works with your room', caution: 'Check against your room', clash: 'May clash with your room' } as const

/** The small "works with your room?" indicator. */
export function FitBadge({ fit }: { fit: Fit }) {
  return (
    <div className={`fit fit-${fit.level}`} role="note">
      <span className="fit-mark" aria-hidden="true">{fit.level === 'good' ? '✓' : '!'}</span>
      <span className="fit-text">
        <strong>{TITLES[fit.level]}</strong>
        <span>{fit.text}</span>
      </span>
    </div>
  )
}
