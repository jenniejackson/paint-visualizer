import { afterEach, describe, expect, it, vi } from 'vitest'

/** A stand-in Worker: records every instance, and lets the test answer or crash it. */
class FakeWorker {
  static all: FakeWorker[] = []
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onerror: ((ev: { preventDefault(): void; message?: string }) => void) | null = null
  sent: { id: number; type: string }[] = []
  terminated = false
  constructor() { FakeWorker.all.push(this) }
  postMessage(msg: { id: number; type: string }) { this.sent.push(msg) }
  terminate() { this.terminated = true }
  reply(result: unknown) { const id = this.sent[0].id; this.onmessage?.({ data: { type: 'result', id, result } }) }
  crash() { this.onerror?.({ preventDefault() {} }) }
}

// jsdom has no canvas: stand in for the resize helper's 2D context.
function stubCanvas() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((): unknown => ({
    drawImage() {},
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  })) as never)
}

describe('detection worker', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); FakeWorker.all = [] })

  async function setup() {
    vi.resetModules()
    vi.stubGlobal('Worker', FakeWorker)
    stubCanvas()
    const client = await import('../src/ml/client')
    const source = document.createElement('canvas')
    return { client, source }
  }

  it('uses a fresh worker for each photo and closes it when done', async () => {
    const { client, source } = await setup()
    const first = client.detectSurfaces(source, 64, 48)
    const w1 = FakeWorker.all.at(-1)!
    expect(w1.sent[0].type).toBe('segment')
    w1.reply({ regions: [], trim: { found: false }, device: { kind: 'wasm', f16: false } })
    await first
    expect(w1.terminated).toBe(true)

    const second = client.detectSurfaces(source, 64, 48)
    const w2 = FakeWorker.all.at(-1)!
    expect(w2).not.toBe(w1)
    w2.reply({ regions: [], trim: { found: false }, device: { kind: 'wasm', f16: false } })
    await second
    expect(w2.terminated).toBe(true)
  })

  it('reports a crash (usually running out of memory) instead of hanging', async () => {
    const { client, source } = await setup()
    const run = client.detectSurfaces(source, 64, 48)
    const w = FakeWorker.all.at(-1)!
    w.crash()
    await expect(run).rejects.toBeInstanceOf(client.DetectionStopped)
    expect(w.terminated).toBe(true)
  })

  it('gives up when the worker goes silent', async () => {
    vi.useFakeTimers()
    const { client, source } = await setup()
    const run = client.detectSurfaces(source, 64, 48)
    const caught = run.catch((e) => e)
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(await caught).toBeInstanceOf(client.DetectionStopped)
    expect(FakeWorker.all.at(-1)!.terminated).toBe(true)
  })
})
