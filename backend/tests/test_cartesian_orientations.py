"""Shared analytical Cartesian orientation cases and JSON compatibility."""
import json
import math
from pathlib import Path

import pytest

from app.graph3d.evaluate import evaluate
from app.graphs.parser import parse_expression
from app.graphs.schemas import GraphSpec
from app.graphs.validate import canonical_spec, validate_graph_spec
from graph_helpers import curve, graph_spec

CASES = json.loads((Path(__file__).parent / 'fixtures' / 'cartesian-orientations.json').read_text())


@pytest.mark.parametrize('case', CASES, ids=lambda case: case['expression'])
def test_shared_cartesian_reference(case):
    variable = case['variable']
    bindings = case['parameters']
    spec = graph_spec(curves=[curve(case['expression'], independentVariable=variable)],
                      parameters=[{'name': name, 'value': value} for name, value in bindings.items()])
    assert validate_graph_spec(spec) == []
    ast = parse_expression(case['expression'], bindings, (variable,)).ast
    for x, y in case['points']:
        independent, expected = (x, y) if variable == 'x' else (y, x)
        assert evaluate(ast, {variable: independent}, bindings) == pytest.approx(expected)
    if 'undefinedAt' in case:
        assert not math.isfinite(evaluate(ast, {variable: case['undefinedAt']}, bindings))


def test_orientation_roundtrip_and_validation():
    spec = graph_spec(curves=[curve('x^2'), curve('3', curve_id='cur_b', independentVariable='y')])
    assert validate_graph_spec(spec) == []
    canonical = canonical_spec(GraphSpec.model_validate(spec), meta={})
    assert 'independentVariable' not in canonical['definition']['curves'][0]
    assert canonical['definition']['curves'][1]['independentVariable'] == 'y'
    assert canonical['definition']['curves'][1]['id'] == 'cur_b'
    for expression, variable in [('x', 'y'), ('y', 'x'), ('y', 'z')]:
        assert validate_graph_spec(graph_spec(curves=[curve(expression, independentVariable=variable)]))
    legacy = graph_spec(curves=[curve('x+y')], parameters=[{'name': 'y', 'value': 2}])
    assert validate_graph_spec(legacy) == []
    legacy['definition']['curves'].append(curve('y', curve_id='cur_b', independentVariable='y'))
    assert validate_graph_spec(legacy)
