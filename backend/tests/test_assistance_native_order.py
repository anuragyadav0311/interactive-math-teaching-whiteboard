"""Append-only native placement index compatibility with pinned fractional-indexing."""
import pytest
from app.assistance.native_order import append_native_indices, NativeOrderError


@pytest.mark.parametrize('last,expected', [
    (None, 'a0'), ('a0', 'a1'), ('a0V', 'a1'), ('a9', 'aA'), ('aZ', 'aa'),
    ('az', 'b00'), ('bzz', 'c000'), ('Yzz', 'Z0'), ('Zz', 'a0'),
    ('z'+'z'*26, 'z'+'z'*26+'V'), ('z'+'z'*26+'z', 'z'+'z'*27+'V'),
    ('z'+'z'*26+'V', 'z'+'z'*26+'l'),
])
def test_append_matches_pinned_fractional_indexing_examples(last,expected):
    assert append_native_indices([] if last is None else [{'id':'existing','index':last}],1)==[expected]


def test_append_respects_existing_order_tombstones_and_never_mutates_existing_rows():
    elements=[{'id':'existing','index':'a0','version':3}, {'id':'tomb','index':'a0V','isDeleted':True,'version':4}]
    frozen=[dict(row) for row in elements]
    assert append_native_indices(elements,3)==['a1','a2','a3']
    assert elements==frozen
    many=append_native_indices([{'index':'az'}],24)
    assert many[0]=='b00' and len(set(many))==24 and many==sorted(many)


@pytest.mark.parametrize('elements', [
    [{'id':'missing'}], [{'index':'a'}], [{'index':'a0V0'}], [{'index':'aø'}],
    [{'index':'A'+'0'*26}], [{'index':'a0'},{'index':'a0'}],
    [{'index':'a2'},{'index':'a1'}], [{'index':'z'*64}],
])
def test_invalid_ambiguous_or_exhausted_order_refuses_without_touching_legacy_rows(elements):
    frozen=[dict(e) for e in elements]
    with pytest.raises(NativeOrderError):append_native_indices(elements,1)
    assert elements==frozen
