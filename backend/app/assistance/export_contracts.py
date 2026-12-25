"""Deterministic TS wire contract generation from the pinned Pydantic schema.

Run from backend: python -m app.assistance.export_contracts [--check]
Cross-field invariants are checked independently in both languages.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from app.assistance.contracts import DraftSnapshot, RequestEnvelope, PlacementReview, PlacementReceipt

DESTINATION = Path(__file__).resolve().parents[3] / "frontend/src/assistance/contracts.generated.ts"


def ts_type(schema):
    if "$ref" in schema:
        return schema["$ref"].split("/")[-1]
    if "const" in schema:
        return json.dumps(schema["const"])
    if "enum" in schema:
        return " | ".join(json.dumps(v) for v in schema["enum"])
    for tag in ("oneOf","anyOf"):
        if tag in schema:
            return " | ".join(ts_type(s) for s in schema[tag])
    kind = schema.get("type")
    if kind == "object":
        req = set(schema.get("required", []))
        return "{ " + "; ".join(f"{name}{'' if name in req else '?'}: {ts_type(part)}" for name,part in schema["properties"].items()) + " }"
    if kind == "array":
        return f"Array<{ts_type(schema['items'])}>"
    if kind == "integer" and "minimum" in schema and schema.get("maximum") == schema["minimum"]:
        return str(schema["minimum"])
    if kind in ("integer","number"):
        return "number"
    if kind in ("null","string","boolean"):
        return kind
    raise TypeError(f"Unsupported contract schema shape: {kind}")


def strip(s):
    if isinstance(s,list):
        return [strip(v) for v in s]
    if not isinstance(s,dict):
        return s
    return {k:({name:strip(part) for name,part in v.items()} if k in ("properties","defs") else strip(v))
            for k,v in s.items() if k not in ("title","description","default","discriminator")}


def render() -> str:
    request = RequestEnvelope.json_schema()
    response = DraftSnapshot.model_json_schema()
    defs = request.pop("$defs")
    placement_review=PlacementReview.model_json_schema()
    placement_receipt=PlacementReceipt.model_json_schema()
    for document in (response,placement_review,placement_receipt):
        for name, part in document.pop("$defs",{}).items():
            if name in defs and defs[name] != part:
                raise RuntimeError(f"Conflicting request/response definition: {name}")
            defs[name] = part
    lines = ["// Generated from backend/app/assistance/contracts.py. Do not edit.",
             "// Regenerate from backend: python -m app.assistance.export_contracts", ""]
    lines += [f"export type {name} = {ts_type(part)}" for name,part in sorted(defs.items())]
    lines += [f"export type AssistanceRequest = {ts_type(request)}",
              f"export type DraftSnapshot = {ts_type(response)}",
              f"export type PlacementReview = {ts_type(placement_review)}",f"export type PlacementReceipt = {ts_type(placement_receipt)}",
              "", "// Restricted JSON Schema subset; frontend additionally checks cross-field invariants.",
              "export const wireSchema: unknown = "+json.dumps(strip({"defs":defs,"request":request,"response":response,"placementReview":placement_review,"placementReceipt":placement_receipt}),sort_keys=True,separators=(",",":")),""]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check",action="store_true")
    options = parser.parse_args()
    expected = render()
    if options.check:
        if not DESTINATION.is_file() or DESTINATION.read_text() != expected:
            raise SystemExit("Private TS contract is out of sync.")
        print("Private TS contract generation matches.")
    else:
        DESTINATION.write_text(expected)


if __name__ == "__main__":
    main()
