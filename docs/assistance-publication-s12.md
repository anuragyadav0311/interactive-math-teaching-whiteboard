# S12 — question-only student worksheet and private teacher key

Practice remains an explicitly opt-in, owner-only, same-tab private workflow.
There is no new room endpoint, upload, storage, participant delivery, email,
public link, integration with ordinary board export, or provider call.

## Data boundaries

The existing verified practice snapshot is the private source. A complete
`ready` set of exactly five or ten verified items is required for the student
path. Pending, edited, partial, cancelled, expired, or malformed data cannot
be published as a complete worksheet. Stable ordinal numbers are derived
from the checked ordered slots, not from private item identifiers. The
student projection contains only those numbers and question lines rebuilt
from the supported structured mathematical expressions and operation. It
never copies model/author prose, seed, keys, assumptions from the result,
claims, checked steps, private source, IDs, metadata, or previews. Explicit
parameter exercises reproduce each concrete equation and k value, not its
root/discriminant answer. S11 has no generated graphs; this worksheet does
not add a graph that could reveal held-back roots or points. No in-class
reveal action is offered: these practice items have no S8 placement ticket,
and cannot bypass existing teacher-confirmed placement authorization.

The student-only preview does not mount the teacher review/answer-bearing
DOM, even hidden. It receives the separate projection, and displays numbered
questions, workspace lines, name/date placeholders and explicit local PDF
export. Back returns to the private teacher review. The PDF file name is
fixed, with no room, identity, seed or object identifier. The existing
explicit teacher review export action remains, produces a clearly labelled
private teacher key, includes matching question numbers, verified exact
answers/conditions/assumptions and selected checked steps, along with
similarity/difficulty review fields and the private seed. A partial teacher
review retains its exact slot numbers and explicit NOT VERIFIED status,
never an old or guessed key. Checked steps can be included or omitted per
question. Regenerate/edit keeps stable slot order; export is disabled while
editing or while an independent check is pending.

A same-tab volatile mutation receipt also gates both projections: merely
closing/reopening the dialog or observing an unchanged old ready snapshot
cannot clear a genuinely uncertain edit/regeneration result. The exact
idempotent request can be retried; an authoritative matching mutation result
or a changed revision proves settlement. A metadata-only per-item
revision/status fence rejects a reordered stale status response. The
pending receipt, current revision metadata and deadline/session state are
not persisted in browser storage, and are retired with the owning session.
No private answer/key data is included in that metadata fence. Distinct,
discarded and new sets reset step selection; same-set regeneration retains
valid teacher choices.

## Local print rendering

Both outputs use an explicit local download and the existing bounded PDF
writer; no remote URL or PDF metadata carrying question/answer material.
A4 pages use repeated headings/page numbers, high-contrast white paper and
readable native ASCII text, with high-DPI local raster for math glyphs the
writer's Helvetica/WinAnsi encoding cannot represent. This avoids replacing
math by question marks. Questions and keys wrap losslessly, full content
moves to a new page when possible, longer sections explicitly continue under
the same number, and question-only worksheets have ruled work space. Line
wrapping prefers spaces and mathematical operator boundaries without
discarding mathematical characters. Empty trailing spacing cannot create a
new page by itself; the five short synthetic equations fit one A4 page. A
bounded 40-page cap refuses excessive output rather than truncating. The
renderer requires no web font service. The fallback uses local system fonts
and the existing PDF base font. Output is never auto-shared; the teacher
can inspect and share the downloaded student file separately. Blob URLs
are scoped to the explicit local download and revoked.

The existing account and same-tab job generation checks remain. A reactive
external wall-clock/session snapshot (with timer, focus and visibility
subscription cleanup) prevents stale private DOM mounting after deadline or
session retirement. Asynchronous export rechecks the live mount/session,
absolute deadline and, for student output, the exact current projected
preview before each page and immediately before download. Closing/back,
account change and expiry abort an unfinished export; an already explicitly
downloaded file cannot be un-downloaded, which is why an action is required.
An approved live practice job remains independent of normal End; the same
owning tab can reopen it read-only from saved boards while its permission
and absolute TTL still hold.

## Focused verification before the final gate

The actual synthetic Chromium publication fixture passed 28 assertions:
held/lost mutation receipt recovery, five short and ten long rational
questions, unique held-back solution canary absent from student DOM,
accessibility, extracted text, raw PDF and metadata and visible in the
teacher key, real 120-DPI PDF raster inspection, repeated headings, stable
numbering, teacher step-selection byte independence, automatic ordinary End
and peer event, byte-identical same-tab read-only saved lesson reopen,
cross-tab sign-out and a different account denied the old private review.
The actual integrated Chromium workflow passed 18 assertions: typed and
cropped/manual correction, independent checked result/graph rechecks,
explicit graph and answer placement, actual peer receipt/durable ordinary
save/restart/export, browser back/room change, held request cancellation,
controlled wall-clock expiry, and ordinary drawing during independently
checked practice generation. The native worker crash/recovery, capability
matrix and resource samples are independently verified by the S12 backend
test. These focused runs are not the full milestone release gate.

## Release boundaries

No real language/vision provider, model, credential, live inference,
provider token/cost/accuracy claim or production activation. Supported native
exact math and manual image/ink correction remain provider-independent.
Linux native isolation and physical classroom acceptance are separate gates.
S13 final audit/release closure must consider these open requirements; this
feature does not merge, push, or deploy anything.
