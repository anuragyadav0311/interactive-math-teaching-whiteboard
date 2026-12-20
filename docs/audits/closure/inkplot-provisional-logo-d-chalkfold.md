# Provisional InkPlot logo: D · Chalkfold

The owner chose **D · Chalkfold** as the provisional replacement for
**E · Two Lines**. The 436-byte original vector joins a lowercase i and
uppercase P into a single white silhouette, separates the i dot, and cuts four
square apertures into the P bowl. Those details remain recognizable down to
a 16 px favicon. It uses the existing violet tile and InkPlot wordmark.

One asset continues to supply the public and classroom marks and the
content-hashed website favicon. No brand link names or destinations, component
dimensions, page titles or metadata, CSP rules, or backdrop changed. E is
still recoverable at
`7f1edc5ded86086ee10887046fa2b66ce11ff7cd:frontend/src/assets/inkplot-mark.svg`;
it is not bundled as a second production mark.

## Verification

- Against E, the new raster check fails because its left-side detached i dot
  is absent at 16 px. Against D, Chromium and managed Playwright WebKit each
  pass all 10 named checks against the FastAPI-served production build. The
  tests distinguish the i dot, open notch, connected base, P shoulder, bowl,
  divider and all four cutouts at 16, 20 and 32 px. Rounded corners stay
  transparent and the original violet plate remains visible.
- Home and the signed-in classroom at 390 and 1440 px in both themes;
  responsive headers, unchanged accessible brand links, keyboard Home and
  Dashboard navigation, warm reload, SVG content type/ETag 304 and product
  document metadata. The favicon regression remains part of the full
  production browser harness; only its relevant brand flow was rerun here.
- Typed build and 1,896/1,896 frontend tests passed; lint completed with the
  existing warnings; the scoped design detector reported no findings.
  The before/after comparison uses synthetic rooms and actual browser
  captures.

This stage did not publish, rewrite history, change the accepted backdrop,
or claim final brand approval, physical Safari acceptance or hosted CI.
