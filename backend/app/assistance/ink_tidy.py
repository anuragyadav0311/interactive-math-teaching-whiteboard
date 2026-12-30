"""S10 explicit local-proposal confirmation and reviewed native text copy.

Only the live admitted host may confirm. The server independently computes
bounded stroke moves from exact canonical source references. No image, model,
author recognition, alternative board writer or durable private payload.
"""
from __future__ import annotations

from copy import deepcopy
import hashlib
import hmac
import json
import secrets
import time
import math
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import Field, TypeAdapter, field_validator, model_validator

from app.assistance.contracts import Digest, Id, ObjectId, PrivateRequest, StrictModel, Text, Version, MAX_BODY_BYTES, _pairs, _nonfinite
from app.assistance.ink_smooth import INK_MAX_STROKES, smooth_moves, apply_ink_moves
from app.assistance.ink_source import ink_source_digest, validate_tidy_rows
from app.assistance.placement import _active,_base,_box,_fit_public_items,_item,_native_text,_preflight,refuse
from app.assistance.state import conflict
from app.core import limits
from app.websocket.board_sync import BoardSyncError,board_operation_digest,canonical_digest,merge_board_elements,validate_board_elements
from app.websocket.manager import room_manager


class InkSourceRef(StrictModel):
    object_id: ObjectId
    object_version: Version
    object_version_nonce: Annotated[int,Field(ge=-9_007_199_254_740_991,le=9_007_199_254_740_991)]
    source_digest: Digest


class InkSourceAction(PrivateRequest):
    sources: Annotated[list[InkSourceRef],Field(min_length=1,max_length=INK_MAX_STROKES)]
    confirmed: Literal[True]

    @field_validator("confirmed", mode="before")
    @classmethod
    def confirmed_boolean(cls,value):
        if value is not True:raise ValueError("Explicit confirmation required.")
        return value

    @model_validator(mode="after")
    def unique_sources(self):
        if len({r.object_id for r in self.sources})!=len(self.sources):raise ValueError("Duplicate ink source.")
        return self


class SmoothPreview(InkSourceAction):
    kind: Literal["smooth_preview"]
    strength: Annotated[int,Field(ge=1,le=100)]
    board_revision: Annotated[int,Field(ge=0,le=9_007_199_254_740_991)]
    proposal_digest: Digest


class ConvertPreview(InkSourceAction):
    kind: Literal["convert_preview"]
    reviewed_text: Text

    @model_validator(mode="after")
    def valid_reading(self):
        if not self.reviewed_text.strip():raise ValueError("Empty reviewed reading.")
        return self


class ConvertApply(PrivateRequest):
    kind: Literal["convert_apply", "smooth_copy_apply"]
    ticket_id: Id
    public_digest: Digest


class InkDiscard(PrivateRequest):
    kind: Literal["discard"]
    ticket_id: Id


Adapter=TypeAdapter(Annotated[SmoothPreview|ConvertPreview|ConvertApply|InkDiscard,Field(discriminator="kind")])


def parse_ink_request(raw):
    if len(raw)>MAX_BODY_BYTES:raise ValueError("Request too large.")
    return Adapter.validate_python(json.loads(raw.decode("utf-8"),object_pairs_hook=_pairs,parse_constant=_nonfinite))


def _sources(request,elements):
    refs={r.object_id:r for r in request.sources}
    try:rows=validate_tidy_rows(elements,list(refs))
    except ValueError:
        refuse("ASSISTANCE_INK_SOURCE_CHANGED","Select complete, unlocked ordinary pen strokes again. Nothing was changed.")
    for e in rows:
        ref=refs[e["id"]]
        if e["version"]!=ref.object_version or e["versionNonce"]!=ref.object_version_nonce or not hmac.compare_digest(ink_source_digest(e),ref.source_digest):
            refuse("ASSISTANCE_SOURCE_CHANGED","The selected ink changed. Review the current selection again.")
    return rows


def _make_smooth(request,rows):
    edits=[];projected=[]
    for element in rows:
        try:moves=smooth_moves(element["points"],element["pressures"],element["angle"],request.strength)
        except ValueError:
            refuse("ASSISTANCE_INK_UNSUPPORTED","The selected stroke exceeds the safe smoothing limits.")
        if moves:edits.append([element["id"],moves])
        projected.append({**deepcopy(element),"points":apply_ink_moves(element["points"],moves)})
    if not hmac.compare_digest(canonical_digest(edits),request.proposal_digest):
        refuse("ASSISTANCE_SOURCE_CHANGED","The local stroke proposal differs from the current exact source. Review again.")
    if not edits:refuse("ASSISTANCE_INK_UNCHANGED","The selected marks cannot be safely improved. No ink was changed.",422)
    return projected


_COPY_FIELDS=("type","width","height","angle","strokeColor","backgroundColor","fillStyle","strokeWidth","strokeStyle","roughness","opacity","seed","points","pressures","simulatePressure","lastCommittedPoint")

def _ink_box(raw):
    box=_box(raw)
    if box is None:return None
    # Conservative ink/stroke support beyond the element's native bounds.
    pad=2*raw.get("strokeWidth",0) if raw.get("type")=="freedraw" else 0
    return (box[0]-pad,box[1]-pad,box[2]+pad,box[3]+pad)


def _copy_translation(rows,base):
    boxes=[_ink_box(row) for row in rows]
    left,top=min(b[0] for b in boxes),min(b[1] for b in boxes)
    right,bottom=max(b[2] for b in boxes),max(b[3] for b in boxes)
    width,height=right-left,bottom-top
    gap=24;x=right+gap;y=top
    occupied=[b for raw in [*base[1],*base[2],*base[3]] if (b:=_ink_box(raw)) is not None]
    def collisions(at):return [b for b in occupied if x+width+gap>b[0] and x<b[2]+gap and at+height+gap>b[1] and at<b[3]+gap]
    for _ in range(64):
        overlap=collisions(y)
        if not overlap:break
        y=max(b[3] for b in overlap)+gap
    else:y=max((b[3] for b in occupied),default=top)+gap
    if collisions(y) or any(not math.isfinite(v) or abs(v)>limits.BOARD_MAX_ABS_COORDINATE for v in (x,y,x+width,y+height)):
        refuse("ASSISTANCE_NO_FREE_PLACEMENT","No safe space for the complete copied ink group. Move or select a smaller region.")
    return x-left,y-top


def _native_copy(source,descriptor):
    return {**{k:deepcopy(source.get(k)) for k in _COPY_FIELDS},
            "id":descriptor["id"],"x":descriptor["x"],"y":descriptor["y"],"groupIds":descriptor["groups"],
            "version":1,"versionNonce":descriptor["nonce"],"updated":descriptor["updated"],"isDeleted":False,"locked":False,
            "frameId":None,"boundElements":None,"link":None,"roundness":None}


def _copy_manifest(projected,base):
    dx,dy=_copy_translation(projected,base)
    groups={g:uuid4().hex for row in projected for g in row["groupIds"]}
    descriptors=[];raw=[]
    for source in projected:
        item={"source_id":source["id"],"id":uuid4().hex,"x":source["x"]+dx,"y":source["y"]+dy,
              "groups":[groups[g] for g in source["groupIds"]],"nonce":secrets.randbelow(2**30),"updated":int(time.time()*1000)}
        copied=_native_copy(source,item);item["digest"]=ink_source_digest(copied);descriptors.append(item);raw.append(copied)
    return descriptors,raw,[dx,dy]


class InkOperations:
    def __init__(self,room_id,user_id,room_code,mark_native_content):
        self.room_id=room_id;self.user_id=user_id;self.room_code=room_code;self.mark_native_content=mark_native_content

    def _base(self):
        _active(self.room_id,self.user_id)
        return _base(self.room_id)

    def _commit(self,request_id,operation_id,mode,base,changes,prospective,frame):
        # Exact source and bounds checked in this same event-loop turn.
        # Same ordinary accepted board frame, ledger and one autosave channel.
        self.mark_native_content()
        revision=room_manager.update_snapshot(self.room_id,prospective)
        assert revision==frame["payload"]["boardRevision"]
        ids=[e["id"] for e in changes]
        room_manager.remember_board_operation(self.room_id,operation_id,{"digest":board_operation_digest(changes,mode="merge",base_revision=base[5],kind="edit"),
            "revision":revision,"applied":True,"mode":"merge","changedIds":ids,"conflictIds":[]})
        receipt={"kind":"applied","request_id":request_id,"operation_id":operation_id,"mode":mode,
                 "status":"accepted_live","object_ids":ids,"accepted_revision":revision,"duplicate":False}
        canonical={e["id"]:canonical_digest(e) for e in prospective if e.get("id") in ids}
        return receipt,frame,canonical

    def _preflight_native_copy(self,base,changes,operation_id):
        ids=[e["id"] for e in changes]
        existing={e.get("id") for e in [*base[1],*base[2],*base[3],*base[4]]}
        if len(set(ids))!=len(ids) or existing.intersection(ids) or room_manager.get_board_operation(self.room_id,operation_id) is not None or room_manager.object_operation(self.room_id,operation_id) is not None:raise conflict()
        try:
            validate_board_elements(changes)
            outcome=merge_board_elements(base[1],changes,ids)
            if outcome.conflict_ids or set(outcome.changed_ids)!=set(ids):raise ValueError("Ink changed.")
            prospective=validate_board_elements(outcome.elements)
        except (ValueError,BoardSyncError):
            refuse("ASSISTANCE_BOARD_LIMIT","The complete native ink copy cannot fit the ordinary board.")
        if len(prospective)+len(base[2])+len(base[3])+len(base[4])>limits.BOARD_MAX_ELEMENTS or room_manager.serialized_size(prospective)>limits.BOARD_UPDATE_MAX_BYTES or room_manager.projected_state_bytes(self.room_id,board=prospective)>limits.ROOM_SNAPSHOT_MAX_BYTES:
            refuse("ASSISTANCE_BOARD_LIMIT","The complete ink selection exceeds the ordinary board limit.")
        revision=base[5]+1
        frame={"type":"BOARD_UPDATE","roomId":self.room_code,"senderId":self.user_id,"payload":{
            "elements":prospective,"version":revision,"boardRevision":revision,"operationId":operation_id,"mode":"merge","changedIds":ids}}
        if room_manager.serialized_size(frame)>limits.WS_MAX_MESSAGE_BYTES:refuse("ASSISTANCE_BOARD_LIMIT","The ordinary board message limit would be exceeded.")
        return prospective,frame

    def smooth_preview(self,request,expiry):
        base=self._base()
        if room_manager.get_board_operation(self.room_id,request.request_id) is not None or room_manager.object_operation(self.room_id,request.request_id) is not None:raise conflict()
        if base[5]!=request.board_revision:refuse("ASSISTANCE_BOARD_CHANGED","The shared board changed. Review the current ink before preparing a copy.")
        rows=_sources(request,base[1]);projected=_make_smooth(request,rows)
        descriptors,changes,translation=_copy_manifest(projected,base);operation_id=uuid4().hex
        self._preflight_native_copy(base,changes,operation_id)
        digest=canonical_digest([[item["id"],item["digest"]] for item in descriptors])
        review={"kind":"smooth_preview","request_id":request.request_id,"ticket_id":uuid4().hex,"operation_id":operation_id,"public_digest":digest,
                "translation":translation,"copies":descriptors,"expires_at":expiry.isoformat()}
        return review,base[0]

    def review_current(self,request,expected_base):
        base=self._base();_sources(request,base[1])
        if base[0]!=expected_base or request.kind=='smooth_preview' and base[5]!=request.board_revision:
            refuse("ASSISTANCE_BOARD_CHANGED","The board changed. Review a new copy position. Nothing was added.")

    def smooth_copy(self,request,review,expected_base):
        base=self._base();rows=_sources(request,base[1])
        if base[0]!=expected_base or base[5]!=request.board_revision:refuse("ASSISTANCE_BOARD_CHANGED","The board changed. Review a new copy position. Nothing was added.")
        projected=_make_smooth(request,rows);descriptors=review["copies"]
        if len(projected)!=len(descriptors):raise conflict()
        changes=[]
        for source,item in zip(projected,descriptors):
            if source["id"]!=item["source_id"]:raise conflict()
            row=_native_copy(source,item)
            if not hmac.compare_digest(ink_source_digest(row),item["digest"]):raise conflict()
            changes.append(row)
        if not hmac.compare_digest(canonical_digest([[item["id"],item["digest"]] for item in descriptors]),review["public_digest"]):raise conflict()
        operation_id=review["operation_id"];prospective,frame=self._preflight_native_copy(base,changes,operation_id)
        return self._commit(request.request_id,operation_id,"smooth_copy",base,changes,prospective,frame)

    def preview(self,request,expiry):
        base=self._base();rows=_sources(request,base[1])
        boxes=[_ink_box(e) for e in rows];x=max(b[2] for b in boxes)+24;y=min(b[1] for b in boxes)
        text=_native_text(request.reviewed_text,x,y)
        items=_fit_public_items([_item("text",text)],base);operation_id=uuid4().hex
        _preflight(self.room_id,self.user_id,self.room_code,items,operation_id,base)
        item=items[0].model_dump(mode="json")
        return {"kind":"convert_preview","request_id":request.request_id,"ticket_id":uuid4().hex,"operation_id":operation_id,
                "item":item,"public_digest":canonical_digest([item]),"expires_at":expiry.isoformat()},base[0]

    def convert(self,request,review,expected_base):
        from app.assistance.contracts import PlacementItem
        base=self._base();_sources(request,base[1])
        if base[0]!=expected_base:refuse("ASSISTANCE_BOARD_CHANGED","The board changed. Review a new copy position. Nothing was added.")
        item=PlacementItem.model_validate(review["item"])
        operation_id=review["operation_id"]
        frame,_,prospective=_preflight(self.room_id,self.user_id,self.room_code,[item],operation_id,base)
        raw=json.loads(item.payload)
        if raw["type"]!="text" or raw["text"]!=request.reviewed_text or raw["originalText"]!=request.reviewed_text:raise conflict()
        return self._commit(request.request_id,operation_id,"copy_text",base,[raw],prospective,frame)

    def current(self,receipt,accepted):
        _active(self.room_id,self.user_id)
        rows={e["id"]:e for e in room_manager.get_snapshot(self.room_id)[0] if not e.get("isDeleted")}
        status="accepted_live"
        if any(i not in rows for i in accepted):status="accepted_then_removed"
        elif any(canonical_digest(rows[i])!=digest for i,digest in accepted.items()):status="accepted_then_changed"
        return {**receipt,"status":status,"duplicate":True}
