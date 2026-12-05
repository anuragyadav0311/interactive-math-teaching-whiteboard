"""3D scene support (M8.3): contract, limits, a restricted evaluator and validation.

This package is deliberately *not* wired into the HTTP or WebSocket layer yet. M8.3
delivers the safe expression system and the server-side authority for it; storing,
broadcasting and drawing a ``scene-3d`` is the M8.4 integration, and it needs the
storage decision (a new card kind, or a field on the existing graph collection) that
has not been made.

Keeping the package self-contained has a second benefit: everything here is
importable and testable without a database, a socket or a browser, which is why the
validation tests are fast and the differential tests can compare numbers directly.
"""

from app.graph3d.events import scene_event_size, validate_scene_event
from app.graph3d.schemas import (
    SCENE3D_SCHEMA_VERSION,
    SCENE_3D_KIND,
    SUPPORTED_SCENE_KINDS,
    Scene3DSpec,
    dump_spec,
    spec_envelope,
    variables_for_kind,
)
from app.graph3d.validate import validate_scene_spec

__all__ = [
    "SCENE3D_SCHEMA_VERSION",
    "SCENE_3D_KIND",
    "SUPPORTED_SCENE_KINDS",
    "Scene3DSpec",
    "dump_spec",
    "scene_event_size",
    "spec_envelope",
    "validate_scene_event",
    "validate_scene_spec",
    "variables_for_kind",
]
