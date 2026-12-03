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

# Bumped when the stored JSON shape changes in a way older readers cannot handle.
CURRENT_LESSON_SCHEMA_VERSION = 1

# Mirrors the live-board ceilings so a saved lesson can never be larger than a
# board the server would accept over the WebSocket.
MAX_ELEMENTS = 5_000
MAX_PAYLOAD_BYTES = 4_000_000
MAX_NOTES_LENGTH = 20_000
MAX_TITLE_LENGTH = 160


class SceneItem(BaseModel):
    """One Excalidraw element or one equation object.

    Extra keys are preserved: the renderer owns the element shape, and pinning it
    here would mean a new Excalidraw field breaks saving.
    """

    model_config = ConfigDict(extra="allow")

    id: str = Field(min_length=1, max_length=128)

    @field_validator("id")
    @classmethod
    def _no_blank_id(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("id must not be blank")
        return value

    def _check_finite(self) -> None:
        for key, value in self.model_extra.items() if self.model_extra else ():
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                continue
            if not isfinite(float(value)):
                raise ValueError(f"{key} must be a finite number")


class LessonSaveRequest(BaseModel):
    """A full replacement of the saved board.

    There is no partial update: the client always sends the whole scene, which is
    what the WebSocket protocol already does.
    """

    title: str | None = Field(default=None, max_length=MAX_TITLE_LENGTH)
    elements: list[SceneItem] = Field(default_factory=list)
    equations: list[SceneItem] = Field(default_factory=list)
    notes: str = Field(default="", max_length=MAX_NOTES_LENGTH)
    schema_version: int = Field(default=CURRENT_LESSON_SCHEMA_VERSION, ge=1)
    # The revision the client started from. A mismatch is a 409, never a silent
    # overwrite of newer work.
    base_revision: int = Field(default=0, ge=0)

    @field_validator("elements", "equations")
    @classmethod
    def _check_items(cls, items: list[SceneItem]) -> list[SceneItem]:
        for item in items:
            item._check_finite()
        return items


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
    notes: str
    created_at: datetime
    updated_at: datetime | None


class LessonSummary(BaseModel):
    id: str
    room_id: str
    room_code: str
    title: str
    revision: int
    archived: bool
    element_count: int
    updated_at: datetime | None
