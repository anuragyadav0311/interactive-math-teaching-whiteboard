# Provisional InkPlot logo: E · Two Lines

Baseline: `727418e2b4b2668918ba85d0da30455b2335986f`. The owner selected **E · Two Lines** as the provisional badge. The two rounded trajectories from the selected concept cross once and end with one upper-right dot. They share a bold white stroke on the existing violet plate; the small-size drawing has no shading, filters, fonts or linked assets. The existing InkPlot name and wordmark are unchanged.

The 354-byte `frontend/src/assets/inkplot-mark.svg` remains the sole shipped mark, shared by the public and classroom brand links and the content-hashed website favicon. The previous pen-and-plot design remains recoverable at `e2cb944627a897ec891667e43be52da62fa4334f:frontend/src/assets/inkplot-mark.svg`; it is not bundled as a second choice. No header dimensions, link destinations or names, page metadata, policy or PageBackdrop files changed. The backdrop still matches `711f538` exactly.

## Evidence

- The updated browser check failed against the previous asset as intended: no visible upper-left arm at 16 px. With E, real Chromium and Playwright WebKit each passed all nine checkpoints against the FastAPI-served production bundle. At 16/20/32 px the raster checks cover arms, the central crossing and the exposed terminal dot cap, while preserving violet space and rounded transparent corners.
- Home at 390 and 1440 px in both themes; classroom in both themes; warm reload with enforced CSP; keyboard navigation through the unchanged Home/Dashboard brand links; first-party titles and shared hashed favicon; correct SVG content type and ETag 304. Matched synthetic before/after captures preserve the actual browser size for the logo and headers.
- Frontend: 1,894/1,894 tests; lint passed with 86 existing warnings; typed production build passed. Scoped visual detector returned no findings. The same favicon check remains called by the production E2E suite; its surrounding, unchanged workflows were not rerun for the logo-only change. No publish, exact hosted verification, physical Safari, or final branding sign-off is claimed.
