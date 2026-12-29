"""Append-only Excalidraw native text ordering for public placement.

Compatible with the locally pinned fractional-indexing 3.2.0 (CC0) integer
and fractional append grammar. No other insertion, normalization or reindex
operation is implemented here; existing authoritative rows stay byte-exact.
"""
from __future__ import annotations

DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
MAX_KEY = 64  # existing native board validation limit


class NativeOrderError(ValueError):
    pass


def _integer(key: str) -> str:
    if not isinstance(key, str) or not 2 <= len(key) <= MAX_KEY:
        raise NativeOrderError("Invalid native index")
    head = key[0]
    if "a" <= head <= "z":
        size = ord(head) - ord("a") + 2
    elif "A" <= head <= "Z":
        size = ord("Z") - ord(head) + 2
    else:
        raise NativeOrderError("Invalid native index")
    if len(key) < size or any(c not in DIGITS for c in key[1:]):
        raise NativeOrderError("Invalid native index")
    # The reserved minimum integer alone and trailing zero fraction are not
    # valid ordering keys in the pinned frontend implementation.
    if key == "A" + "0" * 26 or (len(key) > size and key.endswith("0")):
        raise NativeOrderError("Invalid native index")
    return key[:size]


def _next(key: str | None) -> str:
    if key is None:
        return "a0"
    integer = _integer(key)
    head, digits = integer[0], list(integer[1:])
    for i in range(len(digits) - 1, -1, -1):
        d = DIGITS.index(digits[i]) + 1
        if d < len(DIGITS):
            digits[i] = DIGITS[d]
            result = head + "".join(digits)
            break
        digits[i] = "0"
    else:
        if head == "Z":
            result = "a0"
        elif head == "z":
            # Highest integer: unbounded upper fractional midpoint, using
            # the same base62 round-half-up and carry as the pinned scheme.
            fraction = key[len(integer):]
            prefix = len(fraction) - len(fraction.lstrip("z"))
            remaining = fraction[prefix:]
            lower = DIGITS.index(remaining[0]) if remaining else 0
            result = integer + "z" * prefix + DIGITS[(lower + len(DIGITS) + 1) // 2]
        else:
            successor = chr(ord(head) + 1)
            if successor > "a":
                digits.append("0")
            else:
                digits.pop()
            result = successor + "".join(digits)
    _integer(result)
    if result <= key:
        raise NativeOrderError("Native append order unavailable")
    return result


def append_native_indices(elements: list[dict], count: int) -> list[str]:
    """Require coherent exact current order, including deleted tombstones.

    Missing/invalid/ambiguous legacy ordering is ordinary board recovery, not
    authorization for AI placement to rewrite or reorder any existing item.
    """
    if type(count) is not int or not 1 <= count <= 24:
        raise NativeOrderError("Invalid native append count")
    previous = None
    for element in elements:
        key = element.get("index")
        _integer(key)
        if previous is not None and previous >= key:
            raise NativeOrderError("Native order is unsettled")
        previous = key
    keys = []
    for _ in range(count):
        previous = _next(previous)
        keys.append(previous)
    return keys
