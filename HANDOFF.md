# Scroll demos: handoff for Claude Code

Four scroll-story sites rebuilt from the MotionSites "cinematic-scroll" skill. Plain HTML/CSS/JS, no build step.

## Folders
- `site/`: the live site (the same as the artifact).
  - `site/index.html`: showcase page linking the 4 demos.
  - `site/burger/`: Ember & Bun (spec: `specs/burger-stack.md`). 3 clips, scrubbed by scroll, drawn on a canvas.
  - `site/coffee/`: Oat & Ember (spec: `specs/coffee-spiral-scroll.md`). Green-screen clip, chroma-keyed in WebGL, then a CSS 3D bag carousel.
  - `site/freight/`: KV Freight (spec: `specs/freight-services-hero.md`). One clip in a `<video>`, scrubbed by scroll.
  - `site/fibres/`: Ambrel Grid (spec: `specs/energy-fibres.md`). Canvas 2D fibres, no video.
- `source-media/`: the original AI files (1280×720, 24 fps, 5–6 s, from ElevenLabs Seedance 2.5 / Seedream 5 Pro) and the 2048×1152 stills (saved as JPG).
- `specs/`: the skill's original build briefs, plus `craft.md` and `media.md`.
- `skill/`: the whole cinematic-scroll skill, including `scrub.js`, the skill's own frame-accurate scrubber.

## How the scroll is wired now
The three film pages use `site/scrub.js`, a frame-cache scrubber based on `skill/assets/scrub.js`. It decodes every frame once in a worker (WebCodecs and mp4box), keeps the frames as JPEGs, and turns the ones near the scroll position into bitmaps. Nothing sets `video.currentTime` any more.

- `createFilm({ clips })` starts decoding. `film.at(clip, x)` returns the frame at x (0 to 1) of a clip, or `null` while nothing is ready (the pages then show their stills). `paint()` draws it.
- While scrolling, two neighbouring frames are blended. About a quarter of a second after the scroll stops, the picture settles on one sharp frame.
- Without WebCodecs (iOS before 16.4) the clip is played once, out of sight, and its frames are recorded. If that fails too, the stills stay.
- **Burger**: `s = scroll / (6·H)` (5.2·H up to 820 px wide). `film(s)` maps s to (clip, fraction). Clip A plays by the clock on load. Touch scrolling is eased with `1 − exp(−dt/120)`. Lenis eases the mouse wheel.
- **Coffee**: the frame is keyed in WebGL onto an offscreen canvas, then drawn into `#cv`. The darkening during the dive is painted on the canvas instead of using a CSS filter.
- **Freight**: the `<video>` is now a `<canvas>`. One eased scroll value drives the film, the strip and the cards.
- `H` is the height of the sticky stage, not `innerHeight`, so nothing should jump when a phone's address bar slides away.

**Clips**: encoded again from `source-media/` with the skill's settings (almost no keyframes, B-frames on), 15.2 MB down to 5.9 MB:
`ffmpeg -i in.mp4 -an -c:v libx264 -crf 22 -preset slow -pix_fmt yuv420p -movflags +faststart out.mp4`

**Vendored** in `site/vendor/`: mp4box 0.5.2 and Lenis 1.1.13, with their licences. The pages no longer load anything from unpkg.

## Tested
- Chromium at iPhone 14 and Pixel 7 screen sizes with touch, and WebKitGTK 2.52 (the engine family Safari uses). Both on a computer without a graphics chip.
- **Not tested on a real iPhone or Android phone.** Check there: the first 5 seconds of each page, a hard fling in both directions, the address bar sliding away, and Low Power Mode.

## Testing locally
Any web server works, for example `npx http-server site -p 8080` or `python3 -m http.server 8080 -d site`. Opening the files directly does not work, because the film is fetched. To try a phone on the same Wi-Fi, use HTTPS or a published link: phones only allow WebCodecs on secure pages, so plain `http://192.168…` tests the slower fallback.

## Notes
- The businesses are invented. The dashboard numbers on Ambrel Grid are sample data and labelled as such.
- Fonts load from Google Fonts. 
