# M8.S9 repair 09 — PDF equation fidelity

Scope: S9-06 on local baseline `eb547265f2ca986a4644fc9899d619eae2c60bf2`; the [first audit](m8-s9-final-acceptance.md) and [independent Ultra audit](m8-s9-ultra-audit.md) observed faulty fixture output, not a reproduced signed-in product exporter bug. No frontend, backend, PDF renderer, authentication, workspace, or backdrop source changed.

## Before and after

The old fidelity runner opened Home, then called the normal export module on synthetic lesson data. Home intentionally loads neither classroom KaTeX styling nor its font faces. The grader looked only for a minimum amount of green equation ink, so two painted copies passed. The rerun on the old entry point rendered the same equation twice: a superscript representation and a second flattened line. The new raster check, applied to those exact old PDFs, rejected both: **2** distinct Euler baselines alone (17,776 qualifying pixels) and **2** over the graph (3,984). I visually inspected the raster, including the extra flattened row.

The same deterministic fixture now executes inside a real, authenticated classroom with a saved test equation; it uses the application's normal lazy route, styles and fonts, not a test copy of the CSS. Its DOM has exactly one semantic KaTeX MathML layer containing the original TeX source, clipped from paint but not hidden from assistive technology; exactly one laid-out HTML layer marked decorative for assistive technology; and a loaded KaTeX font. No MathML was removed or toggled by the harness.

The new PDF raster grader counts distinct rows through the isolated terminal zero of the uniquely colored test Euler identity. It accounts for the superscript and avoids a font-specific snapshot or extracting nonexistent PDF text. It rejects a missing identity as well as the second visibly painted baseline. This is a regression for the specific duplication mode, not general-purpose OCR or a proof about every expression/font combination.

- Standalone classroom fixture: **1** baseline alone (10,875 qualifying pixels) and **1** over the opaque graph (2,462). The pre-existing color checks still prove the overlay is painted above the graph. Board PDF remains three pages; current view, board page 2, overlap and equation-alone each remain one page. The existing image, 2D/3D and annotation tests remain intact.
- The built FastAPI browser gate also exports through **Board menu → Export board… → Export PDF** in a real room. It checks the MathLive-key equation persisted separately from the Euler identity, the styled accessible classroom DOM, and the actual downloaded PDF's visible math. The header, valid file and prior production CSP checks are still required.
- The C4 evidence script consumes the same corrected fixture as the development check. Historical C4 and S9 report evidence stays unchanged. Both hosted Chromium jobs use the known-good Ubuntu image for Poppler; the production job adds the Poppler prerequisite for its new raster check.

Screenshots and PDFs use only disposable test data and stay on T7 scratch, not in git. Existing signed-in PDF rendering is preserved.

## Gates on the final local source

Mac Apple Silicon, macOS 27.2.1, Chrome 159.0.8154.108, Node 26.7.0, Poppler 26.11.0, and isolated SQLite rooms on T7 Shield:

| Command | Result |
| --- | --- |
| `M8_E2E_ONLY=pdf-fidelity node e2e/run.mjs` | **13/13**; normalized Euler line counts, graph overpaint, native ink, 2D/3D constructions and annotations, pagination, original-input immutability and scope footers. |
| `node e2e/s8-production.mjs` | **29 PASS groups**, exit 0; actual classroom download showed a black MathLive 7 and exactly one green Euler identity (689 qualifying pixels) over the 2D graph, with a rendered 3D scene and native ink. The page was also inspected visually. |
| `M8_E2E_ONLY=q3-durability node e2e/run.mjs` | **10/10**; restored image renders for both roles and the real PDF contains it (zero missing images; 230,400 matching raster pixels). |
| `cd frontend && npm test && ./node_modules/.bin/tsc -b --pretty false && npm run lint` | **1,884/1,884** tests; type-check and lint exit 0, with the pre-existing warnings. |

No hosted CI run or actual Safari/physical trackpad verification was performed for this patch. The earlier exact-SHA CI does not cover the revised gates. The full development browser matrix was not rerun; the two relevant dev suites and the complete built Chromium gate were.
