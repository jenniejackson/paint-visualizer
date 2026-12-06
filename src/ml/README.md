# src/ml

In-browser models via Transformers.js, run in `ml.worker.ts` (WebGPU when available, WebAssembly otherwise).

- `protocol.ts`: model ids and worker messages. Swap a model here.
- `client.ts`: main-thread API (`detectSurfaces`, `prepareSelect`, `decodeSelect`) and download progress.
- `analyze.ts`: SegFormer output → suggested regions, edge refinement, and trim detection (pure, tested in `tests/ml.test.ts`).
- `selectMask.ts`: Segment Anything logits → full-size, edge-snapped mask (pure).
- `useTapSelect.ts`: tap-to-select hook with no knowledge of surfaces, so clutter removal can reuse it.

Edge refinement (guided filter) lives in `src/mask/refine.ts`.
