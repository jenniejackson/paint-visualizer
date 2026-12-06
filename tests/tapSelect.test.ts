import { describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

let finishPrepare!: () => void
const decoded: number[] = []
vi.mock('../src/ml/client', () => ({
  prepareSelect: () => new Promise<void>((r) => { finishPrepare = r }),
  decodeSelect: (_key: string, points: unknown[]) => {
    decoded.push(points.length)
    return Promise.resolve({ mask: new Uint8Array(4).fill(255), score: 1 })
  },
}))
const { useTapSelect } = await import('../src/ml/useTapSelect')

describe('tap to select', () => {
  it('keeps a tap made while the photo is still getting ready (after the points were cleared)', async () => {
    const source = {} as CanvasImageSource
    const { result } = renderHook(() => useTapSelect({ key: 'p:1', source, width: 2, height: 2, active: true }))
    // A tool opening clears the points; then the person taps before the photo is ready.
    act(() => result.current.clear())
    act(() => result.current.addPoint({ x: 1, y: 1 }, true))
    await act(async () => { finishPrepare() })
    await waitFor(() => expect(result.current.mask).not.toBeNull())
    expect(decoded).toEqual([1])
  })
})
