# Paint Visualizer

A personal web app for previewing Behr paint colors on photos of your own rooms.
It runs entirely in the browser: no accounts, no server, and nothing leaves your device.
Built for iPad Safari first (touch and Apple Pencil) and desktop browsers.

## Run it locally

You need [Node.js](https://nodejs.org) 20 or newer.

```sh
npm install
npm run dev          # open the printed http://localhost:5173 link
```

To try it on your iPad while developing, run `npm run dev -- --host` and open the
`Network:` address it prints in Safari (iPad and computer on the same Wi-Fi).

Other commands:

```sh
npm test             # unit tests (Vitest)
npm run typecheck
npm run build        # static site in dist/
npm run preview      # serve the built site
```

## Deploy for free (GitHub Pages)

1. In the repo on GitHub, go to **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Merge to `main`. The `Deploy to GitHub Pages` workflow tests, builds and publishes it to
   `https://<your-username>.github.io/paint-visualizer/`.
3. On the iPad, open that link in Safari, tap **Share → Add to Home Screen**.

GitHub Pages is free for public repos (private repos need GitHub Pro). The built site is
static and uses relative paths and hash routing, so it also works on Netlify or Cloudflare
Pages: build command `npm run build`, output folder `dist`.

## Where things live

```
src/
  app/        screens (home, room), router, white-balance panel
  projects/   IndexedDB storage via Dexie: rooms (projects) and photos
  photo/      upload, HEIC conversion, EXIF orientation, downscaling
  viewer/     zoom/pan canvas viewer and its transform math
  color/      color math: sRGB, white balance, Lab/LCh, CIEDE2000, LRV, undertone, eyedropper sampling, recoloring
  mask/       masks: brush, eraser, polygon fill, feathering, compact storage, undo history
  render/     paints surfaces onto a photo (runs in the image worker)
  paint/      surfaces panel, tool dock, before/after controls
  catalog/    Behr color list: loading, search, filters, nearest-color matching
  colors/     the color picker panel (browse, match, saved)
  ml/         in-browser models (milestone 4+)
  workers/    image processing off the main thread
  ui/         theme, icons, shared components
scripts/      Behr catalog builder (see scripts/README.md)
public/data/  behr-colors.json, built by the script
tests/        Vitest unit tests
```

### Photo handling
- Each photo keeps the **original file** untouched, plus a **working copy** (upright JPEG,
  2048 px on the long edge, or up to 4096 px for panoramas, i.e. width ≥ 2× height) and a thumbnail.
- HEIC: decoded natively where the browser can (Safari); otherwise converted with `heic2any`,
  which is only downloaded when needed.
- EXIF orientation: modern browsers apply it while decoding. The app checks this once and
  rotates manually if the browser doesn't.
- Photos also have an optional `edited` copy (same size as the working copy). The planned
  clutter-removal step will write it, and everything downstream uses it when present.

### White balance
Tap something white or neutral gray, use **Auto-correct** (gray-world), or **Skip**. The
correction is three per-channel gains applied in linear light, normalised so brightness doesn't
change. It's stored per photo and can be toggled on and off or redone later.

### Behr colors
Tap **Colors** in a room to open the picker:
- **Browse**: search by name or code, filter by color family, light/medium/dark, warm/cool/neutral
  undertone and LRV range.
  Retired colors are hidden unless you turn them on under **More filters** (or search their exact code).
- Every color is labeled with its undertone, e.g. "Warm, yellow undertone" or "Cool, slight
  blue-green undertone" (`src/color/undertone.ts`, reused later for furnishings).
- With a hue family picked (Reds to Purples), the filter becomes **Warmer / Classic / Cooler** within
  that family, e.g. green-leaning blues are warmer and violet-leaning blues cooler.
- Open a color to see its LRV, hex, undertone and family, plus a paint-card strip of lighter and darker Behr
  colors in the same hue. **Find similar** sends it to Match.
- **Match**: type any hex, or tap **Pick from photo** and tap the photo, to get the 5 closest Behr
  colors ranked by CIEDE2000 (ΔE00), with a plain-language label.
- **Saved**: favorites and recently viewed colors, shared by all rooms.

Where the color data comes from and how it's checked: [scripts/README.md](scripts/README.md).
On-screen colors are approximations; always check a real sample in your room's light.

### Painting surfaces
Tap **Paint** in a room. Every room starts with **Walls, Trim, Ceiling and Doors**; add your own
(e.g. "Accent wall") at the bottom of the list. A surface's color and sheen apply to every photo of
the room; the area it covers is marked separately in each photo.

1. Tap a surface, then **Choose color**. While you look at colors, the photo previews them on that
   surface; tap **Use for Walls** (or whichever surface) to keep one.
2. Mark where it is with the tools over the photo:
   - **Brush** and **Eraser**, with a size slider. On iPad, once you use an Apple Pencil, the pencil
     paints (pressure makes the line thinner) and fingers move and zoom the photo, like drawing apps.
   - **Shape** for straight edges (trim, door frames): tap the corners, then tap the first corner
     again or **Finish shape**. **Cut out** removes a shape instead.
   - **Move** to pan and zoom without painting. Two fingers always pinch and pan.
   - **Undo / Redo**, and **Show area** to tint the marked area (handy when the new color is close
     to the old one).
3. Pick a **sheen** per surface (Flat to High-Gloss). Glossier sheens show slightly stronger highlights.
4. **Compare** shows a draggable before/after divider; **Hold for before** shows the unpainted photo
   while you hold it. The eye button hides a surface.

Desktop shortcuts: **B** brush, **E** eraser, **P** shape, **V** move, **[ ]** brush size,
**⌘Z / ⇧⌘Z** (Ctrl on Windows) undo/redo, **C** compare, hold **\\** for before, hold **Space** and drag
to pan, **Enter** finishes a shape, **Backspace** removes its last corner, **Esc** cancels it.

How the recoloring works: it keeps the photo's lighting. Each pixel's brightness relative to the
surface's typical brightness (its shading) is carried over to the new color in linear light, then
the color (a*, b* in CIELAB) is replaced with the paint's. That's what keeps shadows, highlights and
texture, and makes painting over a dark wall believable. Highlights roll off instead of clipping, and
mask edges are softened slightly. Details: `src/color/recolor.ts`.

Masks are stored compactly (run-length encoded, a few KB each) and never as Blobs, so they can be
saved repeatedly without hitting Safari's IndexedDB Blob bug. The mask and brush code lives in
`src/mask/` so the clutter-removal step can reuse it. Painting renders on top of a photo's cleaned
copy when one exists.

## Roadmap

1. ✅ Scaffold, photo input, viewer, storage, white balance
2. ✅ Behr catalog and color tools
3. ✅ Manual masks and realistic recoloring
4. AI selection (SegFormer auto-suggest, SlimSAM tap-to-select)
5. Clutter removal: tap or brush over clutter and an in-browser inpainting model fills in what's behind it
6. Harmony suggestions, including a **Surprise me** button that picks a fresh palette that suits the furnishings on every tap
7. Schemes, compare view, shopping list, paint estimate, exports
8. Polish: PWA, iPad performance, accessibility, deploy
