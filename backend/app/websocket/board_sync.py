"""Validation and per-element reconciliation for native board snapshots.

The authoritative board is stored as the list of Excalidraw elements the room
was last told about. Incremental updates merge element-by-element by stable
element id using Excalidraw's reconciliation order (higher ``version`` wins,
ties go to the lower ``versionNonce``). A deliberate replacement is a separate
operation and is only accepted against the current board revision.
"""

from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import math
from typing import Any

from app.core import limits

BOARD_ELEMENT_TYPES = frozenset(
    {
        "rectangle",
        "diamond",
        "ellipse",
        "arrow",
        "line",
        "text",
        "image",
        "frame",
        "freedraw",
        "embed",
        "magicframe",
    }
)
LINEAR_ELEMENT_TYPES = frozenset({"line", "arrow", "freedraw"})
BOARD_MODES = frozenset({"merge", "replace"})
BOARD_KINDS = frozenset({"edit", "reconnect", "restore"})


class BoardSyncError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class BoardMergeOutcome:
    elements: list[dict[str, Any]]
    changed_ids: list[str]
    conflict_ids: list[str]
    unchanged_ids: list[str]

    @property
    def changed(self) -> bool:
        return bool(self.changed_ids or self.conflict_ids)


def parse_strict_json(raw_text: Any) -> Any:
    """Parse JSON without duplicate object keys.

    Non-finite numeric constants are left for each event validator to reject
    with INVALID_PAYLOAD, matching the existing cursor/board error contract.
    """
    if not isinstance(raw_text, str):
        raise ValueError("Message must be text.")

    def reject_duplicates(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result: dict[str, Any] = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("Duplicate JSON object key.")
            result[key] = value
        return result

    return json.loads(raw_text, object_pairs_hook=reject_duplicates)


def canonical_digest(value: Any) -> str:
    encoded = json.dumps(
        value,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _finite_number(value: Any) -> bool:
    return _is_number(value) and math.isfinite(float(value))


def _check_json_tree(value: Any, *, depth: int, budget: list[int], path: str) -> None:
    if depth > limits.BOARD_MAX_NESTING_DEPTH:
        raise BoardSyncError(
            "INVALID_PAYLOAD",
            f"Board element {path} exceeds the nesting limit.",
        )
    budget[0] -= 1
    if budget[0] < 0:
        raise BoardSyncError(
            "BOARD_LIMIT_EXCEEDED",
            "Board payload exceeds the structural size budget.",
        )
    if value is None or isinstance(value, bool):
        return
    if isinstance(value, str):
        if len(value) > limits.BOARD_MAX_STRING_CHARS:
            raise BoardSyncError("INVALID_PAYLOAD", "Board string value is too long.")
        return
    if _is_number(value):
        if not math.isfinite(float(value)):
            raise BoardSyncError("INVALID_PAYLOAD", "Board numbers must be finite.")
        return
    if isinstance(value, list):
        if len(value) > limits.BOARD_MAX_ELEMENTS * 10:
            raise BoardSyncError("BOARD_LIMIT_EXCEEDED", "Board array is too large.")
        for item in value:
            _check_json_tree(item, depth=depth + 1, budget=budget, path=path)
        return
    if isinstance(value, dict):
        if len(value) > limits.BOARD_MAX_OBJECT_KEYS:
            raise BoardSyncError("INVALID_PAYLOAD", "Board object has too many keys.")
        for key, item in value.items():
            if not isinstance(key, str) or len(key) > limits.BOARD_MAX_STRING_CHARS:
                raise BoardSyncError("INVALID_PAYLOAD", "Board keys must be bounded strings.")
            _check_json_tree(item, depth=depth + 1, budget=budget, path=path)
        return
    raise BoardSyncError("INVALID_PAYLOAD", "Board values must be JSON-safe.")


def _bounded_string(value: Any, *, allow_none: bool = False, limit: int = 128) -> bool:
    if value is None and allow_none:
        return True
    return isinstance(value, str) and len(value) <= limit


def _validate_element(element: Any, index: int, *, budget: list[int]) -> str:
    where = f"element[{index}]"
    if not isinstance(element, dict):
        raise BoardSyncError("INVALID_PAYLOAD", f"{where} must be an object.")
    _check_json_tree(element, depth=1, budget=budget, path=where)

    element_id = element.get("id")
    if (
        not isinstance(element_id, str)
        or not element_id.strip()
        or len(element_id) > limits.BOARD_MAX_ID_CHARS
        or any(ord(char) < 32 for char in element_id)
    ):
        raise BoardSyncError(
            "INVALID_PAYLOAD",
            f"{where} must have a meaningful, bounded string id.",
        )

    element_type = element.get("type")
    if not isinstance(element_type, str) or element_type not in BOARD_ELEMENT_TYPES:
        raise BoardSyncError("INVALID_PAYLOAD", f"{where} has an unsupported element type.")

    for field in ("x", "y"):
        if field in element:
            value = element[field]
            if not _finite_number(value) or abs(float(value)) > limits.BOARD_MAX_ABS_COORDINATE:
                raise BoardSyncError(
                    "INVALID_PAYLOAD",
                    f"{where}.{field} must be a finite coordinate.",
                )
    for field in ("width", "height"):
        if field in element:
            value = element[field]
            if (
                not _finite_number(value)
                or float(value) < 0
                or float(value) > limits.BOARD_MAX_ABS_COORDINATE * 2
            ):
                raise BoardSyncError(
                    "INVALID_PAYLOAD",
                    f"{where}.{field} must be a finite, non-negative size.",
                )
    if "angle" in element and not _finite_number(element["angle"]):
        raise BoardSyncError("INVALID_PAYLOAD", f"{where}.angle must be finite.")
    if "opacity" in element:
        value = element["opacity"]
        if not _finite_number(value) or not 0 <= float(value) <= 100:
            raise BoardSyncError("INVALID_PAYLOAD", f"{where}.opacity must be between 0 and 100.")
    for field in ("strokeWidth", "roughness"):
        if field in element:
            value = element[field]
            if not _finite_number(value) or float(value) < 0:
                raise BoardSyncError("INVALID_PAYLOAD", f"{where}.{field} must be non-negative.")
    for field in ("fontSize",):
        if field in element:
            value = element[field]
            if not _finite_number(value) or not 0 < float(value) <= 1000:
                raise BoardSyncError("INVALID_PAYLOAD", f"{where}.{field} is out of range.")
    for field in ("fontFamily", "seed"):
        if field in element and (
            not isinstance(element[field], int)
            or isinstance(element[field], bool)
            or abs(element[field]) > limits.BOARD_MAX_INTEGER
        ):
            raise BoardSyncError("INVALID_PAYLOAD", f"{where}.{field} must be an integer.")
    if "version" in element:
        value = element["version"]
        if (
            not isinstance(value, int)
            or isinstance(value, bool)
            or value < 0
            or value > limits.BOARD_MAX_INTEGER
        ):
            raise BoardSyncError("INVALID_PAYLOAD", f"{where}.version must be a non-negative integer.")
    for field in ("versionNonce",):
        if field in element:
            value = element[field]
            if (
                not isinstance(value, int)
                or isinstance(value, bool)
                or abs(value) > limits.BOARD_MAX_INTEGER
            ):
                raise BoardSyncError("INVALID_PAYLOAD", f"{where}.{field} must be an integer.")
    if "updated" in element and (
        not _finite_number(element["updated"]) or float(element["updated"]) < 0
    ):
        raise BoardSyncError("INVALID_PAYLOAD", f"{where}.updated must be a finite timestamp.")
    for field in ("isDeleted", "locked"):
        if field in element and not isinstance(element[field], bool):
            raise BoardSyncError("INVALID_PAYLOAD", f"{where}.{field} must be a boolean.")
    if "index" in element and (
        not _bounded_string(element["index"], limit=64)
        or any(ord(char) < 32 for char in element["index"])
    ):
        raise BoardSyncError("INVALID_PAYLOAD", f"{where}.index must be a bounded string.")
    if "text" in element and not isinstance(element["text"], str):
        raise BoardSyncError("INVALID_PAYLOAD", f"{where}.text must be a string.")
    if "text" in element and len(element["text"]) > 20_000:
        raise BoardSyncError("INVALID_PAYLOAD", f"{where}.text is too long.")
    if "groupIds" in element:
        groups = element["groupIds"]
        if (
            not isinstance(groups, list)
            or len(groups) > 32
            or not all(_bounded_string(group) for group in groups)
        ):
            raise BoardSyncError("INVALID_PAYLOAD", f"{where}.groupIds must be bounded string ids.")
    if "boundElements" in element and element["boundElements"] is not None:
        bound = element["boundElements"]
        if not isinstance(bound, list) or len(bound) > 256:
            raise BoardSyncError("INVALID_PAYLOAD", f"{where}.boundElements must be a bounded list.")
        for item in bound:
            if (
                not isinstance(item, dict)
                or not _bounded_string(item.get("id"))
                or not _bounded_string(item.get("type"), limit=32)
            ):
                raise BoardSyncError("INVALID_PAYLOAD", f"{where}.boundElements is malformed.")
    for field in ("containerId", "frameId", "parentId", "link", "fileId"):
        if field in element and not _bounded_string(element[field], allow_none=True, limit=1024):
            raise BoardSyncError("INVALID_PAYLOAD", f"{where}.{field} must be a string or null.")
    if "points" in element:
        if element_type not in LINEAR_ELEMENT_TYPES:
            raise BoardSyncError(
                "INVALID_PAYLOAD",
                f"{where}.points is only valid for linear elements.",
            )
        points = element["points"]
        if not isinstance(points, list) or len(points) > limits.BOARD_MAX_POINTS:
            raise BoardSyncError("INVALID_PAYLOAD", f"{where}.points is too large.")
        for point in points:
            if (
                not isinstance(point, (list, tuple))
                or len(point) not in (2, 3)
                or not all(_finite_number(value) for value in point)
            ):
                raise BoardSyncError("INVALID_PAYLOAD", f"{where}.points has an invalid coordinate.")
    return element_id


def validate_board_elements(elements: Any) -> list[dict[str, Any]]:
    if not isinstance(elements, list):
        raise BoardSyncError("INVALID_PAYLOAD", "BOARD_UPDATE requires an elements list.")
    if len(elements) > limits.BOARD_MAX_ELEMENTS:
        raise BoardSyncError(
            "BOARD_LIMIT_EXCEEDED",
            f"Board exceeds the {limits.BOARD_MAX_ELEMENTS} element limit.",
        )
    budget = [limits.BOARD_MAX_PAYLOAD_NODES]
    seen: set[str] = set()
    for index, element in enumerate(elements):
        element_id = _validate_element(element, index, budget=budget)
        if element_id in seen:
            raise BoardSyncError("INVALID_PAYLOAD", "Board contains duplicate element ids.")
        seen.add(element_id)
    return elements


def _element_key(element: dict[str, Any]) -> tuple[int, int]:
    version = element.get("version", 0)
    nonce = element.get("versionNonce", 0)
    if not isinstance(version, int) or isinstance(version, bool):
        version = 0
    if not isinstance(nonce, int) or isinstance(nonce, bool):
        nonce = 0
    # Excalidraw reconciliation prefers the higher version, then the lower
    # versionNonce when versions tie.
    return (version, -nonce)


def _canonical_element(element: dict[str, Any]) -> str:
    return json.dumps(element, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def validate_changed_element_ids(
    value: Any, elements: list[dict[str, Any]]
) -> list[str] | None:
    """Validate the optional element-aware change list a client declares.

    `None` means the sender did not declare which elements it deliberately
    edited (conservative: every differing stale element is a conflict).
    """
    if value is None:
        return None
    if not isinstance(value, list) or len(value) > limits.BOARD_MAX_ELEMENTS:
        raise BoardSyncError(
            "INVALID_PAYLOAD", "changedElementIds must be a bounded list of element ids."
        )
    incoming_ids = {element["id"] for element in elements}
    declared: list[str] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, str) or not item or len(item) > limits.BOARD_MAX_ID_CHARS:
            raise BoardSyncError(
                "INVALID_PAYLOAD", "changedElementIds must contain bounded element ids."
            )
        if item in seen:
            continue
        if item not in incoming_ids:
            raise BoardSyncError(
                "INVALID_PAYLOAD", "changedElementIds references an element not in the update."
            )
        seen.add(item)
        declared.append(item)
    return declared


def merge_board_elements(
    current: list[dict[str, Any]],
    incoming: list[dict[str, Any]],
    changed_ids: list[str] | None = None,
) -> BoardMergeOutcome:
    """Merge incoming elements into the authoritative list without dropping edits.

    An incoming element that is older than the authoritative copy is only a
    conflict when the sender declares it changed locally. Otherwise it is a
    stale echo of a board copy the sender never edited (C-02): the authority
    keeps its newer element and the sender's independent edits still merge.
    """
    declared = set(changed_ids) if changed_ids is not None else None
    merged: list[dict[str, Any]] = [dict(element) for element in current]
    by_id: dict[str, int] = {}
    for position, element in enumerate(merged):
        element_id = element.get("id")
        if isinstance(element_id, str):
            by_id[element_id] = position

    changed_ids: list[str] = []
    conflict_ids: list[str] = []
    unchanged_ids: list[str] = []

    for element in incoming:
        element_id = element["id"]
        position = by_id.get(element_id)
        if position is None:
            by_id[element_id] = len(merged)
            merged.append(dict(element))
            changed_ids.append(element_id)
            continue

        existing = merged[position]
        existing_key = _element_key(existing)
        incoming_key = _element_key(element)
        if incoming_key > existing_key:
            if _canonical_element(existing) != _canonical_element(element):
                merged[position] = dict(element)
                changed_ids.append(element_id)
            else:
                unchanged_ids.append(element_id)
        elif incoming_key < existing_key:
            if declared is None or element_id in declared:
                conflict_ids.append(element_id)
            else:
                unchanged_ids.append(element_id)
        elif _canonical_element(existing) == _canonical_element(element):
            unchanged_ids.append(element_id)
        else:
            # Equal version/versionNonce but different content is an ambiguous
            # same-element conflict only when the sender claims a local edit;
            # otherwise the authority keeps its copy silently.
            if declared is None or element_id in declared:
                conflict_ids.append(element_id)
            else:
                unchanged_ids.append(element_id)

    if _all_have_index(merged):
        merged.sort(key=lambda item: str(item.get("index", "")))
    return BoardMergeOutcome(
        elements=merged,
        changed_ids=changed_ids,
        conflict_ids=conflict_ids,
        unchanged_ids=unchanged_ids,
    )


def _all_have_index(elements: list[dict[str, Any]]) -> bool:
    if not elements:
        return False
    return all(
        isinstance(element.get("index"), str) and element.get("index") for element in elements
    )


def board_operation_digest(
    elements: list[dict[str, Any]],
    *,
    mode: str,
    base_revision: int | None,
    kind: str | None = None,
) -> str:
    return canonical_digest(
        {
            "elements": elements,
            "mode": mode,
            "baseRevision": base_revision,
        }
    )
