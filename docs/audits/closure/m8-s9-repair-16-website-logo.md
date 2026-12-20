# InkPlot website logo

Baseline: `a965645a40adc46b4a93478c0a245d7a5ffe6529`. The owner asked for an original website mark without changing the InkPlot name.

## Design and integration

- A fountain-pen nib finishes a rising mathematical curve above two axes. The white ink, quieter lavender axes, and purple plate use the established InkPlot palette. The inking stroke and nib were checked at 16 px and thickened before final acceptance checks; no text, font, gradient, filter, animation or external source is embedded.
- The original 512-byte source is `frontend/src/assets/inkplot-mark.svg`. The public header and classroom use the same decorative image via `BrandMark`, and the HTML declares that same asset as the website's favicon at any size. Vite gives every production reference the same content-hashed URL, replacing the 9,522-byte legacy favicon without duplicate mark files. The website application-name metadata is InkPlot; this does not introduce a PWA or change the branded page titles.
- The display wordmark, brand link destinations, and accessible labels are unchanged. Keyboard focus has a visible ring; the decorative image does not add a second announcement. The existing header footprint, page layouts, auth controls, and pinned PageBackdrop from `711f538` are unchanged.

## Verification

- Real Chromium and Playwright WebKit against the FastAPI-served production bundle: home at 390 and 1440 px in both themes, the signed-in classroom in both themes, direct and warm document navigation, and keyboard Home/Dashboard links. Normal favicon ETag revalidation returns 304, and the same-origin SVG renders at 16, 20 and 32 px with visible nib and ink in separate parts of the image. The pre-rendered product routes retain their individual titles. The existing response CSP remains in force, with no new violation or changes to source policy.
- The same favicon assertion runs inside the existing `node e2e/s8-production.mjs` workflow against its built Home route, not in a separate hosted job. The full local workflow exited 0 with 65 PASS checkpoints and 15 pointer/pixel CHECK cases. No hosted run or publishing was attempted.
- Frontend: 1,894/1,894 tests, TypeScript, and lint with 86 unchanged warnings. The scoped design detector reported no findings. Both themes and responsive header sizes have matched synthetic before/after screenshots; the comparison bundle also includes an exact-size preview board. No physical Safari/device or owner visual sign-off is claimed.
