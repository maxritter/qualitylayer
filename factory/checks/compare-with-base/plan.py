"""Reads the comparison file: the setup, the files both sides share, and the cases."""
import os
from decimal import Decimal

from check_result import CannotCompare
from paths import inside, names_checkout
from values import key_part, plain, read_json

OUTPUTS = ("exact", "rows", "ignore")
PLAN_KEYS = {"about", "setup", "files", "cases"}
CASE_KEYS = {"name", "run", "output", "key", "ignore", "speedup", "pairs", "reasons", "tolerance", "totals"}
REASON_KEYS = {"why", "rows", "columns", "keys", "except"}
MOVES = ("changed", "added", "missing")
# A check names at most 200 inputs, and the comparison file is one of them.
MOST_FILES = 199


def _known_keys(label, node, known):
    if not isinstance(node, dict):
        raise CannotCompare(f"{label} must be a JSON object.")
    unknown = sorted(set(node) - known)
    if unknown:
        raise CannotCompare(f"{label} has unknown keys {', '.join(unknown)}; it takes {', '.join(sorted(known))}.")


def _texts(label, value):
    if not isinstance(value, list) or not all(isinstance(item, str) and item for item in value):
        raise CannotCompare(f"{label} must be a list of texts.")
    return value


def _is_number(value):
    return isinstance(value, (int, Decimal)) and not isinstance(value, bool)


def _row_keys(label, what, keys, width):
    """The rows a list names, as the tuples they are matched by."""
    if not isinstance(keys, list) or not keys:
        raise CannotCompare(f"{label}: `{what}` lists the rows by their key{', or is `all`' if what == 'keys' else ''}.")
    named = [key if isinstance(key, list) else [key] for key in keys]
    if any(len(key) != width for key in named):
        raise CannotCompare(f"{label}: in `{what}`, each key has one value for each of the {width} columns in the case's `key`.")
    return dict.fromkeys(tuple(map(key_part, key)) for key in named)


def _reason(label, node, width):
    """Why some rows move: which rows, by their key, and which of their columns."""
    _known_keys(label, node, REASON_KEYS)
    if not isinstance(node.get("why"), str) or not node["why"].strip():
        raise CannotCompare(f"{label} has no `why`.")
    rows, keys = node.get("rows", "changed"), node.get("keys")
    if rows not in MOVES:
        raise CannotCompare(f"{label}: `rows` is one of {', '.join(MOVES)}.")
    if keys != "all" and "except" in node:
        raise CannotCompare(f"{label}: `except` names the rows that stay as they are, and goes with `\"keys\": \"all\"`.")
    columns = _texts(f"{label}: `columns`", node.get("columns", []))
    if (rows == "changed") != bool(columns):
        raise CannotCompare(f"{label}: `columns` names what moves in a changed row, and only there.")
    return {"why": node["why"].strip(), "rows": rows, "columns": columns,
            "keys": None if keys == "all" else _row_keys(label, "keys", keys, width),
            "except": _row_keys(label, "except", node["except"], width) if "except" in node else {}}


def _moving(label, node, case):
    """What a case adds whose rows are meant to move; `reasons` is None for one whose rows are not."""
    reasons, tolerance, agreed = node.get("reasons"), node.get("tolerance", 0), node.get("totals", {})
    if not _is_number(tolerance) or tolerance < 0:
        raise CannotCompare(f"{label}: `tolerance` is a number, 0 or more.")
    if not isinstance(agreed, dict) or not all(map(_is_number, agreed.values())):
        raise CannotCompare(f"{label}: `totals` gives for each column how much its sum changes.")
    if reasons is None:
        if tolerance or agreed:
            raise CannotCompare(f"{label}: `tolerance` and `totals` go with `reasons`; an empty list means that no row may move.")
        return {"reasons": None}
    if not isinstance(reasons, list) or case["output"] != "rows" or case["speedup"] is not None:
        raise CannotCompare(f"{label}: `reasons` is a list, goes with `output: rows`, and leaves out `speedup`.")
    return {"reasons": [_reason(f"{label}, reason {n}", reason, len(case["key"])) for n, reason in enumerate(reasons, 1)],
            "tolerance": tolerance, "totals": agreed}


def _case(node, number):
    label = f"Case {number}"
    _known_keys(label, node, CASE_KEYS)
    # Keys keep their digits as written; what the check calculates with are numbers.
    totals = node.get("totals", {})
    node = {**{key: plain(value) for key, value in node.items()},
            "totals": {column: plain(value) for column, value in totals.items()} if isinstance(totals, dict) else totals}
    run = node.get("run")
    if not isinstance(run, str) or not run.strip():
        raise CannotCompare(f"{label} has no `run` command.")
    case = {"name": str(node.get("name") or run)[:80], "run": run, "output": node.get("output", "exact"),
            "key": _texts(f"{label}: `key`", node.get("key", [])),
            "ignore": _texts(f"{label}: `ignore`", node.get("ignore", [])),
            "speedup": node.get("speedup"), "pairs": node.get("pairs", 5)}
    if case["output"] not in OUTPUTS:
        raise CannotCompare(f"{label}: `output` is one of {', '.join(OUTPUTS)}.")
    if (case["output"] == "rows") != bool(case["key"]):
        raise CannotCompare(f"{label}: `key` names the columns that identify a row, and goes with `output: rows`.")
    if case["speedup"] is None and case["output"] == "ignore":
        raise CannotCompare(f"{label} compares nothing: give it a `speedup`, or compare its output.")
    if case["speedup"] is not None and not (_is_number(case["speedup"]) and case["speedup"] > 1):
        raise CannotCompare(f"{label}: `speedup` is how many times faster the new code must be, more than 1.")
    if not isinstance(case["pairs"], int) or not 3 <= case["pairs"] <= 20:
        raise CannotCompare(f"{label}: `pairs` is a whole number from 3 to 20.")
    return {**case, **_moving(label, node, case)}


def _no_number(name):
    raise ValueError(f"{name} is no number")


def read_plan(worktree, file):
    path = inside(worktree, file)
    if not os.path.isfile(path):
        raise CannotCompare(f"No {file}: write the workload and what must hold into it.")
    try:
        with open(path, encoding="utf-8") as fh:
            node = read_json(fh.read(), constant=_no_number)
    except (OSError, ValueError) as err:
        raise CannotCompare(f"{file} is not readable JSON: {err}") from err
    _known_keys(file, node, PLAN_KEYS)
    cases = node.get("cases")
    if not isinstance(cases, list) or not cases:
        raise CannotCompare(f"{file} names no cases.")
    setup = node.get("setup", "")
    if not isinstance(setup, str):
        raise CannotCompare(f"{file}: `setup` is one command.")
    files = _texts(f"{file}: `files`", node.get("files", []))
    if len(files) > MOST_FILES:
        raise CannotCompare(f"{file}: `files` names more than {MOST_FILES} files; name their folder.")
    for shared in files:
        if not os.path.lexists(inside(worktree, shared)):
            raise CannotCompare(f"{file}: `files` names `{shared}`, which is not there.")
    read = [_case(case, n) for n, case in enumerate(cases, 1)]
    for case in read:
        if names_checkout(case["run"], worktree):
            raise CannotCompare(f"{case['name']}: `run` reaches into this checkout by its full path, so both sides would run the new code; use a path from the repository's root.")
    return {"setup": setup.strip(), "files": files, "cases": read}
