"""Canonical domain normalization for a room's email-domain join policy.

One representation, used by both sides of every comparison: the domain a host
stores, and the domain half of the email an account registered with. Any
asymmetry between those two paths is a bypass waiting to happen, so both go
through :func:`normalize_domain`.

The canonical form is a lowercase ASCII hostname with no trailing dot. That is a
deliberate restriction rather than a convenience:

- **ASCII only, punycode required.** ``münchen.de`` is rejected with a message
  asking for ``xn--mnchen-3ya.de``. Python's built-in IDNA codec is IDNA2003,
  which folds some characters in surprising ways (``ß`` becomes ``ss``), and
  pulling in an IDNA2008 package to do better would add a dependency for a
  feature that only needs an allowlist. Requiring punycode also removes the
  homograph class outright instead of mitigating it: a Cyrillic ``а`` can never
  be mistaken for an ASCII ``a`` if only ASCII is accepted.
- **No wildcards.** ``*.ac.in`` is rejected, so a host cannot express a suffix
  rule by accident.
- **At least two labels.** ``com`` is not a domain anyone can meaningfully
  restrict a room to.

Matching is exact equality on that form. Never a suffix test: see
:func:`matches_allowed_domain` for why ``endswith`` is the bug, not the fix.
"""

from __future__ import annotations

import re

MAX_DOMAIN_LENGTH = 253
MAX_LABEL_LENGTH = 63

# Letters, digits and hyphens only. Underscores are not valid in hostnames even
# though DNS tolerates them, and accepting them would let `_dmarc.ac.in` through
# as if it were a domain.
_LABEL_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$")


class InvalidDomain(ValueError):
    """A domain string that cannot be part of an allowlist."""

    def __init__(self, value: str, reason: str) -> None:
        super().__init__(f"{value!r}: {reason}")
        self.value = value
        self.reason = reason


def normalize_domain(raw: str) -> str:
    """Return the canonical form of ``raw`` or raise :class:`InvalidDomain`.

    Idempotent: normalizing an already-canonical domain returns it unchanged.
    """
    if not isinstance(raw, str):
        raise InvalidDomain(str(raw), "a domain must be text")

    value = raw.strip()
    if not value:
        raise InvalidDomain(raw, "a domain cannot be empty")

    # A pasted email address is the most common mistake, and the fix is obvious
    # once it is named.
    if "@" in value:
        raise InvalidDomain(raw, "enter the domain only, without the @ or the local part")

    if "/" in value or ":" in value or "?" in value or "#" in value:
        raise InvalidDomain(raw, "enter a domain, not a URL")

    if "*" in value:
        raise InvalidDomain(raw, "wildcards are not supported; list each domain exactly")

    # Exactly one trailing dot is the valid fully-qualified spelling of the same
    # name. A second one leaves an empty label, which the label check catches.
    if value.endswith("."):
        value = value[:-1]

    try:
        value.encode("ascii")
    except UnicodeEncodeError:
        raise InvalidDomain(
            raw,
            "internationalized domains must be entered in punycode form, e.g. xn--mnchen-3ya.de",
        ) from None

    value = value.lower()

    if len(value) > MAX_DOMAIN_LENGTH:
        raise InvalidDomain(raw, f"longer than {MAX_DOMAIN_LENGTH} characters")

    labels = value.split(".")
    if len(labels) < 2:
        raise InvalidDomain(raw, "include the full domain, e.g. example.edu")

    for label in labels:
        if not label:
            raise InvalidDomain(raw, "contains an empty label (a doubled or leading dot)")
        if len(label) > MAX_LABEL_LENGTH:
            raise InvalidDomain(raw, f"a label is longer than {MAX_LABEL_LENGTH} characters")
        if not _LABEL_RE.match(label):
            raise InvalidDomain(
                raw,
                "labels may contain only letters, digits and hyphens, and may not "
                "start or end with a hyphen",
            )

    # An all-numeric last label is not a domain suffix anyone can own.
    if labels[-1].isdigit():
        raise InvalidDomain(raw, "the last label must not be numeric")

    return value


def normalize_domain_list(values: list[str]) -> list[str]:
    """Normalize a list, dropping duplicates while keeping the host's order."""
    normalized: list[str] = []
    for value in values:
        domain = normalize_domain(value)
        if domain not in normalized:
            normalized.append(domain)
    return normalized


def email_domain(email: str) -> str | None:
    """The canonical domain of an account email, or ``None`` if unusable.

    Returns ``None`` rather than raising: a stored address that cannot be
    normalized (a legacy row, a Unicode domain) simply matches nothing. A
    restricted room must fail closed on an address it cannot interpret, but that
    is a policy decision made by the caller, not an error to surface to a joiner.
    """
    local, separator, domain = email.rpartition("@")
    if not separator or not local or not domain:
        # No @, nothing before it, or nothing after it: not an address, so it
        # cannot match an allowlist entry.
        return None
    try:
        # An account may have registered with a Unicode domain while the
        # allowlist is necessarily punycode. Convert to the ACE form so the two
        # spellings of one domain still compare equal; anything that cannot be
        # converted stays unmatchable.
        domain = domain.encode("idna").decode("ascii")
    except (UnicodeError, UnicodeEncodeError):
        return None
    try:
        return normalize_domain(domain)
    except InvalidDomain:
        return None


def matches_allowed_domain(email: str, allowed_domains: set[str] | frozenset[str]) -> bool:
    """Whether ``email``'s domain is exactly one of ``allowed_domains``.

    Exact equality, by construction. The tempting one-liner here is

        email.endswith(allowed)          # WRONG

    which accepts ``vitbhopal.ac.in.attacker.com`` for ``vitbhopal.ac.in`` — an
    attacker registers that domain, points MX at a mailbox they control, and the
    room opens. Even the boundary-correct form

        email.endswith("." + allowed)    # correct for subdomains, not used here

    would let ``cs.vitbhopal.ac.in`` in. That is a product decision nobody has
    asked for, so v1 compares whole domains and nothing else.
    """
    domain = email_domain(email)
    if domain is None:
        return False
    return domain in allowed_domains
