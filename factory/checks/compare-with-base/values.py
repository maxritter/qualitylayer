"""Values as they were written: a number keeps its digits, and null, true, "1", 1 and no value at all stay apart."""
import decimal
import json
import re
from dataclasses import dataclass
from decimal import Decimal

from check_result import CannotCompare

# Sums and differences of long amounts lose no digit: Python's own setting rounds after 28, and one that
# needs more than these is an error (`decimal.Inexact`), never a rounded answer.
DIGITS = 100
decimal.getcontext().prec = DIGITS
decimal.getcontext().traps[decimal.Inexact] = True
# `007` is a name, not a number.
NUMBER = re.compile(r"[+-]?(?:(?:0|[1-9][0-9]*)(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]{1,4})?")


@dataclass(frozen=True)
class Number:
    """A JSON number by its digits. No float rounds it, and it equals neither `true` nor the text of it."""

    digits: str

    def __repr__(self):
        return self.digits


class Missing:
    """In place of a value where a row has no such column."""

    def __repr__(self):
        return "missing"


MISSING = Missing()


def _no_name_twice(pairs):
    out = dict(pairs)
    if len(out) != len(pairs):
        names = [name for name, _ in pairs]
        raise CannotCompare(f"the field `{next(name for name in names if names.count(name) > 1)}` stands twice in one JSON object")
    return out


def read_json(text, whole=Number, fraction=Number, constant=Number):
    return json.loads(text, object_pairs_hook=_no_name_twice, parse_int=whole, parse_float=fraction, parse_constant=constant)


def plain(value):
    """A number of the comparison file to calculate with; anything else as it is."""
    if not isinstance(value, Number):
        return value
    return int(value.digits) if re.fullmatch(r"-?[0-9]{1,18}", value.digits) else Decimal(value.digits)


def key_part(value):
    """One value of a row's key, with its type: 1 and "1" name two rows."""
    return value if value is None or isinstance(value, (str, bool, Number)) else text(value)


def text(value):
    """A value for display; what two rows differ in, and which row is meant, is never decided by it."""
    if value is None:
        return "null"
    return str(value).lower() if isinstance(value, bool) else str(value)


def arrow(was, now):
    """`5.00 -> 4.00`, or with quotes and types where the two would read the same."""
    return f"{text(was)} -> {text(now)}" if text(was) != text(now) else f"{was!r} -> {now!r}"


def number(value):
    """The number a cell holds, or None for text, a blank or no value."""
    found = NUMBER.fullmatch(text(value).strip()) if isinstance(value, (str, Number)) else None
    return Decimal(found.group()) if found else None


def amount(value):
    """What a cell adds to the sum of its column: 0 for an empty one, None for text."""
    if value is None or value is MISSING or (isinstance(value, str) and not value.strip()):
        return Decimal(0)
    return number(value)
