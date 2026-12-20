# M8.S9 repair 02 — warm production reload

This addresses the blank page found during [graph-history verification](m8-s9-repair-01-graph-history.md). It does not widen CSP or address independent Board-menu, mathematics, PDF fixture, branding, or owner acceptance work.

## What was wrong

Chromium could open the built app cold, then display an empty page on normal reload. FastAPI's static file response genuinely returned HTTP 304 (Not Modified). Starlette omits Content-Type on that response: the generic hardening middleware, seeing no HTML type, added the API's restrictive policy. Chromium merged that header into the cached app document, then correctly refused to load the app's own scripts and styles under the resulting policy. The new HTTP regression reproduced the mismatch before the fix.

## Fix and boundary

Attach the existing frontend CSP to a 304 at the point the static mount knows which file actually matched. Only an actual HTML file (including the already-approved app shell fallback) gets that policy. The middleware still uses its original defaults elsewhere. The application policy's directives and origins, API and documentation policies, route matching, allowed methods, asset handling, and other security headers are unchanged. This is not a blanket path-based exception; an unknown path, a missing asset, or a JSON response does not become an HTML document. No persistent cache setting or credential changed.


## Acceptance evidence

| Required check | Local result |
| --- | --- |
| Actual browser reload with cache enabled, not a simulated or cold-only load | The complete FastAPI production bundle gate (`node e2e/s8-production.mjs`) passed 14/14. Headless Chromium observed network 304s for Home, a signed-in live classroom and a direct invitation. All three kept exactly the policy from the document response and rendered the expected heading or classroom state with no CSP violations. |
| API/asset classification and response semantics | All 25 tests in `backend/tests/test_security_hardening.py` passed. Conditional GET and HEAD of static or dynamic frontend shell paths return empty 304s, the original validator and the original exact CSP. JSON misses and unknown paths still use the strict API policy. Existing and revalidated JS assets keep it too. |
| Preserve the prior repair | In the same production run, two independently authenticated browsers exercised last-graph Delete → Undo → Redo → Undo, checked the exact stored edited mark and successfully reloaded across both backend restarts with normal caching. Removed that test's temporary cold-navigation workaround. |

Hosted CI for this change is pending publication. Protected backdrop unchanged. The release remains NO-GO until the other known findings and owner/native Safari acceptance are resolved; Chromium is not evidence for physical Safari/trackpad use.

Full SQLite backend suite (\`.venv/bin/python -m pytest -q -p no:cacheprovider\`): **1,307 passed, 18 skipped** (PostgreSQL-only), exit 0. No local PostgreSQL or Docker run was needed for this header-only repair.
