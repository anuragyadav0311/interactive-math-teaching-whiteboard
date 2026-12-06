"""The graph annotation contract, on its own.

These are the rules the socket handler and the lesson save both depend on, tested
without a socket so a failure says which rule broke rather than which frame was
dropped.
"""

from __future__ import annotations

import uuid

import pytest

from app.core import limits
from app.graphs.annotations import (
    canonical_annotation,
    parse_annotation,
    total_points,
    validate_annotation,
    validate_collection,
)


def new_annotation_id() -> str:
    return f"ann_{uuid.uuid4()}"


def new_graph_id() -> str:
    return f"grf_{uuid.uuid4()}"


def annotation(**overrides) -> dict:
    data = {
        "id": new_annotation_id(),
        "graphId": new_graph_id(),
        "kind": "pen",
        "authorId": "usr_placeholder",
        "authorName": "Placeholder",
        "color": "#2563eb",
        "width": 2,
        "points": [[0, 0], [1, 1], [2, 4]],
    }
    data.update(overrides)
    return data


def test_a_pen_stroke_is_valid() -> None:
    assert validate_annotation(annotation()) == []


@pytest.mark.parametrize(
    "kind",
    ["pen", "highlight", "line", "arrow", "rectangle", "ellipse"],
)
def test_every_stored_shape_kind_needs_two_points(kind: str) -> None:
    assert validate_annotation(annotation(kind=kind, points=[[0, 0], [1, 1]])) == []
    assert validate_annotation(annotation(kind=kind, points=[[0, 0]])) != []


def test_a_text_annotation_needs_one_anchor_and_some_text() -> None:
    assert (
        validate_annotation(annotation(kind="text", points=[[1, 2]], text="asymptote"))
        == []
    )
    assert validate_annotation(annotation(kind="text", points=[[1, 2]])) != []
    assert (
        validate_annotation(annotation(kind="text", points=[[1, 2]], text="   ")) != []
    )
    assert (
        validate_annotation(
            annotation(kind="text", points=[[1, 2], [3, 4]], text="x")
        )
        != []
    )


def test_only_text_carries_text() -> None:
    """A pen stroke with text would store data no renderer reads."""
    assert validate_annotation(annotation(text="hello")) != []


@pytest.mark.parametrize("kind", ["laser", "eraser", "scribble", ""])
def test_transient_and_unknown_kinds_are_refused(kind: str) -> None:
    """The laser is a pointer effect and the eraser a gesture; neither is stored."""
    assert validate_annotation(annotation(kind=kind)) != []


def test_an_id_must_be_a_prefixed_uuid4() -> None:
    assert validate_annotation(annotation(id="ann_not-a-uuid")) != []
    assert validate_annotation(annotation(id=str(uuid.uuid4()))) != []


def test_the_graph_id_must_be_a_graph_id() -> None:
    assert validate_annotation(annotation(graphId="grf_nope")) != []


def test_colour_and_width_are_bounded() -> None:
    assert validate_annotation(annotation(color="blue")) != []
    assert validate_annotation(annotation(width=0)) != []
    assert validate_annotation(annotation(width=1000)) != []


def test_non_finite_coordinates_are_refused() -> None:
    """NaN would be stored as a bare literal that JSON.parse refuses."""
    assert validate_annotation(annotation(points=[[0, 0], [float("nan"), 1]])) != []
    assert validate_annotation(annotation(points=[[0, 0], [float("inf"), 1]])) != []


def test_a_coordinate_outside_the_reachable_range_is_refused() -> None:
    bound = limits.GRAPH_ANNOTATION_MAX_COORDINATE
    assert validate_annotation(annotation(points=[[0, 0], [bound + 1, 1]])) != []
    assert validate_annotation(annotation(points=[[0, 0], [bound, 1]])) == []


def test_a_point_must_be_a_pair_of_numbers() -> None:
    assert validate_annotation(annotation(points=[[0, 0], [1]])) != []
    assert validate_annotation(annotation(points=[[0, 0], ["abc", 2]])) != []
    # pydantic's lax mode coerces `"1"` and `true` to 1.0 before the validator
    # runs. That is accepted rather than refused: the stored value is a float
    # either way, and the properties that matter — finite and inside the reachable
    # range — are checked after coercion.
    assert validate_annotation(annotation(points=[[0, 0], ["1", 2]])) == []


def test_unknown_keys_are_refused() -> None:
    """A typo must be a rejection, not a silently dropped field."""
    assert validate_annotation(annotation(strokeWidth=3)) != []


def test_a_stroke_cannot_exceed_the_point_budget() -> None:
    too_many = [[0, 0] for _ in range(limits.GRAPH_ANNOTATION_MAX_POINTS_PER_STROKE + 1)]
    assert validate_annotation(annotation(points=too_many)) != []


def test_authorship_is_server_authored() -> None:
    """A client cannot attribute a mark to someone else."""
    canonical = canonical_annotation(
        parse_annotation(annotation(authorId="usr_someone_else", authorName="Them")),
        author_id="usr_me",
        author_name="Me",
        created_at="2026-12-05T00:00:00Z",
    )
    assert canonical["authorId"] == "usr_me"
    assert canonical["authorName"] == "Me"
    assert canonical["createdAt"] == "2026-12-05T00:00:00Z"


def test_the_stored_form_keeps_points_as_pairs() -> None:
    """Pairs cost about a third of objects; this is the size-sensitive path."""
    canonical = canonical_annotation(
        parse_annotation(annotation()), author_id="u", author_name="n", created_at="t"
    )
    assert canonical["points"] == [[0, 0], [1, 1], [2, 4]]


def test_total_points_adds_every_annotation() -> None:
    assert total_points([annotation(), annotation()]) == 6
    assert total_points([]) == 0
    assert total_points([{"points": "nonsense"}]) == 0


class TestCollection:
    def test_an_empty_collection_is_valid(self) -> None:
        assert validate_collection([]) == []
        assert validate_collection(None) == []

    def test_a_non_list_is_refused(self) -> None:
        assert validate_collection({"id": "x"}) != []

    def test_duplicate_ids_are_refused(self) -> None:
        first = annotation()
        assert validate_collection([first, dict(first)]) != []

    def test_every_item_is_checked_and_all_errors_are_reported(self) -> None:
        errors = validate_collection([annotation(kind="laser"), annotation(kind="laser")])
        assert len(errors) == 2

    def test_the_aggregate_count_is_bounded(self) -> None:
        too_many = [annotation() for _ in range(limits.GRAPH_ANNOTATION_MAX_PER_ROOM + 1)]
        assert validate_collection(too_many) != []

    def test_the_aggregate_point_budget_is_bounded(self) -> None:
        """A save is the one request that can introduce thousands at once."""
        per_stroke = limits.GRAPH_ANNOTATION_MAX_POINTS_PER_STROKE
        points = [[0, 0] for _ in range(per_stroke)]
        count = limits.GRAPH_ANNOTATION_MAX_TOTAL_POINTS // per_stroke + 1
        errors = validate_collection([annotation(points=points) for _ in range(count)])
        assert any("points in total" in message for message in errors)



def test_version_two_coordinate_spaces_are_strictly_discriminated() -> None:
    graph_id = f"grf_{uuid.uuid4()}"
    scene_id = f"scn_{uuid.uuid4()}"
    base = {
        "id": f"ann_{uuid.uuid4()}", "graphId": graph_id, "schemaVersion": 2,
        "coordinateSpace": "graph-data", "kind": "pen", "color": "#2563eb",
        "width": 2, "points": [[0.25, 0.5], [0.75, 0.5]],
    }
    assert validate_annotation(base) == []
    screen = {**base, "graphId": scene_id, "coordinateSpace": "scene-screen"}
    assert validate_annotation(screen) == []
    surface = {**screen, "coordinateSpace": "scene-surface", "surfaceId": "obj_surface"}
    assert validate_annotation(surface) == []
    for invalid in (
        {**base, "graphId": scene_id},
        {**screen, "graphId": graph_id},
        {**screen, "points": [[0, 0], [1.01, 0]]},
        {**screen, "points": [[0, 0], [True, 0]]},
        {**surface, "surfaceId": None},
        {**surface, "schemaVersion": 1},
        {**base, "coordinateSpace": "pixels"},
        {**base, "schemaVersion": 999},
    ):
        assert validate_annotation(invalid)
