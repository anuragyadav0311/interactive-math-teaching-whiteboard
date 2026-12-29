# Exact author exercise certificate fixture

**Raw excerpt and exercise/checked-answer data:** Creative Commons
Attribution-ShareAlike 4.0 International,
https://creativecommons.org/licenses/by-sa/4.0/ .

Original work: Jiří Lebl, *Notes on Diffy Qs: Differential Equations for
Engineers*, edition 6, version 6.12, December 11, 2026, © 2008–2026 Jiří
Lebl. Official work: https://www.jirka.org/diffyqs/diffyqs.pdf ; rights
and version https://www.jirka.org/diffyqs/ . Exact author source commit
27b9e725d757eb61dccb38dcb7e1a3cbe7250799. This adaptation selects the
CC BY-SA option of the dual-licensed original, retains the original
exercise parameters and locators, separates labeled source parts and
independently checks solutions. It does not imply author endorsement.

The checked-in bounded excerpt fixture is derived from the independently
pinned offline source inventory, not an entire book. Fixture SHA-256:
89161f8206e4cf41113d0cd763699029ca7cdeda500448fe9b1473a7cec5ae03.
It retains 99 exact exercise units and a bounded referenced beam model
excerpt, including held proof/sketch/overlap units solely for review.
Only 87 distinct original source units contribute the 114 certified
question parts in the optional indexed pack. It is not a public raw
question API, uploaded teacher data, or an executable source input.

Each independent mathematical script is original offline verification
software. The seven exact JSON receipts are separate adapted data, with
source author prompts and provided author keys where present. The
certificate scripts read only the exact digest-pinned local fixture,
verify mathematics and reject wrong controls, and write an exclusive new
output path. The proof scripts reproduce their prior review-only JSON
receipts byte for byte, using pinned SymPy from the project's backend
requirements. Their verification code is distinct from the CC BY-SA data
and no model or user input is executed.

For a normal offline review, from the project root:

    backend/.venv/bin/python -B docs/question-bank/build_engineering_author_pack.py --replay --out /new/regular/path.json

The compiler requires all seven exact source review digest pins, exact
source rights, original identity/excerpt and verified-key receipts. It
deliberately does not activate anything or overwrite another pack. The
runtime consumes only the separately approved, digest-pinned compiled
pack from the manifest, never this fixture or the proof scripts.

See [the author license notice](../LEBL-CORPUS-LICENSE.md) and
[the indexed library design and counts](../INDEXED-V2.md).
