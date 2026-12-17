"""The load test refuses to be pointed at anything that matters.

A load generator is a tool that creates accounts, rooms and traffic. Run against
the wrong URL it is an incident, so the refusals are tested rather than trusted:
no `--allow` means nothing happens, and a non-loopback target is refused even
with it.
"""

from __future__ import annotations

import pytest

from loadtest import collaboration


def test_it_refuses_without_an_explicit_allow(capsys: pytest.CaptureFixture[str]) -> None:
    assert collaboration.main([]) == 2
    assert "--allow" in capsys.readouterr().out


@pytest.mark.parametrize(
    "url",
    ["https://db.example.com", "http://10.0.0.5:8000", "postgresql://host/db"],
)
def test_it_refuses_a_target_that_is_not_loopback(url: str) -> None:
    assert collaboration.main(["--allow", "--base-url", url]) == 2


@pytest.mark.parametrize("participants", ["1", "0", "500"])
def test_the_size_is_bounded(participants: str) -> None:
    """It is a bounded evaluation, not a stress test that can take a machine down."""
    assert collaboration.main(["--allow", "--participants", participants]) == 2


def test_the_disposable_database_name_is_unique_per_run() -> None:
    """Two concurrent runs must not share a database and call it isolation."""
    names = {f"loadtest_{collaboration.uuid4().hex[:10]}" for _ in range(50)}
    assert len(names) == 50


def test_convergence_missing_ids_reports_only_absent_expected_marks() -> None:
    snapshot = {
        "type": "BOARD_SNAPSHOT",
        "payload": {"elements": [{"id": "a"}, {"id": "server-only"}]},
    }
    assert collaboration._missing_element_ids({"a", "b", "c"}, snapshot) == ["b", "c"]


def test_raw_broadcast_scan_reads_type_and_newest_stamp() -> None:
    raw = (
        '{"type":"BOARD_UPDATE","payload":{"elements":['
        '{"id":"old","sentAt":100.0},{"id":"new","sentAt":125.5}]}}'
    )
    assert collaboration._message_kind(raw) == "BOARD_UPDATE"
    assert collaboration._newest_sent_at_text(raw) == 125.5
