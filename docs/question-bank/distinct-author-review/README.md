# Three distinct source editions: reviewed source data, 86 eligible parts

**Data license and attribution.** These are separate source-backed worksheet
data, not AI-generated templates or an import of protected textbooks. The
source/answer review fixture retains exact bounded authored excerpts and their
applicable license notice. It does not contain full books, third-party exercise
inventories, user content or any executed source code. All source rights are
edition-specific; see [LICENSES.md](LICENSES.md). The reusable data rows derived
from the two CC BY-SA sources are distributed under CC BY-SA 4.0, separately
from the CC BY 4.0 material, regardless of the application code license.

| Actual exact source | Reviewed parts | Accepted | Source exercise units | Author-key comparison |
|---|---:|---:|---:|---:|
| Oscar Levin, *Discrete Mathematics: An Open Introduction*, exact third edition (2019) | 49 | 49 | 24 | 49 |
| Nicholas Long, Mitchel T. Keller and Steven Schlicker, *Active Calculus Multivariable*, published second edition (Aug 2026) | 30 | 30 | 9 | No supplied key; 30 independent derived solutions |
| Frank Schultz (main author), Robert Hauser and credited colleagues, University of Rostock, *Continuous- and Discrete-Time Signals and Systems – A Tutorial Featuring Computational Examples*, v0.6 (2025) | 13 | 7 | 5 reviewed, 4 accepted | 13 reviewed, 7 accepted |
| Total | 92 | 86 | 38 reviewed, 37 accepted | 62 reviewed, 56 accepted |

Exactly six Schultz subparts remain inactive: all five of exercise
`94A7A6D9E9` require the original input circuit diagram and `F0EF9C3FA6(a)`
requires a rendered circuit diagram as an answer. Although their source
topologies and mathematical results were independently checked, current
text-only worksheet support cannot supply the exact diagrams. Do not
represent their textual topology as a rendered original figure. The eligible
direct Z-transform tasks retain the precise mathematical parameters,
pole-zero coordinates/ROC and time-domain points for student sketches. They
are actual Z-transform tasks and not merely DTFT equivalents.

The exact new data pack retains authored subpart identities, standalone
premises, mathematically checked teacher-only keys, original source citation,
and structurally assigned Easy/Standard/Challenge difficulty. No exhaustive
curriculum or calibration claim. Source counts in these three books are actual
eligible question parts, not entire exercise inventory counts:

- Levin: static author source from exact dmoi3; 458 original static included
  XML exercise units inventoried, not 458 certified questions. Interactive,
  external, context/figure and no-key holds are excluded from promotion. The
  fourth edition/NC revision is expressly excluded.
- Active Calculus Multivariable: published author HTML (not conflicting
  older repository NC comment). 98 units on four actual pages considered,
  80 external WeBWorK, three credited third-party static tasks and one
  context hold excluded. 14 static source candidates without author keys;
  nine actual eligible exercises provide 30 independently verified parts.
- Schultz: five actual marked authored Z-transform problems in chapter9,
  three whole/ten explicit authored subparts, no invented splits. The six
  diagram-dependent subparts stay review-only.

## Exact source and certificate boundaries

The source fixture `source-excerpts.json` is SHA256
`b645cd85322e099dbf171e543ece9b63bb9474acb51ae34ffbec8238a70727a5`.
It preserves exact Levin XML bytes (including original trailing whitespace),
nine author static HTML articles, five original source problem prompts and
bounded authored solution-marker snippets. Its original source file/page
hashes establish the retained evidence; the repeatable proof checks this
pinned excerpt fixture, not a fresh network download. All three proof
scripts replayed and produced exactly these original independently reviewed
receipts byte-for-byte:

- `levin-49-distinct-source-review.json`: 49 actual tasks, SHA
  `6af8d34afc35e274f662261041cc50a8d9a2966a80c758a6ffc3a6d7ef06f8dc`.
- `active-multi2-30-distinct-source-review.json`: 30 actual tasks, SHA
  `45a758a389d1f126e36a93e56fb94c1246bbf635d28b1ed4f0a16c306991ffe6`.
- `schultz-13-distinct-source-review.json`: 13 reviewed tasks, SHA
  `2e793da53c801a6b47f2124f0881068424d14f9d31ebee8ebd0961fb9a2ef1a7`.

Portable proof coverage: exact characteristic roots and finite recurrence
substitution; formal coefficient extraction and independent formula/sequence
identity; exact integer congruences, residue enumeration and Diophantine
completeness; volume/moment over two coordinate systems, signed Jacobian,
Lagrange equations and independent projection/distance inequalities; complex
rational Z-transform roots/factors, causal coefficient recurrence and
conjugate geometry. Each reviewed task rejected an altered wrong key. The
finite-prefix recurrence explicitly states the intended constant second-order
model, the one author key's coefficient formula explicitly treats n=0 and
the source's omitted integer variable d is restored. Author-key claims are
only made where an authored key exists.

The compiler [build_distinct_author_pack.py](../build_distinct_author_pack.py)
preserves all four older exact pack bytes, verifies fixed source/rights/answer
receipts and checks unique structured mathematical inputs, source locators
and normalized complete displayed tasks against the exact existing 790.
No pending input or network/provider is accepted. The new pack:
`reviewed-distinct-author-86.json`, 110,418 bytes, SHA
`68d050295994904e268dedf60a70f1084ea28b2ecbcdbc56fcb065a639d8fbba`.
The exact v2 manifest revision
`871c404a403d768635a330baf6950c6a2499aaa734e0e01bccdca1d14dbfd922`.
No change to v1 or default-off. Three narrowly allowed source metadata
identities; no blanket host, NC source, alternate edition, mutable branch or
query/hash admitted to the source link contract. CC BY4 attribution is
separate from the existing CC BY3 HK worksheet path.
