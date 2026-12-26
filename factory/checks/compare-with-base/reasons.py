"""Rows that are meant to move: every difference between old and new needs a reason given beforehand."""
from decimal import Decimal

from check_result import CannotCompare, finding
from moves import change_by_column, example, moves, number, signed, summed, totals
from outputs import SHOWN, by_key, read_rows


def covers(reason, move):
    return (reason["rows"] == move["rows"] and (reason["keys"] is None or move["key"] in reason["keys"])
            and (move["column"] is None or move["column"] in reason["columns"]))


def without_reason(case, open_moves, columns):
    """One finding per column, and one for the rows that came and the rows that went."""
    groups = {}
    for move in open_moves:
        groups.setdefault(move["column"] or f"rows {move['rows']}", []).append(move)
    found = []
    for what, group in sorted(groups.items()):
        said = f"{what} moved in {len(group)} rows" if group[0]["column"] else f"{len(group)} {what}"
        shown = "; ".join(example(move) for move in group[:SHOWN])
        found.append(finding(
            "no-reason", f"{case['name']}/{what}",
            f"{case['name']}: {said} without an agreed reason ({summed(group, columns) or 'no numbers'}). {shown}",
            "Trace one of these rows back to the input. Either the code is wrong, or the rule reaches rows nobody has agreed on yet."))
    return found


def did_not_move(case, reason, all_moves):
    moved = {move["key"] for move in all_moves if covers(reason, move)}
    still = [key for key in reason["keys"] or [] if key not in moved]
    if moved and not still:
        return []
    what = f"{len(still)} rows were expected to move and did not ({'; '.join(still[:SHOWN])})" if still else "no row moved"
    return [finding("did-not-move", f"{case['name']}/{reason['why']}", f"{case['name']}: {what}. Reason given: {reason['why']}")]


def wrong_totals(case, sums):
    found = []
    for column, agreed in sorted(case["totals"].items()):
        if column not in sums:
            found.append(finding("total", f"{case['name']}/{column}", f"{case['name']}: `{column}` is no column of numbers."))
            continue
        change = sums[column][1] - sums[column][0]
        if abs(change - Decimal(str(agreed))) > Decimal(str(case["tolerance"])):
            found.append(finding("total", f"{case['name']}/{column}",
                                 f"{case['name']}: the total of {column} changes by {signed(change)}, agreed was {signed(Decimal(str(agreed)))}."))
    return found


def explain(case, old, new):
    """(one line, findings, what the page and the reviewer need) for two outputs whose rows may move."""
    before = by_key(read_rows(old), case["key"])
    try:
        after = by_key(read_rows(new), case["key"])
    except CannotCompare as err:
        # The old rows have this key and the new ones do not: that is the change's doing.
        found = finding("rows-broken", case["name"], f"{case['name']}: in the new output {err}.")
        return found["message"], [found], {"name": case["name"], "withoutReason": [str(err)]}
    all_moves, sums = moves(before, after, case), totals(before, after, case)
    # A value that moved for several reasons counts under all of them together, so no reason gets the
    # amount of another and the groups still add up to the whole difference.
    groups, open_moves = {}, []
    for move in all_moves:
        why = " + ".join(reason["why"] for reason in case["reasons"] if covers(reason, move))
        (groups.setdefault(why, []) if why else open_moves).append(move)
    findings = without_reason(case, open_moves, sums) + wrong_totals(case, sums)
    for reason in case["reasons"]:
        findings += did_not_move(case, reason, all_moves)
    changed = {column: now - was for column, (was, now) in sums.items() if now != was}
    line = (f"{case['name']}: {len({move['key'] for move in all_moves})} of {len(set(before) | set(after))} rows moved, "
            f"{len({move['key'] for move in open_moves})} without a reason; totals: "
            f"{', '.join(f'{column} {signed(change)}' for column, change in changed.items()) or 'unchanged'}")
    by_size = sorted((move for move in all_moves if move["column"] in sums),
                     key=lambda move: abs(number(move["now"]) - number(move["before"])), reverse=True)
    return line, findings, {
        "name": case["name"], "rows": {"before": len(before), "now": len(after)},
        "totals": {column: {"before": str(was), "now": str(now), "change": signed(now - was)} for column, (was, now) in sums.items()},
        "reasons": [{"why": why, "rows": len({move["key"] for move in group}),
                     "change": {column: signed(change) for column, change in change_by_column(group, sums).items()},
                     "example": example(group[0])} for why, group in groups.items()],
        "withoutReason": [example(move) for move in open_moves[:50]],
        "largest": [example(move) for move in by_size[:10]],
        "notCompared": case["ignore"],
    }
