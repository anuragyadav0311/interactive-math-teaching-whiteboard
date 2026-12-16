"""Request/response contracts for durable lessons.

Everything a client sends is untrusted: the board payload is validated for
shape, size, element count and finite numbers here, before it can reach the
database. The stored JSON carries its own ``schema_version`` so a future payload
(graphs, later milestones) can be added without another database migration.
"""

from datetime import datetime
from math import isfinite
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core import limits
from app.graphs.annotations import validate_collection

# Bumped when the stored JSON shape changes in a way older readers cannot handle.
# Version 2 adds ``graphs`` (M7). Version 3 adds ``graph_annotations`` (M8.3.5).
# Older payloads are still accepted, and are *preserved* rather than upgraded: see
# ``validate_payload`` and ``save_lesson``.
CURRENT_LESSON_SCHEMA_VERSION = 3
SUPPORTED_LESSON_SCHEMA_VERSIONS = frozenset({1, 2, CURRENT_LESSON_SCHEMA_VERSION})

# The version that first introduced each collection. These are *thresholds*, not
# aliases for CURRENT: "replaced when the payload is at least as new as this
# collection" is the rule, and pinning it to CURRENT would silently stop a
# version-2 client from replacing its graphs the moment a version-3 field is
# added. That is the bug this constant exists to prevent.
GRAPHS_SCHEMA_VERSION = 2
ANNOTATIONS_SCHEMA_VERSION = 3

# Mirrors the live-board ceilings so a saved lesson can never be larger than a
# board the server would accept over the WebSocket.
MAX_ELEMENTS = 5_000
MAX_PAYLOAD_BYTES = 4_000_000
MAX_NOTES_LENGTH = 20_000
MAX_TITLE_LENGTH = 160
MAX_GRAPHS = limits.GRAPH_MAX_PER_LESSON


# Bounds that stop a hostile payload from exhausting the parser or the database.
# 24 levels is far deeper than any Excalidraw element; a free-draw ``points``
# array is 3.
MAX_JSON_DEPTH = 24
MAX_JSON_VALUES = 200_000


def assert_json_safe(
    value: Any,
    path: str,
    *,
    depth: int = 0,
    counter: list[int] | None = None,
) -> None:
    """Reject anything that is not a finite, bounded JSON value.

    The check has to recurse: ``x: NaN`` at the top level was caught before, but
    ``points: [[0, NaN]]`` and ``customData: {"scale": Infinity}`` were not, and
    Python's encoder writes those as the bare literals ``NaN`` / ``Infinity`` —
    JSON that the browser's ``JSON.parse`` refuses, making the lesson unreadable.
    """
    if counter is None:
        counter = [0]
    if depth > MAX_JSON_DEPTH:
        raise ValueError(f"{path} is nested more than {MAX_JSON_DEPTH} levels deep")
    counter[0] += 1
    if counter[0] > MAX_JSON_VALUES:
        raise ValueError(f"payload holds more than {MAX_JSON_VALUES} values")

    if isinstance(value, float):
        if not isfinite(value):
            raise ValueError(f"{path} must be a finite number")
        return
    if value is None or isinstance(value, (bool, int, str)):
        return
    if isinstance(value, (list, tuple)):
        for index, item in enumerate(value):
            assert_json_safe(item, f"{path}[{index}]", depth=depth + 1, counter=counter)
        return
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise ValueError(f"{path} has a non-string key")
            assert_json_safe(item, f"{path}.{key}", depth=depth + 1, counter=counter)
        return
    raise ValueError(f"{path} is not a JSON value ({type(value).__name__})")


class SceneItem(BaseModel):
    """One Excalidraw element or one equation object.

    Extra keys are preserved: the renderer owns the element shape, and pinning it
    here would mean a new Excalidraw field breaks saving. What is *not* delegated
    is safety: every value is walked for finiteness, depth and count.
    """

    model_config = ConfigDict(extra="allow")

    id: str = Field(min_length=1, max_length=128)

    @field_validator("id")
    @classmethod
    def _no_blank_id(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("id must not be blank")
        return value

    def check_values(self) -> None:
        assert_json_safe(self.model_dump(), "element")


class LessonSaveRequest(BaseModel):
    """A full replacement of the saved board.

    There is no partial update: the client always sends the whole scene, which is
    what the WebSocket protocol already does.
    """

    title: str | None = Field(default=None, max_length=MAX_TITLE_LENGTH)
    elements: list[SceneItem] = Field(default_factory=list)
    equations: list[SceneItem] = Field(default_factory=list)
    graphs: list[dict[str, Any]] = Field(default_factory=list)
    # Marks drawn over graphs. Version 3 only: a version-2 payload omits this and
    # the stored annotations are preserved, exactly as a version-1 payload
    # preserves graphs.
    graph_annotations: list[dict[str, Any]] = Field(default_factory=list)
    notes: str = Field(default="", max_length=MAX_NOTES_LENGTH)
    # Defaults to 1, the *conservative* version, on purpose: a client that does
    # not say it understands graphs must not be able to delete them, and a client
    # that does not say it understands annotations must not be able to delete
    # those either. A version-3 client sends 3 explicitly.
    schema_version: int = Field(default=1, ge=1)
    # The revision the client started from. A mismatch is a 409, never a silent
    # overwrite of newer work.
    base_revision: int = Field(default=0, ge=0)

    @field_validator("elements", "equations")
    @classmethod
    def _check_items(cls, items: list[SceneItem]) -> list[SceneItem]:
        for index, item in enumerate(items):
            try:
                item.check_values()
            except ValueError as error:
                raise ValueError(f"item {index}: {error}") from error
        return items

    @field_validator("graphs")
    @classmethod
    def _check_graphs_are_json(cls, graphs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Reject non-finite numbers before they can reach the encoder.

        Graph specs are validated semantically in the service; this is the same
        recursive finiteness walk the board payload gets, because ``NaN`` in a
        domain would be stored as a bare literal no client can parse.
        """
        if len(graphs) > MAX_GRAPHS:
            raise ValueError(f"a lesson may hold at most {MAX_GRAPHS} graphs")
        for index, graph in enumerate(graphs):
            try:
                assert_json_safe(graph, f"graph {index}")
            except ValueError as error:
                raise ValueError(str(error)) from error
        return graphs

    @field_validator("graph_annotations")
    @classmethod
    def _check_annotations(
        cls, annotations: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        """Validate the whole collection here, not only on the socket.

        A save is the one request that can introduce thousands of annotations at
        once, so it is the path that most needs the aggregate budgets: count, total
        points, duplicate ids and the coordinate bound.
        """
        errors = validate_collection(annotations)
        if errors:
            raise ValueError("; ".join(errors[:5]))
        for index, annotation in enumerate(annotations):
            try:
                assert_json_safe(annotation, f"annotation {index}")
            except ValueError as error:
                raise ValueError(str(error)) from error
        return annotations


class LessonRenameRequest(BaseModel):
    title: str = Field(min_length=1, max_length=MAX_TITLE_LENGTH)


class LessonArchiveRequest(BaseModel):
    archived: bool


class LessonResponse(BaseModel):
    id: str
    room_id: str
    room_code: str
    title: str
    schema_version: int
    revision: int
    archived: bool
    elements: list[dict[str, Any]]
    equations: list[dict[str, Any]]
    graphs: list[dict[str, Any]]
    graph_annotations: list[dict[str, Any]] = Field(default_factory=list)
    notes: str
    created_at: datetime
    updated_at: datetime | None
    # Save-outcome contract (M8.Q3 / B-07): board file ids the saved manifest
    # references but whose bytes are missing or still staged. Empty means the
    # revision is complete and may be labelled Saved; anything else means the
    # client must keep the save in `incomplete` and settle those files.
    missing_file_ids: list[str] = Field(default_factory=list)


class LessonSummary(BaseModel):
    id: str
    room_id: str
    room_code: str
    title: str
    revision: int
    archived: bool
    element_count: int
    updated_at: datetime | None


class LessonFileUploadRequest(BaseModel):
    """One image, sent as a data URL.

    The bytes travel separately from the board so a 1 MB screenshot is uploaded
    once instead of on every autosave tick.
    """

    file_id: str = Field(min_length=1, max_length=64)
    data_url: str = Field(min_length=1)


class LessonFileSummary(BaseModel):
    file_id: str
    mime_type: str
    byte_size: int


class LessonDuplicateResponse(BaseModel):
    """A duplicate is a new classroom, so the caller needs its code."""

    room_code: str
    lesson: LessonResponse
