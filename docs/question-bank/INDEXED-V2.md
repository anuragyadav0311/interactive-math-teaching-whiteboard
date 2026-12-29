# Versioned reviewed question library: indexed v2

The existing v1 catalogue, compiler input and SHA pin remain exactly 544
questions / 73 topics / 15 source works. This optional exact corpus contains
876 verified records / 122 topics / 19 actual source works in v2:
544 unchanged record objects plus the previous 64 independently reviewed
exercise parts (43 Jiří Lebl, 21 Matthew Boelkins) and 114 additional
independently reviewed Jiří Lebl exercise parts, plus 68 checked authored
parts from Lebl wave equations and Jeffrey Robert Chasnov vector calculus
and numerical methods, plus 86 from three newly reviewed distinct source
editions (Levin, Active Calculus Multivariable and Schultz). This is not the entire
853-unit pending source inventory, a claim all textbooks were ingested, or
a generated-question count. Raw pending material is never served.

## Reviewed corpus and exact evidence

- Base exact reviewed catalogue SHA
  `c3688f8a50482491ab3b71133ef3a6e19eed4acd696f3cead165d4d72a6886ac`.
- New independently verified review input
  `indexed-v2-review-64.json`, SHA
  `547332180f570208eb4a392e0ee69b3e84ab3a62d3685f9a4688391b0508f65f`.
- Exact compiled extension `reviewed-author-64.json`, SHA
  `8ad8c96c6b50db01c00580722f37bb4f7c5e0ef160d0e8e17ba464819d23d590`.
- Previous two-pack manifest revision
  `e5fa89d1cf90f86a76bc77a1ee6de674288fb4c19f416063cb732e389b2da932`.
- All previous 544 record objects, 73 topics and 15 source metadata rows
  individually unchanged. Previous full merged review 608 records, zero equivalent
  duplicates, exact merged review SHA
  `08b6bdb18af778c9b75d4cf658e0034d1ed3e38ed43f3b8bc45ecf2a3fc90dbe`.
- Independent second compiler: 64 incorrect answer mutations plus three
  source/locator controls refused, exact source receipt bindings. Structural
  difficulty additions: Easy11, Standard37, Challenge16; not empirical student
  calibration.
- The source data from *Notes on Diffy Qs* 6.12 by Jiří Lebl, and
  *Active Calculus Single Variable* second edition 2025 by Matthew Boelkins,
  is licensed CC BY-SA 4.0, including adapted questions and checked keys;
  exact original locators and attribution retained. See the two prior
  independently checked review receipts and author source manifests.
  No protected commercial textbook bank, generated variant or unreviewed
  author correction is included.

`build_next_indexed_pack.py` prepares new standalone review and compiled
candidate files with exclusive creation. The exact author source review
receipts are pinned in the compiler. For review, `stage_pack.py` verifies
combined source and excludes any equivalent duplicate. The runtime manifest
is updated deliberately and separately, never automatically by the curator.

## Third independently certified source pack (114 parts)

- Exact new compiled `reviewed-engineering-114.json`:
  132,487 bytes, SHA-256
  `cf174a96c86795e694b5cb756ab98c18b033167bbcb2b8827100f73c3666a736`.
- Previous three-pack manifest revision
  `6bc768e3bf9d37033a5b5c88fab6dfaa8a99b7b6c242464a095b30592631c189`.
  Both previous pack bytes were unmodified. 722 unique complete exercise
  fingerprints, IDs and exact source-part locators across the sealed index.
- 114 new original author parts from 87 distinct printed exercise units,
  including 43 supplied author key parts independently checked. 15 Easy,
  69 Standard, 30 Challenge; structural, not empirical student calibration.
  At that stage: 165 Easy, 346 Standard, 211 Challenge, across 97 topics and 16 works.
- Added 89 engineering, 17 calculus and 8 linear-algebra parts. Third-pack branch
  counts: calculus148, algebra61, linear algebra219, statistics53,
  proofs/discrete24, engineering217. Fifteen coherent new topics span matrix
  exponential/IVP, matrix powers, Taylor/radius/reindex, convolution,
  Volterra/Green kernels, impulses and beam deflection, Fourier parity and
  boundary values, heat/separation, harmonic disk and Poisson problems.
- Seven independent original proof scripts and exact pinned source excerpts
  are reproducible offline in `engineering-author-114/`. Certificates
  verify Jordan expansions, derivatives/initial values, recurrence, analytic
  series and ratio limits, Laplace products/residuals, impulse jumps, beam
  support/continuity, exact Fourier projection, separation and disk harmonic
  and boundary identities. All 114 wrong-answer controls were refused.
  Replay the exact seven prior receipts (byte-identical) with
  `python docs/question-bank/build_engineering_author_pack.py --replay --out /new/regular/path.json`.
  The original independent receipt is not mutated when display notation is
  normalized. The compiler pins every proof receipt and original source
  excerpt; unknown candidates/keys are refused, not blindly trusted.
- All source parts originate from official *Notes on Diffy Qs* 6.12,
  author source commit27b9e725d757eb61dccb38dcb7e1a3cbe7250799, CC BY-SA4.0.
  The bounded fixture includes 99 exercise units with exact original raw
  prompts and supplied keys when present; only independently checked 87
  source units supply this pack. Held sketches/proofs and already active
  exact source parts are not promoted. The combined odd/even Exercise 4.4.6
  is a distinct complete authored task from prior even-only Exercise 4.2.4;
  its partial even-half overlap is explicitly disclosed in teacher review.
  Heat Exercise 4.6.11(a) remains unchanged while distinct b,c are new.
- There are still no directly licensed Z-transform problem sets in this
  corpus, nor comprehensive engineering statistics, PDE, optimization or
  numerical-methods coverage. This is a bounded, genuinely retrievable
  source corpus, not all of mathematics or all 16 books.

## Index and deployment boundaries

`ASSISTANCE_QUESTION_BANK_INDEXED=1` is an additional explicit capability on
the existing core/exact/checked/practice/question-bank flags. It is **off by
default**; no snapshot or migration of the user/account DB. The legacy
question bank endpoint and original-variant generator remain available.
No system installs, hosted model calls, teacher/student materials or external
fetches are necessary. Do not enable in production merely because local or
hosted CI passes; local synthetic preview activation is a separate decision.

The offline reviewed-pack engine is shared with the backend. The existing
docs CLI remains an offline wrapper. The checked-in manifest pins each
compiled file and byte count, with no raw staging or user-controlled path.
When the optional indexed route is first used, a worker thread prepares a
single process-private temporary SQLite from the pinned pack files. Only
after integrity, FK, unique source-locator/id/fingerprint, source/topic usage,
revision and content checks is a read-only immutable descriptor retained.
Generated database hash is streamed once, validated before serving; subsequent
opens check exact immutable file identity and metadata and use query-only,
trusted-schema-off connections. Temporary copied packs are removed after
verification; the existing authoritative tracked source files are not changed.
There is no binary DB in source control. A failure is explicit 503; no silent
downgrade to v1, stale data or generated variants. The per-process temporary DB
is bounded by 512 MB, and source packs by manifest caps (100 packs / 2 MB
each, up to 3,000 records each, total 100,000 rows / 2,000 topics / 1,000
sources). These are maximum software bounds, not real verified content or
large-scale performance claims. Future worker deployments should account for
the index footprint per process; if needed prebuild and verify an immutable
operator deployment artifact under a separate release design.

## Exact v2 wire contract

All paths remain owner-only in the existing private practice route group
`/rooms/{room}/assistance/v1/question-bank/v2`:

- GET root: schema version 2, manifest revision, total count/source/topic
  counts, six branch counts, bounded page limits. No answer or matching list.
- GET `/topics`: revision, optional branch, strict keyset after cursor,
  limit 1–100. Only topic metadata and tier counts.
- GET `/sources`: revision, strict keyset cursor, limit 1–100. Only verified
  source metadata and branch counts.
- GET `/matching`: revision, optional exact topic, strict keyset cursor,
  limit 1–128. Only stored question ID, topic and answer-free literal
  expressions. No question key, teacher text, PPT, board, student data.
- POST root: exact schema_version=2, revision, topic, tier, count 1–10 and
  at most 256 distinct reviewed exclusion IDs. Every known ID is resolved
  against the exact immutable index; unknown IDs, invalid scope/cursor,
  duplicate or unknown request keys fail closed. The response includes exact
  revision/topic/tier, requested and eligible count, bounded checked question
  records with topic/tier membership and source attribution, private keys.
  Older revisions explicitly return 409, never mixed packs.

Fresh current room ownership, membership, saved-lesson lifecycle and token
version are checked before and after each worker operation; any changed flag
or identity discards the result before JSON response. Same no-store headers
and private endpoints as v1. Students, writers, unrelated accounts and
unauthenticated users never receive even answer-free metadata.

## Teacher UI and local-only matching

The same practice dialog selects indexed v2 only if explicit capability is
present. Initial open requests compact branch counts and bounded topic
metadata, never every question or matching token. Source metadata loads only
when the teacher expands the source library. Ordinary direct selection does
not require the full matching catalogue. Strict version-aware decoders check
all metadata totals, ascending cursors, response count, exact topic/tier,
unique IDs and exclusions, checked answer bounds and reviewed source link
policy. Source display and student/teacher PDF attribution remain unchanged.

If the teacher explicitly chooses to review local text/PPT examples, the
browser reads the PPT locally using the existing bounded parser, streams the
answer-free matching pages one at a time, matches literal formulas in memory,
and only applies exclusions after complete successful scan. It can cancel;
no partial exclusion is applied. Only selected reviewed IDs later cross the
private retrieval API. The teacher excerpt and PPT bytes are never uploaded,
and neither a hidden notes part nor external relationship is fetched. The
existing 256-exclusion safety boundary is explicit; if reached, the teacher
can clear prior history or use a narrower selection. No silent truncation.

## Fourth independently certified source pack (68 parts)

The exact additional data artifact `reviewed-engineering-68.json` is 89,011
bytes, SHA-256 `9252d9981150058b754dc82c34b22ec27b03a7050da084e89eeab9ffe459d072`.
Its four-pack manifest revision is
`51f6420cc35794715530fb5a4533d4f622eb8bac28b17395eba734774098b464`.
All original 544 + 64 + 114 record objects and pack bytes remain individually
identical. The whole indexed optional corpus has **790** separately verified
stored exercise parts, **111** topics, **16** actual source works. The legacy
v1 endpoint still provides only 544 exact records, and the indexed flag
still defaults off. Of the new 68 parts, 23 are exact Jiří Lebl exercises and
45 are exact Jeffrey Robert Chasnov exercises (22 vector calculus and 23
numerical methods) from 49 actual numbered source units. All source books
already exist in the catalogue; no artificial new book count. 56 authored
key parts were independently confirmed, and all 68 independent wrong-key
controls refused; 10 Easy, 41 Standard and 17 Challenge, structural rather
than empirically calibrated tiers. Resulting totals: Easy175, Standard387,
Challenge228. Branch counts: engineering285, calculus148, algebra61, linear
algebra219, statistics53, proofs/discrete24.

Fourteen coherent new engineering topics cover finite/fixed string modes;
Fourier vibrating strings; d'Alembert reflections/piecewise snapshots;
conservative fields and gradients; flux/divergence; Green/Stokes; singular
sources/vortices; root-method convergence; roots of unity; computational
cost/sums; numerical matrix iteration; nonlinear systems; quadrature/error;
and cubic splines. The original authored subpart contexts remain standalone,
including data needed for the secant proof, reflected samples, piecewise
wave solutions, exact cubic spline matrix and plot-ready function, and
singular-domain scope. Where an original exercise states an identity to prove,
the question retains that premise and the private key gives the checked proof.
No generated variant is counted. No exact prior source unit overlap, repeated
structured tasks or repeated normalized complete question text. Related
source subparts that investigate different requested methods/targets remain
explicitly distinct. Prior source coverage and raw pending inventory remain
bounded; this is not all questions from these books or complete mathematics.

The independently checked receipt inputs and 49-unit exact licensed excerpt
fixture are in [engineering-author-68](engineering-author-68/README.md).
Run `python docs/question-bank/build_engineering_wave_vector_numerical_pack.py --replay --out /new/regular/path.json`
to recompute all three exact original receipts offline and regenerate the
compiled artifact byte-for-byte. This pack is mixed licensed data: Lebl
CC BY-SA 4.0 International and Chasnov CC BY 3.0 Hong Kong, identified by
source ID and source/worksheet attribution. No protected textbook copying,
whole PDFs, external provider, deployed service, or automated activation.

## Verification requirements

Focused role/API, read-only seal tamper, stale/cross-topic cursor, full exact
790 retrieval and second-set exclusions, source/answer-free page equivalence
including all 111 topic x 3 tiers, wrong-source/wrong-key controls; client
strict decoding, session revocation and cancellation; real compiled browser
both v2 and v1/off modes, actual teacher/student and narrow UI, actual student
and private review PDF content and rights. Full SQLite/PostgreSQL, frontend
and ordinary hosted CI before considering source ready. This document records
design and exact candidate source only; final run receipts must distinguish
completed checks from outstanding acceptance. Model/OCR/physical Windows
acceptance and broader raw/source curation remain independently deferred.


## Fifth distinct authored source pack (86 eligible parts)

See [distinct-author-review](distinct-author-review/README.md) and its
[separate edition-specific data licenses](distinct-author-review/LICENSES.md).
The new 110,418-byte compiled artifact `reviewed-distinct-author-86.json`, SHA
`68d050295994904e268dedf60a70f1084ea28b2ecbcdbc56fcb065a639d8fbba`,
retains 49 authored Levin tasks, 30 independently checked *Active Calculus
Multivariable* tasks, and 7 direct Rostock Z-transform tasks. Six verified
but diagram-dependent author parts remain inactive rather than rendered as
something other than the original circuit exercise. Source fixture and all
92 independent review receipts are digest-pinned and replayable. All earlier
790 records/4 packs and unchanged v1 544 records are exactly preserved.
Current optional indexed total **876** / **122** topics / **19** source
works, by branch calculus178, algebra61, linear219, statistics53,
proofs/discrete73, engineering292; difficulty Easy200, Standard433,
Challenge243. No AI generation required for retrieval. Exactly pinned
new manifest SHA `871c404a403d768635a330baf6950c6a2499aaa734e0e01bccdca1d14dbfd922`.
All six branch filters and zero-count tiers remain accurate; teacher source
metadata includes exact third edition, official second edition or immutable
Rostock commit, not blanket URL permissions. Student and teacher printable
citations distinguish adapted CC BY-SA4 and translated CC BY4 from previous
CC BY3 HK source. The private key does not enter the student worksheet or
matching index. Default-off and no deployment.


## Production configuration and operator rollback

Both question bank runtime flags default to `0` in `.env.example` and
`docker-compose.prod.yml`. `VITE_INKPLOT_ASSISTANCE_UI=1` is a **build**
argument for the compiled bundle; rebuild the backend image to change it.
The runtime flags `ASSISTANCE_CORE`, `ASSISTANCE_EXACT`, `ASSISTANCE_CHECKED`,
`ASSISTANCE_PRACTICE`, `ASSISTANCE_QUESTION_BANK` and
`ASSISTANCE_QUESTION_BANK_INDEXED` must all be `1` for indexed retrieval.
A single indexed flag grants no access. Changing runtime flags requires
recreating the backend container with the updated environment, not simply
restarting its old process. No new frontend build is needed for runtime-only
changes. The question library never enables a hosted/local provider.

Keep the backend private temporary directory writable and sized for sealed
index compilation (capped at 512,000,000 bytes per process, plus the bounded input
packs). The image contains the code-pinned manifest and exact source packs.
Every byte length, digest, source permission and database seal is validated
before the requested revision may serve data. On failure the v2 endpoint
returns an explicit `503 QUESTION_BANK_UNAVAILABLE`; the operator log
`indexed_question_bank_unavailable` carries only the expected revision and
phase (`initialize`, `seal`, or `query`). No other revision is substituted.

The operator can explicitly roll back by recreating the backend with
`ASSISTANCE_QUESTION_BANK_INDEXED=0` and keeping the legacy bank and its
prerequisites enabled. Old v2 pages and selections are refused; the private
results and export controls are retired when stale access is detected. Reopen
the library to negotiate capabilities and retrieve the unchanged 544-item v1
revision. Never reinterpret a stale v2 cursor as a v1 request. The current
reviewed manifest has 876 questions, 19 sources and 122 topics, but derive
future expectations from the new reviewed manifest.

## Public source attribution projection (M9 P09)

The client now verifies the exact reviewed title, author, edition, rights and
source URL before accepting or exporting a stored exercise. The generated
metadata contains only the public bibliography plus structured license,
edition/version and translation status. It never contains questions, keys,
teacher examples or private database data. Original generated variants keep
their guide private, but a claimed guide/curriculum revision must be current
before either student or teacher publication.

After any separately reviewed source-pack change and corresponding reviewed
runtime revision update, regenerate the metadata from the verified pinned
manifest and pack byte hashes:

```sh
python3 docs/question-bank/compile_public_sources.py --write
python3 docs/question-bank/compile_public_sources.py
```

The second command checks the generated bytes exactly. The compiler rejects
unrecognized rights, conflicting editions, unexpected paths/hashes/counts,
or changed source URL identity. A genuinely new license or translation
requires explicit source review and compiler mapping, not a heuristic or
silent omission. This metadata step does not import exercises or activate
the bank.
