"""No test may be shadowed, vacuous or silently not run.

Python resolves a second definition of the same name by discarding the first, so
a duplicated test does not fail — it disappears. `test_lessons.py` carried two
byte-identical pairs for several batches: the collected count was unchanged, the
suite stayed green, and the only symptom was that two tests existed twice on
paper and once in reality. A count comparison cannot see this, which is why the
guard is static: it reads the syntax tree, not the collection.

The checks below are deliberately narrow. They catch the shapes that hide work —
a name defined twice, an assertion that cannot fail, a test body that is only
`pass` — and nothing that depends on judgement.
"""

from __future__ import annotations

import ast
from collections import Counter
from pathlib import Path

import pytest

TESTS_DIR = Path(__file__).resolve().parent


def _test_modules() -> list[Path]:
    return sorted(
        path for path in TESTS_DIR.glob("*.py") if path.name != Path(__file__).name
    )


def _duplicate_definitions(tree: ast.Module) -> list[tuple[str, int]]:
    """Names defined more than once in the same scope: module, or one class.

    A method name repeated across two different classes is legitimate, which is
    why each class body is counted separately rather than the file as a whole.
    """
    duplicates: list[tuple[str, int]] = []

    def scan(body: list[ast.stmt], scope: str) -> None:
        counts = Counter(
            node.name
            for node in body
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        )
        duplicates.extend(
            (f"{scope}{name}", count) for name, count in counts.items() if count > 1
        )

    scan(tree.body, "")
    for node in tree.body:
        if isinstance(node, ast.ClassDef):
            scan(node.body, f"{node.name}.")
    return duplicates


def test_no_module_defines_the_same_function_twice() -> None:
    offenders: list[str] = []
    for path in _test_modules():
        tree = ast.parse(path.read_text(), filename=str(path))
        for name, count in _duplicate_definitions(tree):
            offenders.append(f"{path.name}: {name} defined {count} times")
    assert offenders == [], "; ".join(offenders)


def test_no_test_asserts_something_that_cannot_fail() -> None:
    """`assert True` and `assert 1` are not checks; they are the appearance of one."""
    offenders: list[str] = []
    for path in _test_modules():
        tree = ast.parse(path.read_text(), filename=str(path))
        for node in ast.walk(tree):
            if not isinstance(node, ast.Assert):
                continue
            test = node.test
            constant = None
            if isinstance(test, ast.Constant):
                constant = test.value
            elif (
                isinstance(test, ast.Compare)
                and len(test.ops) == 1
                and isinstance(test.ops[0], ast.Eq)
                and isinstance(test.left, ast.Constant)
                and isinstance(test.comparators[0], ast.Constant)
                and test.left.value == test.comparators[0].value
            ):
                constant = True
            if constant:
                offenders.append(f"{path.name}:{node.lineno} asserts a constant")
    assert offenders == [], "; ".join(offenders)


def test_no_test_body_is_only_pass() -> None:
    """A test whose body is `pass` (or a docstring and `pass`) verifies nothing."""
    offenders: list[str] = []
    for path in _test_modules():
        tree = ast.parse(path.read_text(), filename=str(path))
        for node in ast.walk(tree):
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            if not node.name.startswith("test"):
                continue
            body = list(node.body)
            if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant):
                body = body[1:]  # a docstring is not a body
            if len(body) == 1 and isinstance(body[0], ast.Pass):
                offenders.append(f"{path.name}:{node.lineno} {node.name}")
    assert offenders == [], "; ".join(offenders)


def test_the_guard_itself_catches_a_shadowed_definition(tmp_path: Path) -> None:
    """A guard that cannot fail is the thing it is meant to prevent."""
    sample = ast.parse(
        "def test_x():\n    assert 1\n"
        "def test_x():\n    assert 2\n"
    )
    assert _duplicate_definitions(sample) == [("test_x", 2)]


def test_every_test_file_is_importable_as_a_module_name() -> None:
    """A file that is not named `test_*.py` is not collected; it must not exist."""
    strays = [
        path.name
        for path in TESTS_DIR.glob("*.py")
        if not path.name.startswith(("test_", "conftest", "_"))
        and path.name not in {
            "api_helpers.py",
            "graph_helpers.py",
            "lesson_probe.py",
            "smtp_relay.py",
            "ws_helpers.py",
        }
    ]
    assert strays == [], f"helper modules that look like tests: {strays}"
