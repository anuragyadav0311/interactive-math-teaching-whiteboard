"""The ingress boundary: payload size and request rate.

Two limits that are easy to declare and easy to forget to enforce. `scene_event_size`
and `validate_scene_event` are the enforcement, and these tests are what stops them
from becoming constants that nothing calls.
"""

from __future__ import annotations

import copy
import json
from typing import Any

import pytest

from app.core import limits
from app.graph3d.events import scene_event_size, validate_scene_event
from app.graph3d import validate_scene_spec

from test_scene3d_specs import scene, surface, with_objects


@pytest.fixture(autouse=True)
def _clean_limiter() -> Any:
    """Each test starts with full buckets, so ordering cannot leak between them."""
    limits.limiter.reset()
    yield
    limits.limiter.reset()


class TestSize:
    def test_measures_the_canonical_form(self) -> None:
        left = {"b": 1, "a": 2}
        right = {"a": 2, "b": 1}
        assert scene_event_size(left) == scene_event_size(right)

    def test_reports_a_non_serialisable_payload(self) -> None:
        assert scene_event_size({"a": {1, 2, 3}}) == -1
        assert scene_event_size({"a": float("nan")}) == -1

    def test_a_valid_scene_is_far_under_the_budget(self) -> None:
        size = scene_event_size(scene())
        assert 0 < size < limits.GRAPH3D_EVENT_MAX_BYTES // 4

    def test_an_oversized_payload_is_refused_before_validation(self) -> None:
        spec = scene()
        # Padding with a harmless extra key would be rejected by pydantic anyway;
        # the point here is that size is checked first and named as the reason.
        spec["definition"]["objects"][0]["label"] = "x" * (limits.GRAPH3D_EVENT_MAX_BYTES + 1)
        errors = validate_scene_event(spec)
        assert [error.code for error in errors] == ["PAYLOAD_TOO_LARGE"]

    def test_the_message_names_the_limit(self) -> None:
        spec = scene()
        spec["definition"]["objects"][0]["label"] = "x" * (limits.GRAPH3D_EVENT_MAX_BYTES + 1)
        errors = validate_scene_event(spec)
        assert str(limits.GRAPH3D_EVENT_MAX_BYTES) in errors[0].message

    def test_a_non_serialisable_payload_is_refused(self) -> None:
        errors = validate_scene_event({"a": {1, 2}})
        assert [error.code for error in errors] == ["INVALID_FIELD"]


class TestRate:
    def test_a_caller_within_budget_is_allowed(self) -> None:
        assert validate_scene_event(scene(), account_key="user-1") == []

    def test_a_caller_over_budget_is_refused_with_a_retry_hint(self) -> None:
        for _ in range(limits.GRAPH3D_VALIDATE_ATTEMPTS):
            assert validate_scene_event(scene(), account_key="user-2") == []

        errors = validate_scene_event(scene(), account_key="user-2")
        assert [error.code for error in errors] == ["RATE_LIMITED"]
        assert "seconds" in errors[0].message

    def test_the_budget_is_per_caller(self) -> None:
        for _ in range(limits.GRAPH3D_VALIDATE_ATTEMPTS):
            validate_scene_event(scene(), account_key="user-3")

        assert [error.code for error in validate_scene_event(scene(), account_key="user-3")] == [
            "RATE_LIMITED"
        ]
        # A different caller still has their own bucket.
        assert validate_scene_event(scene(), account_key="user-4") == []

    def test_rate_is_checked_before_size(self) -> None:
        """An over-budget caller is refused for the budget, not for the payload.

        This is the ordering that makes the limit a limit: a caller cannot spend
        their budget on requests that are refused for a different reason and then
        argue the token was not used.
        """
        oversized = scene()
        oversized["definition"]["objects"][0]["label"] = "x" * (limits.GRAPH3D_EVENT_MAX_BYTES + 1)

        for _ in range(limits.GRAPH3D_VALIDATE_ATTEMPTS):
            validate_scene_event(oversized, account_key="user-5")

        errors = validate_scene_event(oversized, account_key="user-5")
        assert [error.code for error in errors] == ["RATE_LIMITED"]

    def test_an_internal_caller_may_skip_the_limit(self) -> None:
        assert validate_scene_event(scene(), account_key=None, rate_limit=False) == []


class TestItStillValidates:
    def test_a_structurally_bad_scene_is_reported_not_swallowed(self) -> None:
        spec = with_objects(surface(expression="x +"))
        errors = validate_scene_event(spec)
        assert [error.code for error in errors] == ["UNEXPECTED_TOKEN"]

    def test_it_agrees_with_validate_scene_spec(self) -> None:
        """The ingress wrapper must not change the verdict it wraps."""
        for spec in (
            scene(),
            with_objects(surface(resolution=2)),
            with_objects(surface(expression="t")),
            with_objects(),
        ):
            assert [error.code for error in validate_scene_event(spec)] == [
                error.code for error in validate_scene_spec(spec)
            ]

    def test_it_does_not_mutate_the_payload(self) -> None:
        spec = scene()
        before = copy.deepcopy(spec)
        validate_scene_event(spec, account_key="user-6")
        assert spec == before

    def test_the_size_of_a_stored_scene_is_stable(self) -> None:
        """A scene that validates must serialise to the same size twice."""
        spec = scene()
        assert scene_event_size(spec) == scene_event_size(json.loads(json.dumps(spec)))
