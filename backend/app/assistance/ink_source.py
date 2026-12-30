"""S10 selected ordinary ink eligibility and exact cross-language source identity."""
from __future__ import annotations
import hashlib
import json
import math
import re
import struct

from app.assistance.ink_smooth import INK_MAX_STROKES,INK_MAX_STROKE_POINTS,INK_MAX_TOTAL_POINTS

_NUMBERS=("x","y","width","height","angle","strokeWidth","opacity","roughness","seed","updated")
_STYLES=("strokeColor","backgroundColor","fillStyle","strokeStyle")
_ROW_KEYS={"id","type","version","versionNonce",*_NUMBERS,*_STYLES,"index","groupIds","points","pressures","simulatePressure","lastCommittedPoint","isDeleted","locked","frameId","link","roundness","boundElements","customData"}
_ID=re.compile(r"[A-Za-z0-9_-]{1,128}\Z")
_ASCII=re.compile(r"[\x20-\x7e]{0,128}\Z")


def _id(v):return isinstance(v,str) and _ID.fullmatch(v) is not None
def _ascii(v):return isinstance(v,str) and _ASCII.fullmatch(v) is not None
def _finite(v):return type(v) in (int,float) and math.isfinite(v) and abs(v)<=1_000_000
def _integer(v):return type(v) is int and abs(v)<=9_007_199_254_740_991
def _point(p):return isinstance(p,(list,tuple)) and 2<=len(p)<=3 and all(_finite(v) for v in p)


def eligible(e):
    if (set(e)-_ROW_KEYS or e.get("type")!="freedraw" or e.get("isDeleted") or e.get("locked") or not _id(e.get("id")) or
        not _integer(e.get("version")) or e["version"]<1 or not _integer(e.get("versionNonce")) or
        e.get("frameId") is not None or e.get("link") is not None or e.get("roundness") is not None or e.get("boundElements") or
        not isinstance(e.get("groupIds"),list) or any(not _id(g) for g in e["groupIds"]) or
        any(not _finite(e.get(k)) for k in _NUMBERS[:8]) or not _integer(e.get("seed")) or
        type(e.get("updated")) not in (int,float) or not math.isfinite(e["updated"]) or e["updated"]<0 or
        e["width"]<0 or e["height"]<0 or not 0<e["strokeWidth"]<=100 or not 0<e["opacity"]<=100 or
        any(not _ascii(e.get(k)) for k in _STYLES) or (e.get("index") is not None and not _ascii(e["index"])) or
        not isinstance(e.get("points"),list) or not 1<=len(e["points"])<=INK_MAX_STROKE_POINTS or not all(_point(p) for p in e["points"]) or
        not isinstance(e.get("pressures"),list) or (e["pressures"] and len(e["pressures"])!=len(e["points"])) or any(not _finite(v) or not 0<=v<=1 for v in e["pressures"]) or
        type(e.get("simulatePressure")) is not bool or (e.get("lastCommittedPoint") is not None and not _point(e["lastCommittedPoint"]))):
        return False
    metadata=e.get("customData")
    if metadata is not None and (not isinstance(metadata,dict) or set(metadata)-{"boardGraphPlacements"} or
                                  "boardGraphPlacements" in metadata and metadata["boardGraphPlacements"]!=[]):
        return False
    return True


def validate_tidy_rows(scene,wanted_ids):
    wanted=set(wanted_ids)
    if not 1<=len(wanted)<=INK_MAX_STROKES or len(wanted)!=len(wanted_ids):raise ValueError("Invalid selected ink.")
    selected=[e for e in scene if e.get("id") in wanted]
    if len(selected)!=len(wanted) or {e.get("id") for e in selected}!=wanted or not all(eligible(e) for e in selected) or sum(len(e["points"]) for e in selected)>INK_MAX_TOTAL_POINTS:
        raise ValueError("Invalid selected ink.")
    groups={g for e in selected for g in e["groupIds"]}
    if groups and any(not e.get("isDeleted") and e.get("id") not in wanted and groups.intersection(e.get("groupIds",[])) for e in scene):
        raise ValueError("Incomplete selected ink group.")
    return selected


def _binary(v):return struct.pack(">d",float(v) if v else 0.0).hex()


def ink_signature(e):
    value=[e["id"],e["version"],e["versionNonce"],[_binary(e[k]) for k in _NUMBERS],[e[k] for k in _STYLES],e.get("index"),e["groupIds"],
           [[_binary(v) for v in p] for p in e["points"]],[_binary(v) for v in e["pressures"]],e["simulatePressure"],
           None if e.get("lastCommittedPoint") is None else [_binary(v) for v in e["lastCommittedPoint"]]]
    return json.dumps(value,separators=(",",":"),ensure_ascii=False)


def ink_source_digest(e):return hashlib.sha256(ink_signature(e).encode("utf-8")).hexdigest()
