"""The math path cannot execute code, and the backend cannot draw.

Two structural claims, asserted against the source rather than trusted:

1. **No evaluator of code.** The parser and the 3D evaluator never call ``eval``,
   ``exec``, ``compile``, ``__import__``, ``importlib`` or ``getattr`` on anything
   derived from user input. The grammar is a whitelist and the evaluator is a switch
   over the node kinds it produces, so there is no path from an expression to a
   Python object.

2. **The 3D package does not import a renderer.** There is no renderer in this
   repository's backend and there should not be: the server validates, the client
   draws. A ``matplotlib`` or ``pyvista`` import appearing here would be the start of
   two geometry implementations.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[1]
MATH_FILES = [
    BACKEND / "app/graphs/grammar.py",
    BACKEND / "app/graphs/parser.py",
    BACKEND / "app/graph3d/evaluate.py",
    BACKEND / "app/graph3d/geometry.py",
    BACKEND / "app/graph3d/validate.py",
    BACKEND / "app/graph3d/events.py",
    BACKEND / "app/graph3d/schemas.py",
]

FORBIDDEN_CALLS = {"eval", "exec", "compile", "__import__", "getattr", "setattr", "globals", "locals"}
FORBIDDEN_MODULES = {"importlib", "subprocess", "pickle", "marshal", "ctypes"}


def _tree(path: Path) -> ast.Module:
    return ast.parse(path.read_text(), filename=str(path))


@pytest.mark.parametrize("path", MATH_FILES, ids=lambda path: path.name)
def test_no_executable_code_construct(path: Path) -> None:
    for node in ast.walk(_tree(path)):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            assert node.func.id not in FORBIDDEN_CALLS, (
                f"{path.name} calls {node.func.id}() at line {node.lineno}"
            )
        if isinstance(node, ast.Import):
            for alias in node.names:
                assert alias.name.split(".")[0] not in FORBIDDEN_MODULES, (
                    f"{path.name} imports {alias.name}"
                )
        if isinstance(node, ast.ImportFrom) and node.module:
            assert node.module.split(".")[0] not in FORBIDDEN_MODULES, (
                f"{path.name} imports from {node.module}"
            )


@pytest.mark.parametrize("path", MATH_FILES, ids=lambda path: path.name)
def test_no_renderer_import(path: Path) -> None:
    for node in ast.walk(_tree(path)):
        modules: list[str] = []
        if isinstance(node, ast.Import):
            modules.extend(alias.name for alias in node.names)
        if isinstance(node, ast.ImportFrom) and node.module:
            modules.append(node.module)
        for module in modules:
            root = module.split(".")[0]
            assert root not in {"matplotlib", "pyvista", "plotly", "vtk", "PIL"}, (
                f"{path.name} imports a renderer: {module}"
            )


def test_the_grammar_is_the_whitelist() -> None:
    """Every function the evaluator can call is declared in the grammar.

    A function reachable from the evaluator but absent from ``FUNCTIONS`` would be
    invisible to the parser's error messages and to the documentation, and would let
    an expression reach behaviour nobody reviewed.
    """
    from app.graph3d.evaluate import _FUNCTIONS
    from app.graphs.grammar import FUNCTIONS

    assert set(_FUNCTIONS) == set(FUNCTIONS)


def test_the_evaluator_covers_every_node_the_parser_emits() -> None:
    """A node kind the parser can build and the evaluator cannot walk is a gap."""
    parser_source = (BACKEND / "app/graphs/parser.py").read_text()
    emitted = {
        kind
        for kind in ("num", "const", "var", "param", "neg", "bin", "call")
        if f'("{kind}"' in parser_source
    }
    evaluator_source = (BACKEND / "app/graph3d/evaluate.py").read_text()
    handled = {
        kind
        for kind in ("num", "const", "var", "param", "neg", "bin", "call")
        if f'"{kind}"' in evaluator_source
    }
    assert emitted == handled, f"parser emits {emitted}, evaluator handles {handled}"
