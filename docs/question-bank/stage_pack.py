#!/usr/bin/env python3
"""Offline review-only question-bank pack staging; never fetches external files.

A pack is a local JSON collection of exact source exercise transcriptions,
reviewed rights/locators, independently authored answer keys and topic/tier
metadata. An exact new source first requires an explicit APPROVED/rights
binding in compile.py. Staging validates the existing and merged candidate,
rejects collisions, and creates a new candidate manifest only. It never
writes the checked-in review input, compiled artifact, pin, database or API.
"""
from __future__ import annotations
import argparse
import importlib.util
import json
import os
from pathlib import Path
import sys

SPEC=importlib.util.spec_from_file_location("inkplot_question_bank_compiler",Path(__file__).with_name("compile.py"))
if SPEC is None or SPEC.loader is None:raise RuntimeError("Missing bank compiler")
compiler=importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(compiler)
MAX_NEW=500


def stage(base,pack):
    compiler.exact_keys(pack,"schema sources topics questions")
    compiler.require(type(pack["schema"]) is int and pack["schema"]==1 and all(type(pack[k]) is list for k in ("sources","topics","questions")) and
                     1<=len(pack["questions"])<=MAX_NEW and len(pack["sources"])<=20 and len(pack["topics"])<=120,
                     "Pack is empty or outside its review budget")
    previous=compiler.compile_bank(base)
    compiler.require(not previous["duplicate_ids"],"Existing review input contains unresolved duplicates")
    candidate={"schema":1,"sources":list(base["sources"]),"topics":list(base["topics"]),"questions":list(base["questions"])}
    for section in ("sources","topics"):
        known={r["id"]:r for r in candidate[section]};seen=set()
        for row in pack[section]:
            compiler.require(type(row) is dict and "id" in row,"Missing pack identity")
            key=compiler.slug(row["id"])
            compiler.require(key not in seen,"Duplicate pack field identity");seen.add(key)
            if key in known:compiler.require(row==known[key],"Pack attempts to redefine an existing source/topic")
            else:candidate[section].append(row)
    candidate["questions"].extend(pack["questions"])
    merged=compiler.compile_bank(candidate)
    compiler.require(not merged["duplicate_ids"],"A pack contains equivalent exercise duplicates; review before activation")
    compiler.require(len(merged["questions"])==len(previous["questions"])+len(pack["questions"]),"Unexpected merged exercise count")
    report={"prior_count":len(previous["questions"]),"new_count":len(pack["questions"]),"merged_count":len(merged["questions"]),
            "source_count":len(merged["sources"]),"topic_count":len(merged["topics"]),
            "review_sha256":merged["review_sha256"],"activated":False}
    return candidate,report


def save_new(path,candidate):
    # Exclusive creation: never truncate existing files/symlinks or overwrite
    # authoritative review input or runtime catalogue. Output is a review
    # manifest, not compiled data. Parent must already exist.
    compiler.require(path.parent.is_dir() and not path.parent.is_symlink(),"Choose an existing regular output directory")
    output=path.resolve()
    compiler.require(output not in (compiler.SOURCE.resolve(),compiler.OUTPUT.resolve()),"Cannot replace authoritative source or runtime artifact")
    raw=compiler.canonical_bytes(candidate)
    compiler.require(len(raw)<=2_000_000,"Candidate review manifest exceeds size limit")
    flags=os.O_WRONLY|os.O_CREAT|os.O_EXCL|getattr(os,"O_NOFOLLOW",0)
    with os.fdopen(os.open(path,flags,0o600),"wb") as handle:handle.write(raw)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack",type=Path,required=True,help="regular local rights-reviewed JSON pack")
    parser.add_argument("--out",type=Path,required=True,help="new review-only manifest")
    args=parser.parse_args()
    base=compiler.read_json(compiler.SOURCE);pack=compiler.read_json(args.pack)
    candidate,receipt=stage(base,pack)
    save_new(args.out,candidate)
    print("QUESTION_BANK_PACK_STAGED",json.dumps(receipt,sort_keys=True))


if __name__=="__main__":
    try:main()
    except (compiler.ReviewError,OSError,ValueError,KeyError,TypeError) as err:
        print("PACK_REVIEW_REJECTED:",err,file=sys.stderr);sys.exit(1)
