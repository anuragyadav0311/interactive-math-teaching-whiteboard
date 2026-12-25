import math,time
import pytest
from app.assistance.ink_smooth import smooth_moves,apply_ink_moves

POINTS=[[0,0],[10,10],[20,9],[30,11],[40,9],[50,11],[60,8],[70,10],[80,0]]

def test_fixed_point_weighting_source_and_glyph_guards():
    original=[p[:] for p in POINTS]
    moves=smooth_moves(POINTS,[],0,100)
    assert moves==[[2,5081,2436],[4,10240,2483]]
    result=apply_ink_moves(POINTS,moves)
    assert result[0]==POINTS[0] and result[-1]==POINTS[-1] and len(result)==len(POINTS) and POINTS==original
    assert smooth_moves(POINTS,[],0,0)==[]
    assert smooth_moves([[0,0],[1,1],[2,0]],[],0,100)==[]
    assert smooth_moves([[0,0],[10,.1],[20,0],[30,.2],[40,0]],[],0,100)==[]
    for symbol in [[[0,0],[1,1],[2,0],[2,1],[0,1]],[[0,0],[4,0],[8,0],[12,0],[16,0]],[[0,0],[1,3],[3,5],[1,7],[4,9]],[[0,0],[6,8],[12,0],[8,4],[2,2]]]:assert smooth_moves(symbol,[],0,100)==[]

def test_pressure_rotation_disconnected_and_extra_point_coordinate_preserved():
    pressure=[.4,.4,.95,.4,.4,.4,.4,.4,.4]
    assert not any(m[0]==2 for m in smooth_moves(POINTS,pressure,0,100))
    result=apply_ink_moves([p+[i/10] for i,p in enumerate(POINTS)],smooth_moves(POINTS,[],.72,100))
    assert [p[2] for p in result]==[i/10 for i in range(len(POINTS))]
    def support(rows,i):
        return max(p[0]*math.cos(.72+i*math.pi/2)+p[1]*math.sin(.72+i*math.pi/2) for p in rows)
    for i in range(4):assert support(result,i)==pytest.approx(support(POINTS,i),abs=1e-9)
    assert not any(m[0] in (2,3) for m in smooth_moves([[0,0],[10,1],[20,0],[100,10],[110,12],[120,10],[130,0]],[],0,100))
    with pytest.raises(ValueError):smooth_moves([[0,0],[math.nan,1]],[],0,100)

def test_long_bounded_strokes():
    long=[[i*.5,math.sin(i/10)*8+(i%3)*.01] for i in range(10000)]
    timings=[]
    for _ in range(5):
        start=time.monotonic();out=apply_ink_moves(long,smooth_moves(long,[],0,100));timings.append((time.monotonic()-start)*1000)
        assert len(out)==10000 and out[0]==long[0] and out[-1]==long[-1]
    ordered=sorted(timings)
    print('S10_SYNTHETIC_10K_PY_MS',{'samples':timings,'p50':ordered[2],'p95':ordered[4]})
    assert ordered[4]<1000
    with pytest.raises(ValueError):smooth_moves(long+[[0,0]],[],0,100)
