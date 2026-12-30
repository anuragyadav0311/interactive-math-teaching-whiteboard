"""Offline M9 P04 inventory: exact pinned rows, coverage and independent sample keys.

Run with the project's backend virtual environment from the repository root.
No source acquisition, provider or classroom data; output has aggregate counts
and hashes only (not the private question/key text)."""
from collections import Counter, defaultdict
from fractions import Fraction as F
from hashlib import sha256
import json
import os
import secrets
from math import comb
from pathlib import Path
from statistics import NormalDist
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
# Local read-only index needs an application configuration but no account DB.
# Never read real local environment or reuse the owner's authentication secret.
os.environ["INKPLOT_SKIP_LOCAL_ENV"]="1"
os.environ["JWT_SECRET_KEY"]=secrets.token_urlsafe(48)
from app.assistance import question_bank_indexed as bank, question_bank as legacy
import sympy as sp


def pinned_inventory():
    raw = bank.MANIFEST.read_bytes()
    assert sha256(raw).hexdigest() == bank.REVISION
    manifest = json.loads(raw)
    questions, topics, sources, packs = {}, {}, {}, []
    for pack in manifest["packs"]:
        path = legacy.FILE if pack["file"] == bank.BASE else bank.PACKS / pack["file"]
        payload = path.read_bytes()
        assert len(payload) == pack["bytes"] and sha256(payload).hexdigest() == pack["sha256"]
        doc = json.loads(payload)
        assert len(doc["questions"]) == pack["count"]
        for q in doc["questions"]:
            assert q["id"] not in questions
            questions[q["id"]] = q
        for field, index in (("topics", topics), ("sources", sources)):
            for row in doc[field]:
                assert row["id"] not in index or index[row["id"]] == row
                index[row["id"]] = row
        packs.append({"file": pack["file"], "sha256": pack["sha256"], "rows": pack["count"]})
    assert len(questions) == len({q["fingerprint"] for q in questions.values()}) == 876
    assert len(topics) == 122 and len(sources) == 19
    # The product's independently sealed index must preserve EVERY field, not
    # merely summary counts. Source IDs and locators must uniquely resolve.
    meta = bank.catalogue()
    assert meta["count"] == 876 and meta["topics"] == 122 and meta["sources"] == 19
    with bank._runtime.index.open() as store:
        actual = {i: json.loads(doc) for i, doc in store.db.execute("SELECT id,doc FROM q")}
    assert questions == actual
    assert len({(q["source_id"], q["locator"]) for q in questions.values()}) == len(questions)
    assert all(q["source_id"] in sources and q["topic"] in topics and q["branch"] == topics[q["topic"]]["branch"] for q in questions.values())
    canonical_hash = sha256(json.dumps(questions, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    cross = json.loads((bank.MANIFEST.parent / "bank_curriculum_crosswalk.json").read_bytes())
    assert cross["bank_revisions"]["2"] == bank.REVISION
    mapping = {r["topic"]: r for r in cross["rows"]}
    assert set(mapping) == set(topics)
    counts = Counter((q["topic"], q["tier"]) for q in questions.values())
    rows, target = [], defaultdict(lambda: {"cells": 0, "source_rows": 0})
    for tid, t in sorted(topics.items()):
        assert mapping[tid]["branch"] == t["branch"]
        row = {"id": tid, "branch": t["branch"], "title": t["title"], "tiers": {}}
        for tier in legacy.TIERS:
            n = counts[(tid, tier)]
            m = mapping[tid]["tiers"][tier]
            row["tiers"][tier] = {"stored": n, "mapping": m["kind"], "target": m["target"]}
            key = (m["kind"], m["target"] or "(none)", tier)
            target[key]["cells"] += 1
            target[key]["source_rows"] += n
        rows.append(row)
    cells = [tier["stored"] for row in rows for tier in row["tiers"].values()]
    assert len(cells) == 366 and sum(cells) == 876
    groups = {b: dict(Counter(q["tier"] for q in questions.values() if q["branch"] == b)) for b in legacy.BRANCHES}
    result = {
        "revision": bank.REVISION, "canonical_full_rows_sha256": canonical_hash,
        "pinned_packs": packs, "unique_rows": len(questions), "topics": len(topics),
        "source_works": len(sources), "branch_tier_totals": groups,
        "tier_totals": dict(Counter(q["tier"] for q in questions.values())),
        "source_id_counts": dict(sorted(Counter(q["source_id"] for q in questions.values()).items())),
        "coverage_cells": len(cells), "empty_cells": sum(n == 0 for n in cells),
        "cells_at_least_5": sum(n >= 5 for n in cells), "cells_at_least_10": sum(n >= 10 for n in cells),
        "mapping_kind_cells": dict(Counter(k[0] for row in rows for k in [(m["mapping"], m["target"]) for m in row["tiers"].values()])),
        "topic_by_tier": rows,
        "target_by_tier": [{"kind": k[0], "target": k[1], "tier": k[2], **v} for k, v in sorted(target.items())],
        "expansion_policy": "Prioritize demand by empty/undersupplied pool and faculty-reviewed source provenance, rights, standalone premise and independent key. Do not relabel tiers as calibrated, invent rows or silently treat related mappings as exact."
    }
    return questions, result


def independent_keys(q):
    """Independently compute the sample from its pinned premise; no generator,
    pack compiler or stored verification label is used as answer evidence."""
    ids = []
    def checked(i, premise, answer):
        row = q[i]
        assert all(fragment in " ".join(row["question"]) for fragment in premise), i
        assert row["answer"] == answer, i
        ids.append(i)

    x, t = sp.symbols("x t")
    checked("thompson-1914-i-1", ["respect to x", "x^13"], ["Derivative: " + str(sp.diff(x**13,x)).replace("**","^")])
    roots = sp.solve(x*x-12*x+27,x)
    checked("wentworth-1904-72-01", ["real numbers", "x^2-12*x+27"], ["Real solution(s): " + ", ".join(map(str,roots))])
    mat = sp.Matrix([[4,3],[-1,1]])
    a,b = mat.inv()*sp.Matrix([-2,4])
    checked("lebl-diffyqs-a-3-3-a", ["4*x_1 + 3*x_2 = -2", "-x_1 + x_2 = 4"], [f"x_1 = {a}, x_2 = {b}"])
    vals = sorted([8,5,7,1,3])
    checked("lane-web-2-summary-4a", ["8, 5, 7, 1, 3"], [f"Mean: {F(sum(vals),len(vals))}", f"Median: {vals[2]}"])
    # A direct probability independent of the source compiler: NormalDist CDF
    # plus exact binomial sum. Each rounded key has half-unit-last-place tolerance.
    normal = NormalDist(12.5,2.5).cdf(18.5)-NormalDist(12.5,2.5).cdf(14.5)
    exact = sum(F(comb(25,k),2**25) for k in range(15,19))
    for value, target in [(normal,0.2037),(exact,0.2049)]: assert abs(value-target)<0.00005
    checked("lane-web-2-normal-12", ["15 through 18", "25 independent"], [f"Normal approximation (continuity corrected): {normal:.4f} (approximately)", f"Exact binomial probability (rounded): {float(exact):.4f} (approximately)"])
    v=[3,5]
    for _ in range(6): v.append(v[-1]+2*v[-2])
    assert v[:6]==[3,5,11,21,43,85] and v[6:]==[171,341]
    assert all(F(8,3)*2**n+F(1,3)*(-1)**n==a for n,a in enumerate(v))
    assert sp.factor(x*x-x-2)==(x-2)*(x+1)
    checked("levin-discrete-seq-recurrence-1", ["3, 5, 11, 21, 43, 85", "second-order recurrence"], [f"Next terms: {v[6]}, {v[7]}.","a_n=a_(n-1)+2*a_(n-2), a_0=3, a_1=5.","Characteristic roots: 2 and -1.","a_n=(8/3)*2^n+(1/3)*(-1)^n."])
    # Matrix exponential independently from eigenspaces, then original ODE and initial I.
    A = sp.Matrix([[3,1],[1,3]])
    P = (A-2*sp.eye(2))/2
    expA=sp.exp(4*t)*P+sp.exp(2*t)*(sp.eye(2)-P)
    row=q["lebl-diffyqs-3-8-2"]
    assert "[ 3, 1 ]" in row["question"] and "[ 1, 3 ]" in row["question"]
    assert expA.subs(t,0)==sp.eye(2)
    assert (expA.diff(t)-A*expA).applyfunc(sp.simplify)==sp.zeros(2)
    stored=sp.Matrix([[sp.sympify(y,locals={"t":t}) for y in line.strip("[] ").split(",")] for line in row["answer"][1:]])
    assert (expA-stored).applyfunc(sp.simplify)==sp.zeros(2)
    ids.append(row["id"])
    # Newton exact iterate: avoid decimal-as-exact substitution. Its numerical
    # root residual is measured but the requested answer is the third iterate.
    z=F(1); steps=[]
    for _ in range(3): z=(z+3/z)/2;steps.append(z)
    assert abs(z*z-3)==F(1,3136) and 0 < float(z)-3**0.5 < 0.0001
    checked("chasnov-numerical-l14-1", ["x^2-3 = 0", "x0 = 1; compute x3", "unrounded intermediate"], ["Iterates: "+", ".join(map(str,steps)), f"Final exact iterate: {z}"])
    # Euler approximant is not the exact differential-equation solution.
    y=F(2);time=F(0);h=F(1,2)
    for _ in range(2): y+=h*(2*time-y)**2;time+=h
    checked("lebl-diffyqs-1-7-3", ["Euler method", "y(0) = 2", "1/2"], [f"h = 1/2: y(1) = {y} (approximately {float(y)})"])
    # Odd reflected initial displacement on both endpoints. On each full
    # interval compare the polynomial d'Alembert branch, including both seams.
    row=q["lebl-diffyqs-4-8-102-a"]; assert "y(x,0) = x-x^2; y_t(x,0) = 0." in row["question"]
    f=lambda z:z-z*z
    exact_pieces=[(-f(F(1,5)-x)+f(x+F(1,5)))/2,(f(x-F(1,5))+f(x+F(1,5)))/2,(f(x-F(1,5))-f(2-x-F(1,5)))/2]
    bounds=[(0,sp.Rational(1,5)),(sp.Rational(1,5),sp.Rational(4,5)),(sp.Rational(4,5),1)]
    stored_pieces=[]
    for line,(lower,upper) in zip(row["answer"],bounds,strict=True):
        formula, domain=line.split(" for ")
        assert domain==f"{lower} <= x <= {upper}"
        stored_pieces.append(sp.sympify(formula.split(" = ",1)[1].replace("^","**"),locals={"x":x}))
    assert all(sp.simplify(a-b)==0 for a,b in zip(exact_pieces,stored_pieces,strict=True))
    assert stored_pieces[0].subs(x,0)==stored_pieces[-1].subs(x,1)==0
    assert all(stored_pieces[i].subs(x,bounds[i][1])==stored_pieces[i+1].subs(x,bounds[i][1]) for i in (0,1))
    ids.append(row["id"])
    assert {q[i]["branch"] for i in ids}==set(legacy.BRANCHES)
    return {"checked_ids": ids, "branches": sorted({q[i]["branch"] for i in ids}),
            "key_samples": len(ids), "numeric_checks": "exact iterate, root residual, rounding half-last-digit and original Euler step",
            "piecewise_checks": "3 full polynomial branches, interval boundaries, seams, both endpoints",
            "matrix_checks": "independent two eigenspaces, original derivative, initial identity"}


if __name__=="__main__":
    try:
        q, result=pinned_inventory()
        result["independent_sample_keys"]=independent_keys(q)
        print(json.dumps(result,ensure_ascii=False,indent=2,sort_keys=True))
    finally:
        if bank._runtime is not None: bank._runtime.directory.cleanup()
