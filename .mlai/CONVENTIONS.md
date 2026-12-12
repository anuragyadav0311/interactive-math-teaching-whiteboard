# Conventions

## Guards (added after a mistake repeated)
- Every link added to the site must point to a page that exists in the build.
- Fix overflow, clipped text, overlap and low contrast that the browser check reports before calling UI work done.
- Before calling UI work done, render it in the browser at 390px and 1280px and check overflow, clipped text, overlap and contrast.
- The product's on-screen name is "Mathematics Classroom" (`frontend/index.html`, `SiteHeader`), unchanged since `7587158`. "InkPlot" is the ML AI Code project title, not a product name: never rename the app to satisfy a smoke check that asserts "InkPlot".

## Design system (M8.R3)
- `frontend/src/App.css` `:root` holds the whole scale: `--text-2xs`…`--text-xl`, `--space-1`…`--space-6`, `--radius-*`, `--shadow-card|panel|popover`, `--control-*`, `--ease-out`, `--dur-fast|base|slow`. Add a component style out of these; do not invent a size, gap, radius or duration.
- `--focus-ring` is defined in **both** themes (light accent, `#a5b4fc` in dark). Never hardcode `#4f46e5` in a focus rule; `a11y.test.ts` asserts the token in each theme.
- Icons come from `frontend/src/components/ui/Icon.tsx` only — one 24px grid, stroke 1.75. Never use `⠿`, `✕`, `⚠`, `+`, `−` or `↶` as a control glyph; `themeCoverage.test.ts` fails if they reappear.
- Menus (`components/ui/IconMenu.tsx`) and help popovers (`components/ui/HelpTip.tsx`) stay **mounted while closed** (`hidden`), so an action or explanation is still reachable by its accessible name — the browser suites check permissions and editor copy that way. Accessible names on card controls are part of the contract: keep them when restyling.

