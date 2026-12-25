# M9 S9 — Private image crops and selected ordinary ink

## Scope and authority

S9 adds visual source intake/review to the existing teacher-private Math assist
inspector. It does **not** turn on OCR, a model, a provider API, an image upload
endpoint, classroom capture, automatic sharing, or a new persistence channel.
The owner explicitly deferred provider/model/credential choices; ASSISTANCE_IMAGE
and ASSISTANCE_INK remain independently off by default, require CORE and EXACT,
and only the existing live admitted host workspace can expose the controls.
The opt-in frontend build gate still applies. The capability report advertises
image/ink only when the respective flags are active; language remains false.
No fixture adapter ships in the production bundle. No live student content,
benchmark, training or cost is authorized.

| Source | Acquisition and boundary |
|---|---|
| Existing classroom image | Deliberately select exactly one native image. The private image_source POST accepts a bounded exact object/version/versionNonce/file ID and tab scope. Authenticate live host before parsing; recheck after body and DB work; require exact undeleted canonical live native image reference before and after reading. Select only the matched existing room/lesson file bytes, not the lesson board, roster, other media, remote URL or private crop. Read-only, no cache, no binary logging, no new storage. Ordinary file limit stays 2 MiB. Missing/pending/moved/deleted/cross-room or unauthorized source fails closed. Existing displayed crop and flips are applied only if the stored oriented dimensions exactly match declared natural pixel dimensions; otherwise refuse rather than expose hidden edges. Board placement angle is not inferred: use the editor rotation. |
| Private local file | Deliberate browser file chooser, at most 5 MiB. No call to an attachment or inference endpoint, no data URL in application state, no browser upload. Only confirmed typed formula may later enter the private checker. |
| Selected ordinary pen ink | Exact selected set, at most 32 native freedraw elements, 16,384 total points; ids/revisions/nonces revalidated at acquisition and while editor lives. Copy only ordinary freedraw geometry and native color/style into a bounded private canvas with existing Excalidraw export factory. No frame/group/link/custom metadata, graph marks, highlighter/laser, files, surrounding text, other strokes or underlying shapes. No full board screenshot, camera, roster, or user-supplied URL. Mixed/ineligible selections ask teacher to reselect or type. |

The binary-source request is scoped to an already-authorized ordinary image,
not a route for reading someone else’s private crop. An owner could already
read that ordinary image through normal room access; there is no new private
asset in any server store for a second tab to fetch. Private pixels, crop
settings, redactions and visual readings exist only in volatile state of the
initiating tab. A selected source's local version and selection are checked
before/after async work and on ordinary board changes. Existing host/room/
session/Clear/End/connection gating unmounts the workspace on authority loss.
No cross-tab cache, object URL, web storage, archive, normal websocket,
autosave or ordinary PDF carries them. Native geometry and color are not
modified. A later separately confirmed S8 projection can share only an
ordinary checked formula/answer/graph/selected step, never image bytes or
private provenance. Visual lineage is local, not a model certification of
the source; S8 retains its own live-base and private checked-claim guards.

## Bounded decoding and review

- Accept one PNG, JPEG or WebP with matching magic/MIME, ≤5 MiB compressed
  (≤2 MiB existing room file), ≤8,000,000 decoded pixels and ≤8192 input side.
  Parse container lengths and header dimensions before native decoding.
  Validate PNG CRC/critical chunks, reject APNG controls, JPEG missing/trailing
  second image/MPF, WebP animation/multiple frame chunks and inconsistent
  canvas dimensions. Strip arbitrary compressed text, profiles, EXIF/XMP/
  APP/COM and nonpixel chunks before native decoding; preserve only pixel-
  critical chunks and bounded conventional color hints. Check actual decoder
  dimensions against inspected source; reject corrupt pixels or mismatches.
  Native browser decoder is actual bounded pixel decoder; no custom general
  JPEG/WebP entropy engine or image dependency.
- Parse bounded EXIF orientation and remove it before native decode; normalize
  all eight orientation transforms once into a ≤2048 longest-edge opaque
  canvas. One native decode and one selected-ink raster at a time per tab;
  cancelled work cannot publish late, eventual bitmaps close, byte buffers
  clear, canvases zero and release after use/lifecycle change. No persistent
  temp file/object URL in application code. Browser internals/GC are not a
  claim of secure physical erasure; app-owned buffers retire. Source untouched.
- Preview an inward-clipped crop, rotate in quarter-turns preserving crop/mask
  coordinates, cover up to 12 rectangular regions with opaque black pixels
  via drag or accessible numeric controls. Redactions composited before
  output; outward-round noninteger edges, never reduce coverage. No
  removable CSS-only redaction in prepared image. Explicit local-only
  destination checkbox. Re-encode PNG, retain only pixel-critical chunks
  (IHDR/IDAT/IEND, PLTE/tRNS if required); reject outputs above 5 MiB rather
  than silently compress away notation. Upon confirming, the normalized
  original is released; the final preview crop is needed only to review
  the reading and then released on accept/discard. An unattended visual crop expires after five minutes, rechecked on focus/visibility; unconfirmed reading and pixels retire.
- Teacher sees original **crop** beside a readable typeset draft; exact digits
  come from original lexemes, not floating values; ambiguous adjacent numeric
  tokens are not guessed. Plain fallback for unsupported notation, explicit
  reviewed editable single problem, confirm symbols before use. Provider-
  neutral proposal contract bounds original text, codepoint uncertainty
  spans, alternatives and clarification. Reject unknown fields (including
  confidence/verified); invalid/changed proposal never retains old
  confirmation. No model can send a checked claim. Actual production path
  says automatic image reading is not configured: manual typed fallback,
  no pretend reading. Future permitted model needs validated private
  transport, retention/data policy, model/provider, budget, separate
  evaluation/privacy approval.
- Only on explicit use of reviewed text is typed copy placed in existing
  private composer. S2 still prepares exact grammar reading; S3/S4 require
  teacher's separate operation/domain confirmation before computation/native
  plot. Unsupported mathematical family safely abstains. No automatic answer,
  graph, placement, smoothing, transcription-on-board or practice.

## Independent offline reference and acceptance

backend/tests/fixtures/assistance_s9_visual_corpus.json freezes 18 synthetic,
independently labeled visual scenarios: x/×, 1/l, 0/O, decimal/dot, minus versus
fraction bar, powers, roots, parentheses, subscripts, multiline systems,
handwritten-style exponent, skew, low contrast, crossed-out steps, multiple
problems, diagrams, printed directions, exact long decimal. Fixture harness
renders each crop with actual canvas pixels and uses the new bounded
normalization and metadata-free encoder. A **test-only digest lookup** supplies
deliberately scripted candidate packets; unknown digest fails. It is not a
recognizer or accuracy estimate and never ships. In-process private review
renderer receives packets only in isolated headless fixture. Corpus is frozen
prospective holdout for future approved OCR, not used in training/model
selection here.

Structural exact tree comparison with independent label (no solving or
numeric approximation): deliberately scripted proposals match 4/12 readable
labels and differ 8/12; 6 other structures request selection/clarification.
Checker consumes teacher-corrected labels separately: 11 supported checked
outcomes; √9 stays truthfully labeled 3 but existing S0/S3 bounded rational/
polynomial-family checker safely abstains with unsupported_family and no
claim. Refusal is not counted as mathematical accuracy and does not invent
a new family. Browser fixture measures **scripted automated correction time**
for 12 labels, not human teacher correction time. Real recognizer accuracy,
conditional math/graph fidelity on real recognition output, human correction
latency and provider cost are OWNER-DEFERRED. No physical classroom or
Linux-production acceptance claimed.

Actual suite e2e/r9-s9-visual-sources.mjs checks synthetic valid still files
(PNG/JPEG EXIF6/WebP EXIF8) and real two-frame APNG/WebP, malformed compressed
payload, oversized decoded header/source bytes and MIME mismatch; native
orientation, crop/redaction pixel evidence, destination and confirmation,
same-account second-tab and writer privacy, authorized board image with
hidden crop edges excluded, selected ordinary pen marquee across overlapping
ordinary colored rectangle with unrelated pen/image colors excluded,
actual local byte release/expiry, no private source logs/storage/WS/lesson/
ordinary attachments or PDF, stale source/reload/Clear/End and responsive bounds.
Real open phone-to-tablet and tablet-to-phone transitions are also checked.
Existing responsive portal remount may safely retire the private workspace/crop;
app-owned old canvas pixels must then be gone (detached, zero dimensions) and
the actual Math assist opener must permit a fresh source. No claim of preserving
private crops across a responsive remount. If the canvas remains mounted, its
exact dimensions must remain intact. The browser diagnostic observed safe
retirement in both directions; this behavior is now part of the normal gate.
Synthetic fixture raster PNGs/digests and exact tool receipts retained with
T7 transcript evidence; exact full local gate and crosswalk precede any
next batch. Production flags OFF, provider/model decision and fresh Linux
S4 runtime acceptance OPEN.


### Strict PNG pixel-stream guard (actual managed WebKit defect)

A CRC-valid PNG can still contain broken zlib pixels. Managed WebKit returned
the declared size and transparent pixels for invalid compressed input, and
both WebKit and Chromium accepted some wrong checksum/truncated/trailing or
oversized decoded streams. A successful native decode is not an integrity
check. Prior to native PNG decode, stream only structurally inspected IDAT
through built-in strict deflate validation with 4 KiB compressed pulls;
require actual zlib completion/checksum, exact scanline byte/row count for
declared color/depth/Adam7 layout, and filter bytes 0–4. Stop immediately on
excess expanded output or cancellation, clear received expanded chunks and
release reader without collecting a complete decompressed image. No dependency
or ordinary renderer added; existing 5 MiB/8MP source limits unchanged.
Browsers lacking this validator reject PNG with explicit safe JPEG/WebP/manual
fallback. Existing checked math, private source consent and privacy boundaries
remain intact.


### Ordinary native selection readiness

The actual optimized WebKit fixture once had no selected ink action because
the existing native drag did not produce a selected element. Independent
ordinary flags-off compiled observation reproduced a synthetic burst followed
by a pause: requested 200 × 90 marquee, actual rendered selection rectangle
only the first 20 × 9 step, with no selected IDs. Ten distinct trusted pointer
moves paced by actual animation frames rendered the full 200 × 90 marquee
and selected the expected pen before and after release (both trials);
no scene element/version changed. The exact rapid/pause/human timing receipts,
including the separate direct pixel-edge click red, are preserved. Normal
browser fixture now uses real rendered enclosure and visible native selected
properties, retains exact read-only IDs in development and strict actual
light/dark selected-pixel and exclusion checks in each engine. A genuinely
unselected source exposes neither review action nor crop/binary read. A second
enclosing gesture selects two ordinary strokes while their taller underlying
rectangle crosses both, but is not enclosed or copied. No native renderer or
assistance product behavior changed for this fixture diagnostic; unsupported
or absent native selections still fail closed.
