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

## Install as an app, offline use and backups

The app can be installed: **Share → Add to Home Screen** in Safari on the iPad, or the install
button in Chrome or Edge on a computer. Installed, it opens full screen and works without the
internet (a service worker keeps the app's files; AI models are kept after their first download).
When a new version is published, a "new version is ready" note offers a **Reload**.

The service worker is generated at build time by `vite.pwa.ts` from `src/pwa/sw.js`; it only runs
in the built site (`npm run build && npm run preview`), not in `npm run dev`. Icons are in
`public/icons/` and the app manifest is `public/manifest.webmanifest`.

**Backups.** Each room card on the rooms screen has a download button that saves the whole room
(photos, painted areas, schemes, ideas, clean-ups, and your saved colors) as one `.paintroom` file.
**Open a backup** adds it back as a new room, in this or any other browser. On the iPad, the Home
Screen app keeps its own storage, separate from Safari, so this is how rooms move from Safari into the
installed app. The file format is described in `src/projects/backup.ts`.

## Desktop use

Everything works with a mouse and keyboard: scroll to zoom, drag (or right-drag, or Space + drag
while painting) to move the photo, and the brush follows the mouse. The tabs on the photo's edges fold away the photo list and the side panel (F does both). Press **?** in a room (or the
keyboard button in the toolbar) for the list of shortcuts: tools (V S B E P), brush size ([ ]),
undo/redo, C to compare, hold `\` for before, Esc to cancel or close the side panel.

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
  ml/         in-browser models (Transformers.js in a worker): tap-to-select (detection only on the test page)
  schemes/    saved schemes, compare view, final room view, shopping list and paint estimate, saving images
  harmony/    color ideas: fixed-element colors, rule-based Behr palettes, Surprise me, locks, palette check, neutrals, works-with-your-room check
  cleanup/    clutter removal: inpainting model in a worker, crop/blend math, Clean up panel and dock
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
- Clutter removed with **Clean up** is stored separately (see below) and drawn over the working copy when the
  photo opens; everything downstream uses the cleaned photo. (Photo records also allow an `edited` copy, unused.)

### White balance
Tap something white or neutral gray, use **Auto-correct** (gray-world), or **Skip**. The
correction is three per-channel gains applied in linear light, normalised so brightness doesn't
change. It's stored per photo and can be toggled on and off or redone later from the **Photo** menu
(which also holds Clean up and Delete photo).

A small **Getting started** card walks a first-time user through choosing a color, marking where it goes and
comparing before and after; it hides once done or closed. Each room's card on the rooms screen shows a small
picture of the painted room with its colors.

### Color ideas (harmony)
Tap **Ideas** in a room. "What stays in the room" lists the fixed elements: anything tapped in the photo with Select, and close-up photos (draw around
the item, or use the whole photo; only the colors and a tiny thumbnail are kept). Each gets 1 to 5 dominant colors
(k-means in Lab on a small copy of the pixels) that can be removed or picked again from the photo.

Palettes are rule-based and Behr-only (`src/harmony/palettes.ts`): safe neutrals sharing the room's undertone, then
monochromatic, analogous, complementary and triadic schemes built from the room's most noticeable color. Every palette
has Walls, Trim (a white matching the walls' undertone, clearly lighter), Ceiling (lighter than the walls) and
Door/Accent (at least 25 LRV from the walls). Walls that clash with the room's undertones are never suggested.
**Try it on the photo** sets Walls, Trim, Ceiling and Doors (and any surface named "accent"); **Undo** puts back the colors
from before. **Surprise me** (in Ideas, and under the photo while Ideas is folded away) picks a random scheme, lightness and nearby Behr color each
tap, never repeating the last 20 wall colors. Back and Forward step through this visit's surprises. A mood or style
(Moody, Earthy, Coastal, Japandi, Mid-century modern, and Los Feliz/LA styles such as Spanish Colonial Revival and
California Craftsman; see `MOODS`) narrows the walls' lightness, colorfulness and hues, while the room still picks which
of those hues fit. Pictures of furniture, art, rugs or bedding can be chosen, pasted, or loaded from an image link
(links only work when the other site allows it; otherwise copy and paste the picture). When choosing a color by hand, the color's details show whether it
works with the room.

Each color in a palette has a star (add it to your favorites, in Colors > Saved) and a lock. Locked colors stay put
while **Surprise me** and the palette list change the rest; lock the walls to see a fresh door or accent each tap.
Locks last for the visit. **Check my colors** looks at the colors on the photo now and flags walls that are very dark
(LRV under 8) or very bright, a trim or ceiling that's too colorful, a white whose undertone fights the walls, and walls
that clash with the room, each with the closest Behr color that doesn't (**Use it**, then **Undo** if you change your
mind). **Whites and darks that go with it** lists Behr whites and light neutrals for trim and ceilings, and darks for a
door, with the walls' undertone (`checkPalette`, `neutralsFor` in `src/harmony/palettes.ts`).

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
- **Match**: type any hex, or tap **Pick from photo** and tap the photo (or **Closest Behr paints** on a
  furnishing color in Ideas), to get the 5 closest Behr
  colors ranked by CIEDE2000 (ΔE00), with a plain-language label. Colors taken from the photo are
  corrected for its exposure and light first (the inverse of how paint is rendered), so a wall in a
  dim photo doesn't match a paint that's too dark; a switch shows the color as photographed instead.
- **Saved**: favorites and recently viewed colors, shared by all rooms.

Where the color data comes from and how it's checked: [scripts/README.md](scripts/README.md).
On-screen colors are approximations; always check a real sample in your room's light.

### Automatic surface detection (removed from the app)
The app used to look for walls, ceiling, doors and trim automatically the first time a photo was
opened. It was removed: surfaces are marked with **Select**, the brush and **Shape** instead, and
the large detection models are no longer downloaded. Areas it had already added stay painted. The
engine (`src/ml/analyze.ts`, `sharp.ts`, `ml.worker.ts`) is still used by the test page below.

### Detection test page (experimental)
`lab.html` compares today's detection with an experimental one on any photo already in the app:
**Segment Anything 2.1 tiny** (`onnx-community/sam2.1-hiera-tiny-ONNX`) is prompted with a grid of
points and draws crisp outlines; **SegFormer-B5** (`Xenova/segformer-b5-finetuned-ade-640-640`)
names each outlined piece (see `src/ml/sharp.ts`). It shows both results side by side with the time
each step took and what was downloaded (about 260 MB the first time with WebGPU, about 165 MB
without). It only reads photos; rooms aren't changed.

### Painting surfaces
Tap **Paint** in a room. Every room starts with **Walls, Trim, Ceiling and Doors**; add your own
(e.g. "Accent wall") at the bottom of the list. A surface's color and sheen apply to every photo of
the room; the area it covers is marked separately in each photo.

1. Tap a surface, then **Choose color**. While you look at colors, the photo previews them on that
   surface; tap **Use for Walls** (or whichever surface) to keep one.
2. Mark where it is with the tools over the photo:
   - **Select** (tap-to-select with Segment Anything, `Xenova/slimsam-77-uniform`, ~40 MB,
     downloaded the first time you use it): tap the surface and its whole area is outlined. Switch to
     **Exclude** and tap a spot to take it out (e.g. a picture on the wall); **Include** adds more.
     Then **Add to Walls** (or **Cut from Walls**). Edges are snapped to the photo like detection.
   - **Brush** and **Eraser**, with a size slider. On iPad, once you use an Apple Pencil, the pencil
     paints (pressure makes the line thinner) and fingers move and zoom the photo, like drawing apps.
     While using the Pencil: **double-tap with a finger** to switch between brush and eraser,
     **tap with two fingers** to undo and **three fingers** to redo. (The Pencil's own double-tap
     on its side isn't available to web pages, so a finger double-tap does that job.)
   - **Shape** for straight edges (trim, door frames): tap the corners, then tap the first corner
     again or **Finish shape**. Drag any corner dot to move it before you finish. With **Snap to edges** on (the default),
     a corner placed or dragged near the edge or corner of another surface's area, the photo's edge, or
     another corner of the shape jumps onto it (the dot turns teal), so trim, doors, walls and ceiling meet
     with no gap or overlap. **Cut out** removes a
     shape instead.
   - **Move** to pan and zoom without painting. Two fingers always pinch and pan.
   - **Undo / Redo**, and **Show area** to tint the marked area (handy when the new color is close
     to the old one).
3. Pick a **sheen** per surface (Flat to High-Gloss). Glossier sheens show slightly stronger highlights.
4. **Before / after**: tap it for a draggable before/after divider, or press and hold it to see the
   unpainted photo while you hold. The eye button hides a surface.

**Lighting** (top right of the photo) previews the room in other light: morning, overcast, golden hour
or lamp light. It shifts the light's color and brightness over the painted photo (and the "before"),
so it's a rough guide: it can't move real shadows or sun patches. For the truest look, add photos of
the room taken at those times. Details: `src/color/lighting.ts`.

Tool bars sit in a strip below the photo, never on top of it, so every part of the photo can be edited.

**Rotate:** twist two fingers on the photo to turn it, like in drawing apps (it settles square when you
end near a quarter turn). The rotate button next to the zoom buttons turns it a quarter turn and
shows the current angle. **Fit to screen** shows the whole photo upright again. Rotating only turns the
view: paint, surfaces and clean-ups stay attached to the photo, and the saved photo isn't changed.

Desktop shortcuts: **S** select, **B** brush, **E** eraser, **P** shape, **V** move, **[ ]** brush size,
**⌘Z / ⇧⌘Z** (Ctrl on Windows) undo/redo, **C** compare, hold **\\** for before, hold **Space** and drag
to pan, **Enter** finishes a shape, **Backspace** removes its last corner, **Esc** cancels it.

How the recoloring works: it keeps the photo's lighting. Each pixel's brightness relative to the
surface's typical brightness (its shading) is carried over to the new color in linear light, then
the color (a*, b* in CIELAB) is replaced with the paint's. That's what keeps shadows, highlights and
texture, and makes painting over a dark wall believable. Highlights roll off instead of clipping, and
mask edges are softened slightly. Paint is also matched to the photo's exposure: a paint chip shows
the color in bright, even light, but in a photo a white wall is only as bright as the room's light
allows. The app finds how bright the photo's own white surfaces are (ignoring blown-out windows and
lamps) and scales the paint to match, so white trim looks like the white counters and ceilings
around it instead of glowing. Paint also takes on a little of the room light's tint. Details:
`src/color/recolor.ts`.

### Schemes, compare, final room view and shopping list
Tap **Schemes** in a room.

- **Save as a scheme** keeps the colors and sheens on the photo now (named after the wall color; rename it any time).
  Each saved scheme can be put back on the photo (**Show on photo**), edited (**Edit colors**: for each surface,
  pick from only that scheme's own palette colors, plus its sheen; changes show on the photo and are saved), renamed, duplicated, replaced with the colors on
  the photo, or deleted. The card for the scheme on the photo is outlined. A scheme covers every surface; surfaces added
  after it was saved are left unpainted when it's put back.
- Liked a **Surprise me** palette (or any palette in Ideas)? Tap **Save** next to Surprise me, or **Save as a scheme** on
  the palette, and it's kept in Schemes, named after its wall color and kind.
- **Compare schemes**: two to four schemes on one photo of the room, side by side (stacked or in a 2 × 2 grid on an
  iPad in portrait). Pinch, scroll or double-tap to zoom; every picture follows. Pick another photo of the room at the
  top. **Save image** saves the comparison with each scheme's colors listed.
- **Final room view**: every photo with painted areas, full screen on a dark background, in the scheme you pick.
  Swipe (or the arrows, or ← →) between photos; the colors are listed underneath. **Save image** saves the photo
  with its colors (on the iPad the share sheet opens: **Save Image** puts it in Photos).
  **Straighten** (on by default) makes leaning walls upright: the app finds the photo's straight edges (door frames,
  wall corners, window casings) and works out the tilt and how much the camera pointed up or down (keystone).
  **Adjust straightening** fine-tunes the photo shown with Tilt, Up / down and Left / right sliders (or back to automatic,
  or none); the photo is cropped in just enough to hide the empty corners. **Match brightness** (on by default) evens out
  the brightness and color cast of the room's photos so they look like one set; paint keeps its own color.
  How: `src/schemes/straighten.ts` (edges via a Hough transform over Sobel edges; tilt and keystone fitted to the vertical
  edges; falls back to level edges for tilt only), `src/schemes/matchPhotos.ts` (log-average brightness and average tint
  per photo, moved most of the way to the room's average with gains in linear light, applied before painting).
  Results are stored per photo (`photoViews`), so it's worked out once. It only changes this view, never the photo.
- **Shopping list**: enter the room's length, width and ceiling height and the number of doors and windows (sizes,
  coats, coverage, trim width, crown molding and both-sides doors are under "Door and window sizes"). For each
  painted surface it shows the Behr color, code, hex, LRV, sheen (with the usual recommendation for that surface and
  room type) and the amount; **What to buy** adds up surfaces that share a color and sheen. "How this was worked
  out" shows the math. Custom surfaces (e.g. Accent wall) take an area you type, and can be taken off the walls.
  **Samples** lists every color in your schemes (and, if you like, your favorites) to buy as samples.
  **Copy** puts the list on the clipboard as text; **Print or PDF** prints just the list.

The math (`src/schemes/estimate.ts`, tested in `tests/estimate.test.ts`): walls = 2 × (length + width) × height,
minus doors and windows (standard 3 × 6 ft 8 in and 3 × 4 ft unless changed); ceiling = length × width; doors =
width × height each; trim = feet of baseboard, door and window casings (and crown) × the trim width. Gallons = area ×
coats ÷ coverage (default 2 coats, 350 sq ft per gallon). Up to half a gallon is bought as quarts; above that, whole
gallons plus a quart if the extra is a quarter gallon or less; 4 gallons or more become 5-gallon buckets.

These views paint photos off screen (`src/schemes/roomRender.ts`) in their own slot in the image worker, at up to
1600 to 1800 px, so the photo you're editing isn't disturbed and memory stays low on the iPad.

### Clean up (clutter removal)
Choose **Clean up** in the **Photo** menu above the photo to erase clutter like clothes on the floor or things on a counter:

1. With **Tap**, tap a thing and Segment Anything outlines it (hatched). **Exclude** takes a part back out.
   **Mark another** keeps it marked so you can tap the next thing. **Brush** marks by hand (include the
   shadow under a thing); **Eraser** takes marks back. Switching from Tap to Brush or Eraser keeps the outline
   as marks, so you can tap a thing and then touch up its edge. **Undo / Redo** (or a two- / three-finger tap,
   or ⌘Z / ⇧⌘Z) step back through marking.
2. Tap **Remove**. The marked area is grown slightly (to take in edge pixels), and an inpainting model fills it
   in from what's around it. Each removal is listed with a before/after; **Undo last**, **Hold to see original**
   and **Restore original photo** are in the panel.
3. Everything else (white balance, Select, detection, paint) works on the cleaned photo, and paint renders on top
   of it. Remove clutter before marking surfaces: an area left out of a wall's mask (because something stood in
   front of it) stays unpainted until you brush it in.

How it works (`src/cleanup/`):
- `inpaint.ts` (pure, tested in `tests/cleanup.test.ts`): crop a square around the mark with about as much again
  of its surroundings (at least 512 px), grow the mark by 0.5% of the photo's long side, run the model, and blend
  the result back with a soft rim. Only the changed rectangle is kept, as a PNG with alpha.
- `inpaint.worker.ts`: runs the model with ONNX Runtime Web, WebGPU first, WebAssembly if WebGPU fails or gives
  a broken answer. The model file is downloaded once into the browser's cache and freed from memory when
  the Clean up panel closes.
- Two models (choose under **Model** in the panel):
  - **Best quality**: LaMa (big-lama), ONNX export by Carve (`Carve/LaMa-ONNX`, `lama_fp32.onnx`, Apache-2.0),
    208 MB, fixed 512 × 512.
  - **Quick**: MI-GAN (Picsart, `andraniksargsyan/migan`, `migan_pipeline_v2.onnx`), about 30 MB.
- Memory (iPad Safari reloads the page when it runs out): the model download streams straight into the cache,
  the runtime's memory arena and layout optimizations are off, and the worker is closed (not just told to let
  go) when the panel closes. If the page still reloads mid-removal with Best quality, Clean up switches to Quick
  and says why.
- Removals are stored per photo in the `cleanups` table as PNG bytes (never Blobs, and never by rewriting the
  photo record, see `PhotoSettings` in `db.ts`) and drawn over the working copy when the photo opens.

Limits: it can only erase and fill; it can't make a bed, fold clothes or redraw objects (that needs a large
generative model that doesn't run on an iPad). Fills are done at 512 px, so a big area comes out softer than the
photo around it; remove a big pile in a few pieces. Long straight lines (a baseboard or a tile grout line running
behind the thing) can come out bent.

Masks are stored compactly (run-length encoded, a few KB each) and never as Blobs, so they can be
saved repeatedly without hitting Safari's IndexedDB Blob bug. The mask and brush code lives in
`src/mask/` so the clutter-removal step can reuse it. Painting renders on top of the photo with clutter removed.

## Roadmap

1. ✅ Scaffold, photo input, viewer, storage, white balance
2. ✅ Behr catalog and color tools
3. ✅ Manual masks and realistic recoloring
4. ✅ AI selection (SegFormer auto-suggest with trim detection, SlimSAM tap-to-select)
5. Time-of-day lighting: a slider to preview the paint in morning, midday, evening and lamp light
6. ✅ Clutter removal: tap or brush over clutter and an in-browser inpainting model fills in what's behind it
7. Harmony suggestions, including a **Surprise me** button that picks a fresh palette that suits the furnishings on every tap
8. Schemes, compare view, shopping list, paint estimate, exports, and a **Final room view**:
   - ✅ saved schemes, compare view, shopping list with paint estimate and samples, save as image
   - ✅ a swipeable full-screen showcase of every painted photo of the room, with the colors listed and save as image
   - ✅ automatic perspective straightening (upright verticals, level horizon, found from the room's straight edges),
     fine-tuned with sliders
   - ✅ brightness and white-balance matching so all the photos look like one set
9. ✅ Polish: install as an app (offline), room backups, desktop layout and keyboard shortcuts
10. Optional: a simple 3D box of the room, built from the paint-estimate dimensions, with your colors on the walls,
    ceiling and trim
