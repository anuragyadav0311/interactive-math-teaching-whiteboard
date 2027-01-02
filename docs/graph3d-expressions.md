# 3D expressions, limits and validation (M8.3)

A `scene-3d` card stores expressions, not triangles. This document is the contract
for those expressions: what a teacher may type, what the server refuses, and where
every number comes from.

It is the companion to `docs/m8-1-3d-data-contract.md` (what a scene *is*) and
`docs/adr/008-3d-renderer.md` (what draws it). This one is only about the
mathematics.

---

## 1. One grammar with a variable set for each object type

There is **one** parser — `frontend/src/graph/expr.ts` and its Python mirror
`backend/app/graphs/parser.py`. M8.3 did not add a second one; it taught the
existing one which names count as coordinates.

| Object kind | Variables in scope | Written as |
| --- | --- | --- |
| `surface` | `x`, `y` | `z = f(x, y)` |
| `implicit-surface` | `x`, `y`, `z` | `x^2 + y^2 + z^2 = 1` |
| `plane` | `x`, `y` | `z = ax + by + c` |
| `curve` | `t` | `x(t), y(t), z(t)` — three expressions |
| `point` | *(none)* | `(x, y, z)` — three expressions, each constant |
| 2D `cartesian-function-2d` | `x` | `y = f(x)`, unchanged since M7 |

A name that is not in the table's set for that kind is `UNDECLARED_PARAMETER`, even
if it is a variable of another kind. That is deliberate: `t` inside a surface is
almost always a mistake, and a surface that silently varied along a `t` nobody
declared would be worse than an error.

**The 2D default is unchanged.** `parseExpression(raw)` still parses against `['x']`
and produces byte-identical S-expressions, so every stored M7 graph parses exactly
as it did. `backend/tests/fixtures/expression-corpus.json` was not touched by this
batch; that is the proof rather than the claim.

### Reserved names

A parameter may not take the name of a variable *in scope for the scene*, a
constant, or a function.

The scope is per scene, not global: `y` is still a legal parameter name in a 2D
graph, and still legal in a 3D scene whose only object is a curve. Reserving every
name the application knows about would have rejected stored lessons that validated
last week, which is not a trade this batch was willing to make.

---

## 2. What may be typed

The Surface and Plane fields show `z =` beside the input. Enter either
`x^2 + y^2` or the full surface equation `z = x^2 + y^2`. InkPlot stores the
right-hand expression in the scene. The input represents a single height for
each `(x, y)`. A plane uses an affine expression such as `z = 2*x - y + 1`.

Choose **Implicit surface** or the **Sphere** example to enter an equation in
`x`, `y`, and `z`, with one `=` between its two sides. For example, use
`x^2 + y^2 + z^2 = 9` and set the sampling bounds to `-4` through `4` on all three
axes under **Domain and range** to draw a sphere of radius 3. A new implicit
scene uses Auto view. The object's sampling box controls where the mesh exists.

InkPlot samples the difference between the equation's two sides and triangulates
sign changes within the 3D box. The mesh is approximate. Use **Sampling quality**
to adjust the resolution from 8 to 40 samples per axis. Tight bounds can cut off
the surface. Thin features and zeros where the difference touches zero without
changing sign can be missed, and undefined or discontinuous cells may be left open.
The equation, bounds, resolution, and style are saved with the scene and used
to rebuild the mesh for classmates and PDF export.

### Operators

`+` `-` `*` `/` `^`

Precedence, loosest first: `+ -`, then `* /`, then unary `+ -`, then `^`. `^` is
right-associative and binds tighter than unary minus, so `-x^2` is `-(x^2)` and
`2^3^2` is `2^(3^2)`.

### Implicit multiplication

Allowed between a number and a name, a number and a parenthesis, a name and a
parenthesis, and two parenthesised groups: `2x`, `3(x+1)`, `x(x+1)`, `(x+1)(x-1)`.

**Refused between two names**: `x y` and `xy` are `AMBIGUOUS_IMPLICIT_MULTIPLICATION`
and `UNDECLARED_PARAMETER` respectively. Two names in a row is at least as likely to
be a typo as a product, and a silent `x*y` would plot a surface the teacher did not
ask for.

### Functions

One argument, always parenthesised. `log` is base 10 and `ln` is natural — the
school convention, and deliberately not what several JavaScript libraries do.

`sin` `cos` `tan` `asin` `acos` `atan` `sqrt` `abs` `ln` `log` `exp` `floor` `ceil`

### Constants

`pi`, `e`.

### Lookalikes

Characters pasted from Word or an equation editor are folded to ASCII before
tokenising: `−` `–` `—` `×` `·` `⋅` `÷` `⁄` `π` `²` `³` and two kinds of space. So
`2x − 3` and `πr²` parse. Anything else outside ASCII is `UNEXPECTED_CHARACTER`.

### Not allowed, by construction

No variables beyond the set above, no assignment, no comparison, no `%`, no
factorial, no indexing, no strings, no attribute access, no calls to anything that
is not in the function table. The grammar is a whitelist: a name that is not
enumerated does not exist.

---

## 3. Undefined values

An expression that cannot produce a number at a point produces **no geometry
there**, never a zero and never an exception.

| Case | Value | What is drawn |
| --- | --- | --- |
| `sqrt(-1)` | `NaN` | nothing at that point |
| `ln(0)`, `log(0)` | `-Infinity` | nothing |
| `1/0` | `Infinity` | nothing |
| `0/0` | `NaN` | nothing |
| `(-8)^(1/3)` | `NaN` | nothing |
| `exp(1000)` | `Infinity` | nothing |
| `x` outside a function's domain | `NaN` | nothing |

The sampler checks the safe expression tree over each surface cell and parametric
interval. A cell that may contain a pole or an undefined span never contributes
triangles across it. Bounded subdivision can find narrow valid regions between grid
points. Every coordinate of a parametric curve receives the same check.

Mathematical domains, the visible range and camera pose are independent. Three.js
clips continuous geometry to the visible box. Expression-derived coordinates beyond
±1e9 are outside the drawing range and have their own status. Uncertain geometry
can be omitted at the work or resolution limit, which the card reports.

The validators reject a surface or curve when shared conservative arithmetic proves
its domain empty. An inconclusive expression remains admissible. A card whose sampler
finds no drawable samples reports that outcome. Fixed points have no sampling
problem and are evaluated directly.

Plane expressions must be structurally affine in x and y. Safe parameter-only
functions are valid in their coefficients, including horizontal constant planes.
The editor can convert a historical nonlinear plane to a surface while preserving
its expression and domain. The stored plane remains available for repair and is
omitted from the render until repaired.

---

## 4. Limits

The server is authoritative. The client mirrors these numbers so the editor fails
fast with the same message, but a deployment that lowers a limit wins.

### Expression shape — shared with 2D

| Limit | Value | Why |
| --- | --- | --- |
| `maxExpressionChars` | 512 | one line a teacher can read; also bounds tokenising |
| `maxAstNodes` | 256 | bounds evaluation cost per sample |
| `maxAstDepth` | 32 | refused *during* parsing, so `((((…))))` never builds a deep tree |
| `maxParameters` | 8 | more than a slider panel can show |
| `maxParameterMagnitude` | 1e6 | a parameter outside this makes every surface a spike |
| `maxNumericLiteral` | 1e12 | beyond this a literal is a typo, not a value |

These are the 2D values, imported rather than restated. A second set would be the
first step to a second grammar.

### Scene composition

| Limit | Value | Why |
| --- | --- | --- |
| `maxObjectsPerScene` | 8 | one card, one lesson moment |
| `maxSurfacesPerScene` | 3 | each surface is a full grid; see the geometry ceilings |
| `maxTotalVertices` | 100 000 | **binds first.** Three surfaces at 192² is 110 592 and is refused; three at 128² is 49 152 and passes |
| `maxTotalTriangles` | 200 000 | matches the M8.1 architecture document; not reachable through grids at the vertex ceiling, so it is defence in depth for a future non-grid kind |

The vertex ceiling is the one that matters and it is set so it can actually fire.
A ceiling that no valid scene could reach would be dead code pretending to be a
defence — an earlier draft used 200 000, which three surfaces at 192² (110 592) do
not breach, and it was wrong for exactly that reason.

### Sampling

| Limit | Value | Why |
| --- | --- | --- |
| `minResolution` | 8 | below this a paraboloid is a tent |
| `maxResolution` | 192 | 36 864 vertices per surface; measured at the edge of the 16.7 ms frame budget on software rasterisation |
| `defaultResolution` | 64 | 4 096 vertices, ~8 ms, the sensible default for a new card |
| `minCurveSamples` | 8 | a curve needs a beginning and an end |
| `maxCurveSamples` | 2 000 | a curve is 1D, so it can afford to be dense |

### Coordinates

| Limit | Value | Why |
| --- | --- | --- |
| `maxAbsCoordinate` | 1e6 | beyond this a pick returns a number nobody can use and depth precision is meaningless |
| `minRangeWidth` | 1e-6 | a zero-width range has no geometry |
| `maxRangeWidth` | 2e6 | same as the 2D domain width |

### Evaluation budget

Each scene build shares one counter across surfaces, curves, points, planes and
cross-sections. A build is limited to 2,000,000 expression evaluations, 300,000 AST
interval inspections, 100,000 vertices and 200,000 triangles. Adaptive paths and
cells stop at eight subdivision levels. Slider previews use half resolution and the
committed value restores full resolution. Camera changes reuse the existing geometry.

The server performs structural checks and conservative proofs. Its diagnostic probes
remain available for inspecting expressions and are separate from save-time acceptance.

### Transport

| Limit | Value | Why |
| --- | --- | --- |
| `GRAPH3D_EVENT_MAX_BYTES` | 64 000 | three surfaces at 192² with parameters is ~1.5 KB of JSON; this is ample and far below the 2 MB frame budget |
| `GRAPH3D_UPDATE_BURST` / `RATE` | 20 / 10 per s | a parameter drag, same budget as 2D |
| `GRAPH3D_VALIDATE_ATTEMPTS` | 60 per 60 s | validation is cheap but it is still a CPU path |

Both are **enforced**, not merely declared: `validate_scene_event` in
`backend/app/graph3d/events.py` checks the rate, then the size, then the structure,
and returns `RATE_LIMITED` / `PAYLOAD_TOO_LARGE` as ordinary `GraphError`s so a
router can map them without a second code path. Size is measured on the canonical
JSON form, so two clients sending the same scene with different key order are judged
the same.

The order is the point: an over-budget caller is refused for the budget even when
the payload is also oversized, so a request cannot spend a token on a check that
fails for a different reason. A test asserts exactly that.

Camera drags are **not** on this budget: the camera is per-client and never touches
the stored spec.

---

## 5. Why this cannot execute code

There is no `eval`, no `exec`, no `compile`, no `new Function`, no template-generated
source, no dynamic import and no `getattr` in the math path. That is not a promise;
three tests fail if it stops being true:

- `backend/tests/test_scene3d_purity.py` walks the **AST** of every math module and
  refuses a call to `eval`/`exec`/`compile`/`__import__`/`getattr`, an import of
  `importlib`/`subprocess`/`pickle`/`marshal`/`ctypes`, and an import of any renderer.
- `frontend/src/graph3d/purity.test.ts` does the same over the TypeScript sources,
  and additionally asserts that `graph3d/` imports neither Three.js nor MathBox.
- `backend/tests/test_scene3d_specs.py` submits `__import__('os').system(...)`,
  `open('/etc/passwd')`, `x.__class__`, `lambda: 1` and `exec('1')` as surface
  expressions and asserts each is refused by the grammar.

The parser produces a tree of tuples (`("bin", "+", ("var", "x"), ("num", 1))`) and
the evaluator is a `switch` over the node kinds it can produce. There is no path from
an expression to a Python or JavaScript object that is not a float.

The CSP would refuse `eval` at runtime anyway. This is about the code not depending
on that.

---

## 6. The differential contract

Two implementations of one grammar only stay honest if a single set of inputs has to
produce a single set of outputs.

| Fixture | Cases | Read by |
| --- | --- | --- |
| `expression-corpus.json` | 63 | the **2D** contract — untouched by M8.3 |
| `scene3d-corpus.json` | 61 parse + 47 numeric + 6 generated | both suites; curated by hand, plus the excessive-expression cases |
| `scene3d-fuzz.json` | 160 generated | both suites, from a fixed seed |

The **generated** cases cover the limits that cannot be written as literals: a
600-character expression, a 511-character one with 511 nodes, and a 33-deep nest.
The fixture says *how* to build each one (`repeat` or `nest`) so both suites
construct the identical input from one rule instead of two copies.

The fuzz fixture is generated by `backend/tests/fixtures/_generate_scene3d_fuzz.py`
and committed, because a fuzz test that invents its own inputs in one language is
two unrelated tests. Values are compared at a relative tolerance of 1e-12: that is
the line between a real divergence and a last-bit difference between `libm` and V8.

It found one on its first run: `Math.pow(NaN, 0)` is `1` in JavaScript and was `NaN`
in Python, so `(0.2 + NaN)^0` disagreed between the validator and the renderer. The
Python side now follows ECMA-262.

### Where the two runtimes disagree, and what was done

| Expression | JavaScript | Python `math` | Both now return |
| --- | --- | --- | --- |
| `ln(0)`, `log(0)` | `-Infinity` | raises | `-Infinity` |
| `exp(1000)` | `Infinity` | raises | `Infinity` |
| `floor(Infinity)` | `Infinity` | raises | `Infinity` |
| `1/0` | `Infinity` | raises | `Infinity` |
| `0^-1` | `Infinity` | raises | `Infinity` |
| `NaN^0` | `1` | `1` (after the fix) | `1` |
| `(-8)^(1/3)` | `NaN` | complex | `NaN` |

Every row is a case in the corpus, so none of them can regress silently.

---

## 7. What M8.3 did not do, and M8.4 has since done

Kept as written for M8.3, with the outcome noted, because the batch boundary is part
of the record.

- ~~No endpoint, no storage, no broadcast.~~ **Done in M8.4.** A `scene-3d` lives in
  the same `graphs` list as a 2D graph, dispatched by kind in
  `validate_graph_collection`, so placement, revisions, conflicts, undo and the
  socket envelope all work without a second implementation.
- ~~No renderer integration.~~ **Done in M8.4.** `graph3d/threeScene.ts` is now the
  single file that imports Three.js — the purity test asserts *exactly one* importer
  rather than none, which is the sharper claim.
- ~~No UI.~~ **Done in M8.5.** `components/Graph3D/Graph3DEditor.tsx` edits every
  object kind, the visible range, the axes, the parameters and the display style,
  with per-field errors and a live preview. A new scene is now authored rather than
  seeded with a canned paraboloid.
- **`resolution` is still per-surface and unexposed.** Whether a teacher may change it
  remains a product question from M8.1; the validator enforces the range either way.

---

## 8. Domain, range and viewport are three different things

The single most confusing thing about a 3D graph is which number controls what, so
the three are named here and nowhere else:

| Concept | Where it lives | What it controls | Changing it… |
| --- | --- | --- | --- |
| **Mathematical domain** | `object.domain` (surface, plane) or `object.tRange` (curve) | the interval the function is *defined and sampled* on | changes the mathematics: `sqrt(x)` on `[-2,2]` is half a surface |
| **Visible range** | `definition.range` | how far the axes, grid and ticks extend | changes the workspace, not the function — a surface can end inside it or run past it |
| **Camera** | component state, per client | where you are looking from and how close | changes nothing mathematical at all |

The rule that follows from the table: **zooming and panning move the camera only.**
They never write to `domain`, `tRange` or `range`, and a test asserts that editing a
range leaves the camera untouched for the same reason in reverse. This is why
`resolution` is a *domain* setting and not a zoom level: it is how finely the
mathematics is sampled, and it must not change when a teacher scrolls.

## 9. The editor

`Graph3DEditor` is one dialog for create and edit, and it owns a draft — the board is
updated by the caller on save, so cancelling leaves no trace. Three properties are
worth stating because they are easy to lose:

- **Errors are attached to fields**, using the server's own codes and messages from
  `validateScene`. A teacher typing `sin(x` gets the error under that input, not a
  summary at the bottom of the form.
- **The preview is the same component the card uses.** There is no preview-mode
  renderer, so what the editor shows and what the board shows cannot diverge.
- **Every edit preserves identity.** The operations in `graph3d/editorModel.ts` return
  a new scene and never touch `id` or `meta`, which is what makes "changing a
  parameter must update the graph without recreating its identity" a testable
  property rather than a promise. `editorModel.test.ts` asserts it for parameters,
  expressions, ranges, styles and sampling.

Parameter sliders live **on the card**, not in the dialog, because a slider is a
teaching gesture: drag it during a lesson and the surface moves. A drag previews
without a revision bump and commits on release, so a 200-frame drag is one write, not
two hundred.

## 10. Where the code lives

| Concern | File |
| --- | --- |
| Grammar, tokens, precedence | `frontend/src/graph/expr.ts`, `backend/app/graphs/parser.py` |
| Whitelists, constants, variable sets | `backend/app/graphs/grammar.py`, `frontend/src/graph/expr.ts` |
| 3D limits | `frontend/src/graph3d/limits.ts`, `backend/app/core/limits.py` |
| Scene contract (client) | `frontend/src/graph3d/spec.ts` — types plus `validateScene` |
| Ingress: rate and payload size | `backend/app/graph3d/events.py` |
| Editor operations (pure) | `frontend/src/graph3d/editorModel.ts` |
| Editor dialog | `frontend/src/components/Graph3D/Graph3DEditor.tsx` |
| Camera maths | `frontend/src/graph3d/camera.ts` |
| Geometry (renderer-free) | `frontend/src/graph3d/evaluate.ts` |
| Server evaluator and probe | `backend/app/graph3d/evaluate.py`, `backend/app/graph3d/geometry.py` |
| Scene contract | `backend/app/graph3d/schemas.py` |
| Scene validation | `backend/app/graph3d/validate.py` |

## 11. Solids of revolution

Math tools can sweep a planar parametric curve in `z=0` from its lower to
upper `t` bound. The profile must be monotone in `x`; folds and non-planar
curves are not supported. Around the x-axis each cross-section is a disk
with radius `|y|`. Around the y-axis, a radius `r` can come from both
`x=−r` and `x=r`. The solid covers the union of the two height intervals
between the curve and `y=0`: overlapping heights count once and opposite
heights occupy opposite sides of zero. A one-sided profile away from the
axis leaves its central hole open.

The display reports ordinary **geometric** volume. The numerical helper’s
signed result follows the direction of x and changes sign if the
parameter bounds are reversed. The construction UI requires ascending
bounds. A zero-volume profile has no filled mesh. The measured solid
uses bounded refinement and independent sample grids; if its volume
doesn’t settle, InkPlot shows no numeric estimate or mesh, and asks the
teacher to narrow the interval or simplify the profile. Finite values
outside the drawing range are not called undefined. See
[the independent repair](audits/closure/m8-s9-repair-06-revolution.md).

## 12. Reading the volume between two surfaces

The Math tools readout gives both the nonnegative geometric volume and the
signed integral of the first height minus the second. A negative signed
answer says the second surface is higher on average in the samples; it
does not by itself say the surfaces cross. Positive and negative sampled
height differences can cancel in the signed result without lowering the
geometric volume. Samples alone do not identify or prove an intersection,
tangency, or exact coincidence. A partial result covers only defined
samples, and an unresolved result does not show an estimated volume. See
[the surface-order repair](audits/closure/m8-s9-repair-08-surface-order.md).
