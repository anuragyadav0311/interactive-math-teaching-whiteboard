# S2 — bounded exact typed preparation

Decision record and scope: one local S2 batch on `ai-math-assistance`, based on
S1. The M8 graph grammar, numerical renderers, board authorizations, and
visual design are unchanged. The exact parser shares the existing graph
recursive-descent rules; it overrides the numeric leaf constructor, not the
ordinary renderer's binary64 path. It is not an equation solver, proof engine,
graph proposal validator, OCR engine, natural-language model or UI. S3 onward
remain separate sequential prompts.

## Contract

- All flags remain off by default. The independent S2 `ASSISTANCE_EXACT`
  gate, inert unless `ASSISTANCE_CORE` is also on, preserves S1's
  disconnected behavior where either is off. Both must be explicitly
  enabled to exercise the actual owner-private POST `interpret` path.
  No live config was changed. Only `typed`, synthetic/teacher-authored
  sources and explicit math intents are admitted. Source-object extraction,
  free-form word problems, images, ink, provider calls, verification,
  recheck and placement remain unavailable. Arbitrary assumptions require a
  clarification; units are preserved as metadata, not interpreted by S2.
- A real accepted operation returns an actual pending receipt, owner-scoped
  by the existing room ID, token version, initiating request and tab scope.
  Poll `status` or use `cancel` with those exact IDs. The worker receives
  only selected typed text, operation, variables, explicit real domain and
  non-secret limits, not bearer/room identity. On real preparation success,
  a `reading_ready` result contains the original exact source and explicit
  intent (no checked result/claim). Structural ambiguity returns
  `clarification_needed`; unsupported/budget refusals return `unsupported`,
  failure and timeout remain separate. Candidate expressions are internal
  data, never verified claims; no candidate/solver state is written to lesson,
 board, recovery, URLs, logs or durable files. Original text is kept only
  in the private expiring draft and transient child pipes. Private recheck
  and solver will reconstruct from original input—not parse candidate strings.
- Strict request body and private result cap 32 KiB, original 15-minute TTL
  and S1 bound of one pending draft per owner/room (also across tabs), up to
  eight records per owner/room and 128 instance-wide. Same IDs/content return
  the existing receipt; reused request IDs with changed source/intent are
  rejected. Fresh session ownership/admission/lifecycle authority is checked
  after body delivery and before committing a completion. Cancel, expiry,
  logout, room Clear/End/deletion, flag retirement and app shutdown retire
  actual work. No checked/placement path or automatic UI call.
- The generated TypeScript `ProposedReading.expressions` permits the 2,000
  character source limit (instead of 512) without widening graph/claim
  limits. The isolated authenticated typed client adapter checks response
  identity/source version/intent, body-only request, no-store and does not
  write anything to browser storage or ordinary board. No UI activation.

## Exact grammar and domain

Inspection: backend `graphs/grammar.py`, `parser.py`, `validate.py`,
`graph3d/validate.py`; frontend `graph/expr.ts`, `orientation.ts`;
73-case shared expression corpus. Old numeric AST for
`0.100000000000000000000001+0.2` contains float 0.1; its separate lexeme
does not repair that rounded AST. The new graph-parser numeric hook leaves
existing normal parsing unchanged and keeps actual lexemes as exact
`Fraction` leaves in the isolated path. Mapping folded lookalikes to their
original Unicode code-point positions preserves *every* token span, including
a superscript expansion and leading/trailing whitespace. Split a single
top-level equality, validate both nonempty sides, reject multiple/nested
equality, unsupported names, malformed notation and ambiguous products.
`-2^2=-4`, `2^-1=1/2`, `2^3^2=512`, `2/2/2=1/2`, decimals and scientific
lexemes stay exact. Explicit `y=f(x)`, `x=f(y)`, `z=f(x,y)` use declared
independent variables, not rewrites. Variable names are lowercase and
whitelisted; no implicit parameter defaults or interpretation of complex
domains. Real intervals/rectangles have original, exact rational bounds,
open/closed flags and strictly increasing endpoints. Non-rational bounds are
conservatively refused in this stage. Finite graph viewport/bounds/fit and
renderer consistency are S4 responsibilities.

Convert the validated tree using only typed SymPy Rational, Integer, Symbol
(real=True), Add, Mul, Pow, approved real vocabulary function constructors,
and known constants. No string-based evaluation/parsing or generated code.
SymPy can automatically simplify candidates: e.g. `(x-1)/(x-1)` has candidate
1 but the original denominator's nonzero restriction survives, with its own
source span. The original unsimplified input, variable/domain definitions and
constraints are independent of candidate construction. Denominator/negative
integer power nonzero, sqrt/noninteger positive powers nonnegative, negative
fractional powers and ln/log positive, asin/acos unit interval, tan cosine
nonzero. General variable exponents are conservatively restricted to known
strictly positive constant bases. S2 initially used the graph grammar's power-zero convention. S3 now
explicitly rejects a provable zero-to-zero power in the private path and
preserves a nonzero-base constraint for variable power-zero. Ordinary graph
semantics are unchanged. Preparation conditions alone do not establish a
result; S3 independently checks its supported families against original data
(see [S3 checked algebra](assistance-checked-s3.md)).
Algebra outside the bounded vocabulary must abstain.

| Budget | Actual default policy |
| --- | --- |
| Raw question / plot | 2,000 Unicode points / stricter 512 or configured lower graph cap; plot numeral magnitude also bounded by existing graph policy without rounding source values |
| Grammar | 128 total nodes including domain bounds; both nesting and actual AST depth 16, 32 digits per numeral inclusive of scientific-exponent digits |
| Magnitude / cost | Scientific exponent magnitude <=64; exact exponent magnitude <=32 and rational denominator <=32; conservatively bounded 128 expanded terms (multinomial/product upper bound); 1,024-bit exact intermediate numerator/denominator (stricter than S0 proposal). Reject before expensive numeric powers. |
| Queue | 1 child running, <=3 waiting (4 in flight global); 4s absolute wall includes waiting, recheck cancellation on 50ms poll and before start/commit; no backlog or automatic retries |
| CPU / memory | hard 2s CPU; Linux hard 512 MiB address-space limit. macOS does not enforce RLIMIT_AS/RSS on this toolchain (attempts reject); supervisor monitors only its child RSS every 50ms via proc_pidinfo and kills excess; this is **sampled**, not a hard peak bound on Mac. Linux is the supported production path. |
| Child output / handles | 32 KiB input/output pipe limit, child checks before emit, parent stops read at cap+1 and kills/reaps; core dumps and file writes disabled; fd limit 64. |

## Process isolation and packaging

Use a fresh interpreter with isolation mode and bytecode writes disabled, cwd
`/`, minimal fixed environment (no service credentials/config) and only
dedicated stdin/out and discarded stderr. The child installs controls before
reading any job data or importing SymPy. Native Mac sandbox denies socket
connections/network, process fork/exec and file writes, and restricts file
data to needed runtime libraries and enumerated graph/worker source files.
Linux requires Landlock ABI >=3 and libseccomp2; file data restricted to
trusted runtime libraries and enumerated source files, no arbitrary project
DB or private home files, kernel seccomp denies network, child creation/exec,
cross-process/escape handles and io_uring. Missing/unsupported native
isolation fails closed (no fallback to unsandboxed compute). Local trusted
bootstrap uses only the installed Python runtime and isolation code before
controls; untrusted input is never executed. Native Mac deprecated sandbox
API is for development verification; failure is a typed private error, not
a disabled security gate. No Python VM/container or OS privilege required
for the browser. Production Compose defaults both flags off and bounds the
aggregate API container to 2 GiB (configurable separately); worker's hard
512 MiB RLIMIT_AS protects its own memory, single concurrency bounds the
worker contribution. Container memory is an initial safety ceiling, not a
measured production participant-capacity guarantee. Multiple API workers
would multiply the in-process queue and must not be enabled without new
capacity/lifecycle design. CPU, wall and queue are separate limits;
abnormal exit/cancel kills and reaps the exact recorded child. No developer
device, private classroom, actual production database or network contacted by
the worker.

Dependencies: exact SymPy 1.14.0, mpmath 1.3.0. Universal wheel/sdist SHA256
pins from [SymPy PyPI](https://pypi.org/project/sympy/1.14.0/) and
[mpmath PyPI](https://pypi.org/project/mpmath/1.3.0/). No unrelated upgrades.
Both use BSD notices; exact distributed notices and SymPy authors preserved
under `backend/docs/licenses/` (original package-provided license files also
remain in installed wheels). Required system libseccomp library available
in the existing disposable Python 3.12 slim image; unsupported native
runtime fails closed. Do not install or deploy an OS policy, provider or
secret until separately approved.

## Verification crosswalk

- Real red before implementation: rounded legacy parser numeric AST for a
  >binary64-precision decimal; S2 exact regression failed before module
  creation. S2 targeted regression tests cover preserved original token
  spans, Unicode, decimal and unary/power associativity, unknown grammar,
  equality/domain/order and both Cartesian orientations, kernel-enforced
  isolation using only synthetic loopback TCP/Unix socket and fake DB file,
  hard CPU/wall/cancellation/memory/oversized output, exact worker recovery,
  bounded queue, real private owner/status/cancel and default-off.
- Disposable Linux arm64 Python 3.12 container: network none, 512 MiB memory,
  1 CPU, 32 pids, capabilities dropped, no-new-privileges, only source/tests
  and pinned wheel mounts. Verified hard memory denial without allocating
  a larger buffer and zero TCP/UDS connections. Mac worker timeout control
  using actual `floor(exp(exp(30)))` finished in 2.314s with timeout;
  next normal preparation 0.335s. Mac memory guardian uses simulated
  over-threshold sample to avoid allocating excessive host memory.
- Headless real local host/peer classroom, two actual expensive typed requests:
  native pen→peer freedraw while job pending 245ms, real participant
  reload/rejoin recovered drawn ink while second job pending 519ms.
  Both expensive outcomes timed out; subsequent exact typed prepare
  succeeded. Peer, lesson and populated log canaries absent; no page errors.
  These timings are a local synthetic responsiveness witness, not production
  load/capacity or native Safari/trackpad measurements.
- Full exact-commit ordinary regression receipts and transcript record the
  final verification, including any interrupted/non-green attempt. S2 does
  not certify mathematical claims, enable provider/AI features in a live
  classroom, push M9, change main or claim hosted/device acceptance.
