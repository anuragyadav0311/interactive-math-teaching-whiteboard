# graph3d-eval — M8.2 renderer comparison prototype

A throwaway harness that runs **the same test suite against two renderers** so the
3D renderer decision in [`docs/adr/008-3d-renderer.md`](../../docs/adr/008-3d-renderer.md)
rests on measurements rather than preference.

- `three` — Three.js directly (`three@0.162.0`).
- `mathbox` — MathBox 2.3.2-rc1 on top of the same three build.

**This directory is not part of the production build.** Nothing here is imported by
`frontend/`, `backend/` or `e2e/`. `frontend/package.json` is untouched by M8.2.

---

## Why three is pinned to 0.162.0

MathBox's `threestrap` dependency imports `WebGL1Renderer`, which Three.js removed in
r164. Declaring `mathbox` beside `three@0.187` does not merely fail at runtime — it
breaks Vite's dependency pre-bundling for code that never imports MathBox. So the
harness pins the *shared* three to the newest version MathBox can build against, and
both candidates render on it. That is a fair comparison: MathBox gets the newest three
it supports, not an artificially old one.

Measured: `WebGL1Renderer` is present in 0.160 and 0.162, absent in 0.164 and 0.187.

---

## Run it from a clean checkout

Requires Node 20+ and a local Chrome (the probe drives it over CDP).

```sh
cd prototypes/graph3d-eval
npm install
npm run dev            # http://localhost:5179
```

Then, in a second shell:

```sh
# full suite, one candidate at a time
node probe.mjs "http://localhost:5179/?candidate=three"   /tmp/m82-three.json   --screenshot /tmp/m82-three.png
node probe.mjs "http://localhost:5179/?candidate=mathbox" /tmp/m82-mathbox.json --screenshot /tmp/m82-mathbox.png
```

`probe.mjs` launches its own headless Chrome, waits for `window.__probe.done === true`,
writes `{ url, probe, consoleErrors, pageErrors }` and captures a screenshot through
CDP `Page.captureScreenshot` *after* the probe finishes — a `--screenshot` flag under a
virtual-time budget captures the canvas before the WebGL frame lands.

If Chrome is not at the default macOS path:

```sh
CHROME_PATH=/path/to/chrome node probe.mjs …
```

Useful flags: `--width`, `--height`, `--wait-ms`, `--screenshot`.

Single scenario, for the evidence screenshots:

```
http://localhost:5179/?candidate=three&only=paraboloid
```

Valid ids: `paraboloid`, `trig`, `saddle`, `helix`, `plane-cut`, `singular`, `multi`.

`npm run build` produces a bundle-size measurement per candidate chunk
(`three` / `mathbox` / `vendor` are split in `vite.config.ts` so the numbers are
attributable).

---

## What the suite checks

One list of checks, written against the `Renderer3D` interface in
[`shared/types.ts`](shared/types.ts), so neither candidate can be measured on easier
work. Both adapters implement the same interface; anything a candidate cannot do is
reported as unsupported with a reason rather than silently skipped.

| Section | Checks |
| --- | --- |
| scenarios | seven scenes — paraboloid, `sin·cos`, saddle, parametric helix + point, plane cutting a surface, a singular surface, multiple objects — each measured for triangle count, geometry time, upload time, first frame, ink coverage, and PNG size |
| interaction | orbit keeps radius, pan moves the target, zoom changes distance, reset restores the default, four named views (top/front/side/isometric), resize (first vs steady state), camera state serialises and a pushed state takes effect |
| picking | 300 sample rays: hit/miss counts, hit-point error against the true surface, per-ray latency, curve pick, point pick, and empty-background pick must return nothing |
| annotations | laser is transient; screen strokes keep their pixels while the mathematics moves out from under them; world strokes keep their surface parameters and are re-projected — verified by re-picking the stroke's new screen position |
| export | capture at scale 1/2/3 (dimensions, bytes, elapsed, ink), plus the PDF composite path |
| contextLoss | force `WEBGL_lose_context`, then restore, and check the frame comes back |
| cleanup | `dispose()` removes the canvas and its listeners |
| perf | initial render, 60 orbit frames, 60 zoom frames, resolution sweep 32→192, one to three surfaces, heap growth across 12 rebuilds |

Frame timing flushes the GPU pipeline with a 1-pixel `readPixels`: `render()` returns
after command submission, and `gl.finish()` is a no-op in Chrome, so an unflushed
measurement reports submit time and calls it a frame.

---

## Layout

```
shared/types.ts        Renderer3D interface, camera/SceneSpec types, defaults
shared/expr3d.ts       bridge to the project's real parser (frontend/src/graph/expr.ts)
shared/geometry.ts     surface / curve / point / plane geometry, triangle counts
shared/scenarios.ts    the seven scenes, as Graph3D spec + built geometry
shared/annotate.ts     annotation model: laser, screen strokes, world strokes
src/threeRenderer.ts   Three.js adapter
src/mathboxRenderer.ts MathBox adapter
src/main.ts            the suite
src/smoke.ts           MathBox frame-sequence experiment (see below)
probe.mjs              dependency-free headless Chrome runner
```

`shared/expr3d.ts` imports the **production** parser through Vite's `fs.allow`, so the
prototype proves the real parser can feed a 3D renderer. Neither renderer ever sees a
user string; both receive positions and indices.

---

## Caveats that matter when reading the numbers

- **WebGL runs on SwiftShader** (software rasterisation) in headless Chrome. Absolute
  frame times are a lower bound for real hardware and are *not* transferable. The
  comparison between candidates is valid because both run on the same rasteriser.
- **MathBox `firstFrameMs` is not comparable to Three.js `firstFrameMs`.** MathBox needs
  a warm-up sequence before its attributes converge, so the adapter runs 8 warm-up
  frames in `setScene` and reports that cost separately as `metrics.warmupMs`. Compare
  MathBox `uploadMs + warmupMs` against Three.js `uploadMs + firstFrameMs`.
- **`memory.growthBytes` is `performance.memory.usedJSHeapSize`** — coarse, sampled, and
  it excludes GPU memory. It is a smoke signal, not a leak proof.
- **The paraboloid clips at the top of the frame** in both candidates. That is the
  harness's fixed camera, not a renderer defect; a production camera fits the scene's
  z-range. It is left as-is so both candidates are framed identically.
- **MathBox picking is reported unsupported**, and the reason is in
  `mathboxRenderer.ts`: its drawables are not `THREE.Mesh` with our metadata, so
  `Raycaster` finds nothing and a picker would have to read MathBox's data buffers —
  code we would write, identical for any candidate.
- **MathBox does not recover from WebGL context loss** (ink 223 against 124 544 after
  restore). Three.js does, once the clear colour is re-applied.

---

## `src/smoke.ts`

A separate page (`smoke.html`) that renders the same scene under different MathBox
frame orders, to find which sequence actually reaches the canvas. It is what
established the required order:

```
context.update() → context.render() → renderer.render(scene, camera) → context.post()
```

Kept because the finding is not obvious from MathBox's README and the next person to
touch that adapter will need it.
