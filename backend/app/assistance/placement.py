"""S8 explicit reviewed projection into the existing live collaboration state.

Only ordinary native objects/event payloads cross the shared boundary. This
module has no lesson writer, model, provider, secret, or durable private data.
All admission and mutation occur on the shared event-loop turn under the
private ticket lock; the ordinary broadcast happens only after acceptance.
"""
from __future__ import annotations
import hashlib
import json
import math
import re
import secrets
import time
from uuid import uuid4

from app.assistance.contracts import PlacementItem, PlacementReview, PlacementReceipt, MAX_RESULT_BYTES
from app.assistance.plot import backend_spec,verify_native,PlotError,PLOT_VERSION
from app.assistance.native_order import NativeOrderError, append_native_indices
from app.assistance.state import AssistanceError, conflict
from app.core import limits
from app.equations.router import validate_latex_expression
from app.graphs.validate import validate_any_graph, graph_model, canonical_graph, build_meta, utc_now_iso, graph_event_max_bytes
from app.websocket.board_sync import validate_board_elements, merge_board_elements, canonical_digest, board_operation_digest, BoardSyncError
from app.websocket.manager import room_manager


def refuse(code="ASSISTANCE_PLACEMENT_INVALID", message="This public selection cannot be placed safely. Nothing was changed.",status=409):
    raise AssistanceError(status,code,message)


def _json(obj):
    return json.dumps(obj,sort_keys=True,separators=(",",":"),ensure_ascii=False,allow_nan=False)


def _item(kind,raw):return PlacementItem(object_id=raw['id'],kind=kind,payload=_json(raw))


def _base(room_id):
    elements,rev=room_manager.get_snapshot(room_id)
    evidence=room_manager.lesson_recovery_evidence(room_id)
    if evidence['uncertainLayers']:refuse('ASSISTANCE_BOARD_UNSETTLED','Resolve the ordinary board recovery before placing anything.')
    equations=room_manager.get_equations(room_id);graphs=room_manager.get_graphs(room_id);annotations=room_manager.get_graph_annotations(room_id)
    # A content digest also detects graph edits that retain their collection
    # revision. Transient cursor/laser traffic is intentionally not a base edit.
    digest=canonical_digest({'revisions':evidence['revisions'],'clear':evidence['lastClearRevision'],
                             'elements':elements,'equations':equations,'graphs':graphs,'annotations':annotations})
    return digest,elements,equations,graphs,annotations,rev,evidence


def _active(room_id,user_id):
    if room_manager.room_closed_state(room_id) or user_id not in room_manager.get_online_user_ids(room_id):
        refuse('ASSISTANCE_BOARD_UNAVAILABLE','The admitted host must be connected to the active classroom.')


def _source_refs(request,elements,equations):
    # Selected-board sources were captured locally by S6. At the effect
    # boundary independently verify actual authoritative text/content and its
    # digest; no claim that a local equation content version is a DB version.
    native={e.get('id'):e for e in elements};eq={e.get('id'):e for e in equations}
    for ref in request.sources:
        item=(native if ref.kind=='native_text' else eq).get(ref.object_id)
        if not item:refuse('ASSISTANCE_SOURCE_CHANGED','A selected board source changed. Review its current content again.')
        if ref.kind=='native_text':
            if item.get('type')!='text' or item.get('isDeleted') or item.get('version')!=ref.object_version:refuse('ASSISTANCE_SOURCE_CHANGED','A selected board source changed. Review its current content again.')
            source=item.get('originalText') if item.get('originalText') is not None else item.get('text')
        else:
            if ref.object_version!=1 or item.get('type')!='equation':refuse('ASSISTANCE_SOURCE_CHANGED','A selected board source changed. Review its current content again.')
            source=item.get('latex')
        if not isinstance(source,str) or hashlib.sha256(source.encode('utf-8')).hexdigest()!=ref.source_digest:refuse('ASSISTANCE_SOURCE_CHANGED','A selected board source changed. Review its current content again.')


def _graph(outcome,position,user_id,count):
    plot=outcome.plot.model_dump(mode='json',exclude_none=True)
    # An old receipt (or a native proposal whose geometry disagrees with its
    # witnesses) cannot authorize a new public graph or exportable object.
    if not any(r.check_type=="plot_validation" and r.engine_version==PLOT_VERSION for r in outcome.receipts):refuse()
    try:verify_native(plot,backend_spec(plot))
    except PlotError:refuse()
    # Do not retain even otherwise legal native checked-answer constructions or
    # extrema point objects. Rebuild the ordinary curve/surface without any
    # private marker, root list, explanation, answer metadata or derived layer.
    plot['markers']=[];plot.pop('intersection_search',None)
    raw=backend_spec(plot)
    raw['placement']={'x':position.x,'y':position.y,'width':position.width,'height':position.height,'zIndex':10+count}
    if raw['kind']=='scene-3d':
        raw['definition']['objects']=[o for o in raw['definition']['objects'] if o['kind']=='surface'];raw['definition']['constructions']=[]
    else:raw['definition']['constructions']=[]
    if validate_any_graph(raw):refuse()
    canonical=canonical_graph(graph_model(raw),meta=build_meta(created_by=user_id,created_at=utc_now_iso(),updated_by=None,updated_at=None,revision=1))
    try:verify_native(plot,canonical)
    except PlotError:refuse()
    return canonical


_INTEGER=re.compile(r'-?[0-9]+\Z')
_RATIONAL=re.compile(r'(-?[0-9]+)/([1-9][0-9]*)\Z')


def _number_latex(value):
    if _INTEGER.fullmatch(value):return value
    m=_RATIONAL.fullmatch(value)
    return r'\frac{'+m[1]+'}{'+m[2]+'}' if m else None


def _equation_answer(outcome,position):
    # Use an ordinary equation only for a deliberately small lossless form.
    # All other exact values/relations/conditions use complete native text,
    # not guessed TeX, omitted units, or truncated long equations.
    if outcome.reading.operation=='critical_points' or len(outcome.claims)!=1 or outcome.reading.domain.kind!='reals' or outcome.reading.assumptions:return None
    claim=outcome.claims[0]
    if claim.conditions or claim.exclusions or claim.units:return None
    latex=None
    if claim.kind=='exact_value' and claim.approximation is None:latex=_number_latex(claim.value)
    elif claim.kind=='exact_set' and claim.set_kind=='finite' and len(outcome.reading.variables)==1 and re.fullmatch(r'[A-Za-z]',outcome.reading.variables[0]) and all(r.multiplicity==1 for r in claim.roots):
        roots=[_number_latex(r.value) for r in claim.roots]
        if all(r is not None for r in roots):latex=outcome.reading.variables[0]+r'\in\{'+', '.join(roots)+r'\}'
    if latex is None:return None
    valid,normalized,_=validate_latex_expression(latex)
    if not valid:return None
    return {'id':str(uuid4()),'type':'equation','latex':normalized,'x':position.x,'y':position.y,'scale':1.1,'rotation':0.0}


def _domain_text(domain):
    if domain.kind=='reals':return 'All real numbers'
    if domain.kind=='interval':return domain.variable+' ∈ '+('[' if domain.lower_closed else '(')+domain.lower+', '+domain.upper+(']' if domain.upper_closed else ')')
    if domain.kind=='halfline':return domain.variable+((' ≥ ' if domain.closed else ' > ') if domain.side=='lower' else (' ≤ ' if domain.closed else ' < '))+domain.bound
    if domain.kind=='rectangle':return _domain_text(domain.first)+' × '+_domain_text(domain.second)
    return 'Unspecified'


def _reading_context(outcome):
    reading=outcome.reading;parts=[]
    if reading.domain.kind!='reals':parts.append('Domain: '+_domain_text(reading.domain))
    if reading.assumptions:parts.append('Assumptions: '+'; '.join(reading.assumptions))
    return ('\n'+'\n'.join(parts)) if parts else ''


def _answer_lines(outcome):
    texts=[];variable=', '.join(outcome.reading.variables)
    for claim in outcome.claims:
        if claim.kind=='exact_set':
            stationary=outcome.reading.operation=='critical_points'
            if claim.set_kind=='empty':first=('No stationary points' if stationary else 'No real solutions')+(' for '+variable if variable else '')
            elif claim.set_kind=='all_allowed_reals':first='Every allowed real value is stationary' if stationary else 'All allowed real values'+(' of '+variable if variable else '')
            else:
                first=('Stationary points: ' if stationary else '')+(variable+' ∈ ' if variable else 'Real solutions: ')+'{'+', '.join(r.value+(f' (multiplicity {r.multiplicity})' if r.multiplicity>1 else '') for r in claim.roots)+'}'
                if any(r.value.startswith("RootOf(") for r in claim.roots):
                    from app.assistance.higher_polynomial import extract_root
                    from decimal import Decimal,localcontext
                    def display(root):
                        if not root.value.startswith("RootOf("):return root.value
                        _,_,lo,hi=extract_root(root.value)
                        with localcontext() as ctx:
                            ctx.prec=40
                            midpoint=(lo+hi)/2
                            approx=format(Decimal(midpoint.numerator)/Decimal(midpoint.denominator),".12g")
                        return "≈ "+approx
                    exact=[extract_root(r.value) for r in claim.roots if r.value.startswith("RootOf(")]
                    common_polynomial,common_variable,_,_=exact[0]
                    if any(poly!=common_polynomial or var!=common_variable for poly,var,_,_ in exact):refuse()
                    lines=["Real solutions (approximate where shown):",
                           ", ".join(display(r)+(f" (multiplicity {r.multiplicity})" if r.multiplicity>1 else "") for r in claim.roots),
                           "Exact polynomial: "+common_polynomial+" = 0"]
                    for r in claim.roots:
                        # The exact decimal open interval is part of the
                        # validated certificate, not derived from display floats.
                        if r.value.startswith("RootOf("):
                            interval=r.value.split("; ",1)[1][:-1]
                            lines.append("Unique root: "+interval+f" (multiplicity {r.multiplicity})")
                        else:lines.append(common_variable+" = "+r.value+f" (multiplicity {r.multiplicity})")
                    first="\n".join(lines)
        elif claim.kind=='exact_relation':first=claim.relation
        elif claim.kind=='exact_value':
            first=claim.value
            if claim.approximation:first+=f'\nApprox. {claim.approximation.value} (absolute error ≤ {claim.approximation.absolute_error})'
        elif claim.kind=='critical_point':
            first=f'({claim.x}, {claim.y}) · {claim.classification.replace("_"," ")}'
            if claim.endpoint_included is not None:first+='\nEndpoint '+('included' if claim.endpoint_included else 'excluded')
            if claim.bounded_extremum:first+='\nBounded extremum: '+claim.bounded_extremum
        else:refuse()
        if claim.exclusions:first+='\nExcluded: '+'; '.join(claim.exclusions)
        if claim.conditions:first+='\nConditions: '+'; '.join(claim.conditions)
        if claim.units:first+='\nUnits: '+', '.join(u.variable+': '+u.unit for u in claim.units)
        texts.append(first+_reading_context(outcome))
    return texts


def _step_lines(outcome,projection):
    if projection.step_indices is None:refuse('ASSISTANCE_STEPS_REQUIRED','Select the specific steps to make public.',422)
    if any(i>=len(outcome.steps) for i in projection.step_indices):refuse()
    chosen=[(i,outcome.steps[i]) for i in projection.step_indices]
    if set(projection.claim_ids)!={cid for _,step in chosen for cid in step.claim_ids}:refuse()
    return [f'Step {i+1}\n{step.before}\n→ {step.after}\n{step.explanation}'+_reading_context(outcome) for i,step in chosen]


def _native_text(text,x,y):
    # Ordinary editable Excalidraw text shape. No link, bound object, group,
    # customData, hidden layer or proof attribution. Preserve every character;
    # split only between selected complete claims or mathematical steps.
    if not text or len(text)>20_000:refuse('ASSISTANCE_PROJECTION_TOO_LARGE','This item is too long. Select fewer complete steps; nothing was truncated.',413)
    lines=text.split('\n');width=max(16,12*max(map(len,lines)));height=max(25,25*len(lines))
    return {'id':uuid4().hex,'type':'text','x':x,'y':y,'width':width,'height':height,'angle':0,
            'strokeColor':'#1e1e1e','backgroundColor':'transparent','fillStyle':'solid','strokeWidth':2,'strokeStyle':'solid',
            'roughness':0,'opacity':100,'groupIds':[],'frameId':None,'roundness':None,'seed':secrets.randbelow(2**30),
            'version':1,'versionNonce':secrets.randbelow(2**30),'isDeleted':False,'boundElements':None,
            'updated':int(time.time()*1000),'link':None,'locked':False,'fontSize':20,'fontFamily':3,
            'text':text,'originalText':text,'textAlign':'left','verticalAlign':'top','containerId':None,'autoResize':True,'lineHeight':1.25}


def _texts(lines,position,existing):
    if not 1<=len(lines)<=24:refuse()
    # The exact public review must include ordinary native z-order. Otherwise
    # Excalidraw mints missing indices and revision metadata on receipt, and
    # the next ordinary save differs from the authoritative accepted board.
    try:indices=append_native_indices(existing,len(lines))
    except NativeOrderError:refuse('ASSISTANCE_BOARD_UNSETTLED','The ordinary board order is not settled. Resolve its save/reload recovery before adding text.')
    y=position.y;out=[]
    for text,index in zip(lines,indices):
        obj=_native_text(text,position.x,y);obj['index']=index;out.append(obj);y+=obj['height']+16
    return out


def _box(raw):
    """Conservative ordinary board-space occupancy, not rendered model markup.
    Never move existing objects; use actual native/graph dimensions, and a
    bounded conservative equation-card estimate for its presentation text.
    """
    if raw.get('isDeleted'):return None
    if 'placement' in raw:
        box=raw['placement'];x,y,w,h=(box[k] for k in ('x','y','width','height'))
        return (x,y,x+w,y+h)
    x,y=raw.get('x',0),raw.get('y',0)
    if raw.get('type')=='equation':
        scale=raw.get('scale',1)
        # Equation cards are DOM measured by the ordinary UI; TeX has no
        # server font metrics. Deliberately allow extra room for wide glyphs
        # and fractions. Rotation uses a conservative containing square.
        w=max(128,28*len(raw.get('latex','')))*scale
        h=128*scale
        if raw.get('rotation',0):
            extent=math.hypot(w,h);return (x-extent,y-extent,x+extent,y+extent)
    else:
        w,h=raw.get('width',0),raw.get('height',0)
        angle=raw.get('angle',0)
        if angle:
            rw=abs(math.cos(angle))*w+abs(math.sin(angle))*h
            rh=abs(math.sin(angle))*w+abs(math.cos(angle))*h
            x+=(w-rw)/2;y+=(h-rh)/2;w=rw;h=rh
    return (min(x,x+w),min(y,y+h),max(x,x+w),max(y,y+h))


def _fit_public_items(items,base):
    # Keep the teacher's proposed viewport origin when free. Each native
    # group retains its internal layout. Place a collision below the existing
    # obstruction; after bounded passes, try below the complete scene. Never
    # shift another object or modify the reviewed geometry after confirmation.
    rows=[json.loads(item.payload) for item in items]
    boxes=[_box(raw) for raw in rows]
    x=min(b[0] for b in boxes);y=min(b[1] for b in boxes)
    w=max(b[2] for b in boxes)-x;h=max(b[3] for b in boxes)-y
    occupied=[b for raw in [*base[1],*base[2],*base[3]] if (b:=_box(raw)) is not None]
    gap=24;top=y
    def collisions(at):
        return [b for b in occupied if x+w+gap>b[0] and x<b[2]+gap and at+h+gap>b[1] and at<b[3]+gap]
    for _ in range(64):
        overlap=collisions(top)
        if not overlap:break
        top=max(b[3] for b in overlap)+gap
    else:
        top=max((b[3] for b in occupied),default=y)+gap
    if collisions(top) or any(not math.isfinite(v) or abs(v)>limits.BOARD_MAX_ABS_COORDINATE for v in (x,top,x+w,top+h)):
        refuse('ASSISTANCE_NO_FREE_PLACEMENT','No safe space is available at this position. Move to a clear part of the classroom and review again.')
    dy=top-y
    if not dy:return items
    result=[]
    for item,raw in zip(items,rows):
        if 'placement' in raw:raw['placement']['y']=top+(raw['placement']['y']-y)
        else:raw['y']=top+(raw['y']-y)
        result.append(_item(item.kind,raw))
    return result


def _preflight(room_id,user_id,room_code,items,operation_id,base):
    _,elements,equations,graphs,annotations,board_revision,evidence=base
    kind=items[0].kind;raw=[json.loads(i.payload) for i in items];ids=[i.object_id for i in items]
    if any(r.get('id')!=i.object_id for r,i in zip(raw,items)):refuse()
    existing_ids={obj.get('id') for obj in [*elements,*equations,*graphs,*annotations]}
    if existing_ids.intersection(ids) or room_manager.object_operation(room_id,operation_id) is not None or room_manager.get_board_operation(room_id,operation_id) is not None:refuse()
    if len(elements)+len(equations)+len(graphs)+len(annotations)+len(raw)>limits.BOARD_MAX_ELEMENTS or len(graphs)>limits.GRAPH_MAX_PER_LESSON or len(annotations)>limits.GRAPH_ANNOTATION_MAX_PER_ROOM:
        refuse('ASSISTANCE_BOARD_LIMIT','This room is at its content limit. Nothing was added.')
    if room_manager.serialized_size(elements)>limits.BOARD_UPDATE_MAX_BYTES:refuse('ASSISTANCE_BOARD_LIMIT','The existing board exceeds its message limit. Nothing was added.')
    if kind=='graph':
        if len(graphs)>=limits.GRAPH_MAX_PER_LESSON or len(raw)!=1 or validate_any_graph(raw[0]):refuse('ASSISTANCE_GRAPH_LIMIT','The graph is invalid or the lesson graph limit has been reached.')
        graph=raw[0];revision=room_manager.get_graph_revision(room_id)+1
        body={'graph':graph,'graphRevision':revision,'acknowledged':True,'operationId':operation_id}
        if room_manager.serialized_size(body)>graph_event_max_bytes(graph):refuse('ASSISTANCE_BOARD_LIMIT','The graph exceeds its message limit.')
        projected=room_manager.projected_state_bytes(room_id,extra_graph=graph);event='GRAPH_CREATED';prospective=None
    elif kind=='equation':
        if len(raw)!=1:refuse()
        equation=raw[0];valid,normalized,_=validate_latex_expression(equation['latex'])
        if not valid or normalized!=equation['latex']:refuse()
        revision=evidence['revisions']['equations']+1
        body={'equation':equation,'acknowledged':True,'operationId':operation_id};projected=room_manager.projected_state_bytes(room_id,extra_equation=equation);event='EQUATION_CREATED';prospective=None
    elif kind=='text':
        try:
            validate_board_elements(raw)
            merged=merge_board_elements(elements,raw,ids)
            if merged.conflict_ids or set(merged.changed_ids)!=set(ids):raise ValueError('Invalid insertion')
            prospective=validate_board_elements(merged.elements)
        except (ValueError,BoardSyncError):refuse('ASSISTANCE_BOARD_LIMIT','The complete selection cannot fit the ordinary board.')
        if room_manager.serialized_size(prospective)>limits.BOARD_UPDATE_MAX_BYTES:refuse('ASSISTANCE_BOARD_LIMIT','The complete selection exceeds the board message limit.')
        revision=board_revision+1;body={'elements':prospective,'version':revision,'boardRevision':revision,'operationId':operation_id,'mode':'merge','changedIds':ids}
        projected=room_manager.projected_state_bytes(room_id,board=prospective);event='BOARD_UPDATE'
    else:refuse()
    frame={'type':event,'roomId':room_code,'senderId':user_id,'payload':body}
    if projected>limits.ROOM_SNAPSHOT_MAX_BYTES or room_manager.serialized_size(frame)>limits.WS_MAX_MESSAGE_BYTES:refuse('ASSISTANCE_BOARD_LIMIT','The complete selection exceeds the room snapshot or message limit.')
    return frame,revision,prospective


def build_review(snapshot,request,expiry,room_id,user_id,room_code):
    _active(room_id,user_id);base=_base(room_id);_source_refs(request,base[1],base[2]);outcome=snapshot.outcome;operation_id=uuid4().hex
    if request.projection.kind=='graph':items=[_item('graph',_graph(outcome,request.position,user_id,len(base[3])))]
    elif request.projection.kind=='answer':
        equation=_equation_answer(outcome,request.position)
        items=[_item('equation',equation)] if equation is not None else [_item('text',obj) for obj in _texts(_answer_lines(outcome),request.position,base[1])]
    else:items=[_item('text',obj) for obj in _texts(_step_lines(outcome,request.projection),request.position,base[1])]
    items=_fit_public_items(items,base)
    _preflight(room_id,user_id,room_code,items,operation_id,base)
    digest=canonical_digest([i.model_dump(mode='json') for i in items])
    return PlacementReview(request_id=request.request_id,ticket_id=uuid4().hex,operation_id=operation_id,target=request.target,projection=request.projection.kind,items=items,public_digest=digest,expires_at=expiry),base[0]


def apply_review(snapshot,request,review,expected_base,room_id,user_id,room_code,mark_native_content):
    _active(room_id,user_id);base=_base(room_id);_source_refs(request,base[1],base[2])
    if base[0]!=expected_base:refuse('ASSISTANCE_BOARD_CHANGED','The shared board changed. Review a new public preview before adding.')
    frame,revision,prospective=_preflight(room_id,user_id,room_code,review.items,review.operation_id,base)
    operation_id=review.operation_id;event=frame['type'];kind=review.items[0].kind;body=frame['payload'];ids=[i.object_id for i in review.items]
    # From this point the ordinary mutation is committed as one event-loop
    # turn. No await, alternative save, or cross-layer rollback.
    from app.websocket.router import _lifecycle_digest
    if kind=='graph':
        graph=body['graph'];actual=room_manager.put_graph(room_id,graph,created=True);assert actual==revision
        room_manager.forget_graph_operations(room_id,graph['id'])
        room_manager.remember_object_operation(room_id,operation_id,event=event,object_id=graph['id'],digest=_lifecycle_digest(event,{'graph':graph,'restore':False,'restoreDeletionId':None}),result={'graph':graph,'graphRevision':revision,'graphAnnotationRevision':None})
    elif kind=='equation':
        equation=body['equation'];room_manager.add_equation(room_id,equation)
        room_manager.remember_object_operation(room_id,operation_id,event=event,object_id=equation['id'],digest=_lifecycle_digest(event,{'equation':equation,'restore':False}),result={'equation':equation})
    else:
        # Same existing metadata indicating the room has held native content;
        # no second durable lesson save or second source of the scene.
        mark_native_content()
        actual=room_manager.update_snapshot(room_id,prospective);assert actual==revision
        room_manager.remember_board_operation(room_id,operation_id,{'digest':board_operation_digest([json.loads(i.payload) for i in review.items],mode='merge',base_revision=base[5],kind='edit'),'revision':revision,'applied':True,'mode':'merge','changedIds':ids,'conflictIds':[]})
    return PlacementReceipt(request_id=review.request_id,ticket_id=review.ticket_id,operation_id=operation_id,status='accepted_live',object_ids=ids,layer=kind,accepted_revision=revision),frame


def current_receipt(review,receipt,room_id,user_id):
    _active(room_id,user_id)
    if receipt.layer=='graph':rows=room_manager.get_graphs(room_id)
    elif receipt.layer=='equation':rows=room_manager.get_equations(room_id)
    else:rows=room_manager.get_snapshot(room_id)[0]
    current={r['id']:r for r in rows if not r.get('isDeleted')}
    status='accepted_live'
    if any(i.object_id not in current for i in review.items):status='accepted_then_removed'
    elif any(_json(current[i.object_id])!=i.payload for i in review.items):status='accepted_then_changed'
    return receipt.model_copy(update={'status':status,'duplicate':True})
