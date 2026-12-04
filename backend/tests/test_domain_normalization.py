"""Domain normalization: one canonical form, or a refusal.

Every comparison in the join policy goes through these functions, so the edge
cases are tested here rather than only through the API. The rule that matters is
that both sides of a comparison are normalized the same way - the host's
allowlist entry and the domain half of an account's address - because any
asymmetry between them is a bypass.
"""

from __future__ import annotations

import pytest

from app.rooms.domains import (
    InvalidDomain,
    email_domain,
    matches_allowed_domain,
    normalize_domain,
    normalize_domain_list,
)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("mathclass.edu", "mathclass.edu"),
        ("MathClass.EDU", "mathclass.edu"),
        ("  mathclass.edu  ", "mathclass.edu"),
        # Exactly one trailing dot is the fully-qualified spelling of the same
        # name, so it normalizes to the same value.
        ("mathclass.edu.", "mathclass.edu"),
        ("xn--mnchen-3ya.de", "xn--mnchen-3ya.de"),
    ],
)
def test_a_domain_normalizes_to_one_canonical_form(raw: str, expected: str) -> None:
    assert normalize_domain(raw) == expected


def test_normalization_is_idempotent() -> None:
    once = normalize_domain("  MathClass.EDU. ")
    assert normalize_domain(once) == once


@pytest.mark.parametrize(
    ("raw", "reason"),
    [
        ("", "empty"),
        ("   ", "empty"),
        ("@mathclass.edu", "without the @"),
        ("student@mathclass.edu", "without the @"),
        ("https://mathclass.edu", "not a URL"),
        ("*.mathclass.edu", "wildcards"),
        ("mathclass", "full domain"),
        ("mathclass..edu", "empty label"),
        (".mathclass.edu", "empty label"),
        ("mathclass.edu..", "empty label"),
        ("m" * 64 + ".edu", "longer than 63"),
        ("mathclass.123", "numeric"),
        ("_dmarc.mathclass.edu", "letters, digits and hyphens"),
        ("-mathclass.edu", "letters, digits and hyphens"),
        ("münchen.de", "punycode"),
    ],
)
def test_an_unusable_domain_is_refused_with_a_reason(raw: str, reason: str) -> None:
    with pytest.raises(InvalidDomain) as error:
        normalize_domain(raw)
    assert reason in error.value.reason


def test_a_list_keeps_the_first_spelling_and_the_host_order() -> None:
    assert normalize_domain_list(["B.edu", "a.edu", "b.EDU", "a.edu."]) == [
        "b.edu",
        "a.edu",
    ]


def test_the_domain_half_of_an_address_is_canonicalized() -> None:
    assert email_domain("Student@MathClass.EDU") == "mathclass.edu"
    assert email_domain("student@mathclass.edu.") == "mathclass.edu"
    # A Unicode address and its punycode allowlist entry are the same domain.
    assert email_domain("student@münchen.de") == "xn--mnchen-3ya.de"


@pytest.mark.parametrize("raw", ["no-at-sign", "student@", "@mathclass.edu", ""])
def test_an_address_without_a_usable_domain_matches_nothing(raw: str) -> None:
    assert email_domain(raw) is None
    assert matches_allowed_domain(raw, {"mathclass.edu"}) is False


def test_matching_is_exact_and_never_a_suffix_test() -> None:
    allowed = {"mathclass.edu"}
    assert matches_allowed_domain("student@mathclass.edu", allowed) is True
    assert matches_allowed_domain("student@MATHCLASS.EDU", allowed) is True
    # The lookalike an attacker can register and read.
    assert matches_allowed_domain("student@mathclass.edu.attacker.dev", allowed) is False
    # A subdomain is a different domain; nobody asked for suffix matching.
    assert matches_allowed_domain("student@cs.mathclass.edu", allowed) is False
    # The boundary-correct prefix trick still fails.
    assert matches_allowed_domain("student@notmathclass.edu", allowed) is False
