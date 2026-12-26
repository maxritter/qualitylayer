#!/usr/bin/env python3
"""Old against new: the same setup and commands on the code before and after the change, comparing
output, rows or time. Python 3.9+ standard library only."""
import argparse
import os
import signal
import statistics
import sys

# A component's folder is hashed: importing a neighbour must not leave a __pycache__ in it.
sys.dont_write_bytecode = True

from check_result import CannotCompare, emit, finding
from inputs import digests
from outputs import difference, says_nothing
from plan import read_plan
from reasons import explain
from report import FOLDER, Report
from sides import Sides, changed_files

# Two runs of the same code easily differ by this much on a computer that does other work too.
NOISE = 1.05


def seconds(value):
    return f"{value * 1000:.0f} ms" if value < 1 else f"{value:.2f} s"


def quartiles(times):
    low, _, high = statistics.quantiles(times, n=4, method="inclusive")
    return low, high


def described(times):
    low, high = quartiles(times)
    return f"{seconds(statistics.median(times))} (half of the runs {seconds(low)} to {seconds(high)})"


def judge_time(case, old, new):
    """(what was measured, finding or None)"""
    gain = statistics.median(old) / statistics.median(new)
    measured = f"{case['name']}: {gain:.2f}x as fast, {described(old)} before, {described(new)} now, {len(old)} pairs"
    if gain < 1 / NOISE and quartiles(new)[0] > quartiles(old)[1]:
        return measured, finding("slower", case["name"], f"{measured}. The new code is slower.")
    if gain < NOISE or quartiles(old)[0] <= quartiles(new)[1]:
        return measured, finding(
            "inside-noise", case["name"], f"{measured}. That lies inside the noise of the measurement, so it proves no gain.",
            "If the change should be faster, give the case more data or more pairs, so the gain stands out.")
    if gain < case["speedup"]:
        return measured, finding("target-missed", case["name"], f"{measured}. The target is {case['speedup']:g}x.")
    return measured, None


def run_side(case, side):
    code, out, tail, took = side.run(case["run"])
    if code == 0:
        return out, took
    if side.label == "old":
        raise CannotCompare(f"the old code failed it (exit {code}): {tail[-120:]}")
    raise ChangedResult(finding("run-failed", case["name"], f"{case['name']}: the new code fails (exit {code}).\n{tail}"))


def run_both(case, old, new):
    before, _ = run_side(case, old)
    after, _ = run_side(case, new)
    if says_nothing(case, before) and says_nothing(case, after):
        raise CannotCompare("neither side printed anything to compare")
    return before, after


class ChangedResult(Exception):
    """The new code answers differently, so its time does not count."""

    def __init__(self, found):
        super().__init__(found["message"])
        self.found = found


def compare_outputs(case, old, new, again):
    """Old against new; before a difference counts, the old code has to agree with itself."""
    differs = difference(case, old, new)
    if differs is None:
        return
    if difference(case, old, again()) is not None:
        raise CannotCompare("the old code gives another output on every run; make the command repeatable")
    raise ChangedResult(finding("different-result", case["name"], f"{case['name']}: the result changed: {differs}."))


def run_case(case, old, new):
    """(what was found out, finding or None)"""
    before, after = run_both(case, old, new)
    compare_outputs(case, before, after, lambda: run_side(case, old)[0])
    same = "output not compared" if case["output"] == "ignore" else ", ".join(["same result", *(f"{column} not compared" for column in case["ignore"])])
    if case["speedup"] is None:
        return f"{case['name']}: {same}", None
    # The first run of each side warmed the caches and does not count. The order swaps every pair.
    times = {"old": [], "new": []}
    for pair in range(case["pairs"]):
        for side in (old, new) if pair % 2 == 0 else (new, old):
            out, took = run_side(case, side)
            times[side.label].append(took)
            compare_outputs(case, before, out, lambda: run_side(case, old)[0])
    measured, found = judge_time(case, times["old"], times["new"])
    return f"{measured}, {same}", found


def run_moving_case(case, old, new):
    """(one line, findings, (report, old output, new output)) for a case that gives reasons."""
    before, after = run_both(case, old, new)
    line, findings, told = explain(case, before, after)
    if before != after and explain({**case, "reasons": [], "totals": {}}, before, run_side(case, old)[0])[1]:
        raise CannotCompare("the old code gives other rows on every run; leave out what changes with `ignore`")
    return line, findings, (told, before, after)


def set_up(command, side):
    code, _, tail, _ = side.run(command) if command else (0, b"", "", 0)
    if code == 0:
        return
    if side.label == "old":
        raise CannotCompare(f"The setup failed on the old code (exit {code}): {tail[-160:]}")
    emit("failed", "The setup works on the old code and fails on the new one.",
         [finding("setup-failed", "setup", f"`{command}` fails on the new code (exit {code}).\n{tail}")])


def compare_all(cases, old, new, report):
    told, findings, not_compared, seen = [], [], [], {}
    for number, case in enumerate(cases, 1):
        try:
            if case["reasons"] is not None:
                line, found, seen[number] = run_moving_case(case, old, new)
                told.append(line)
                findings += found
                continue
            line, found = run_case(case, old, new)
            told.append(line)
            findings += [found] if found else []
        except ChangedResult as changed:
            told.append(changed.found["message"].splitlines()[0])
            findings.append(changed.found)
        except CannotCompare as err:
            not_compared.append(f"{case['name']}: {err}")
    report.write(seen)
    return told, findings, not_compared


def compare(worktree, base, file, report):
    """Runs the comparison and ends with its verdict; a CannotCompare says why there is none."""
    if not changed_files(worktree, base):
        emit("not-needed", "Nothing changed, so there is nothing to compare.")
    plan = read_plan(worktree, file)
    cases = plan["cases"]
    report.plan(cases)
    inputs = digests(worktree, [file, *plan["files"]])
    with Sides(worktree, base, plan["files"]) as (old, new):
        # The result names what both sides got and what was compared, so none of it may have moved meanwhile.
        if (read_plan(worktree, file), digests(worktree, [file, *plan["files"]])) != (plan, inputs):
            raise CannotCompare(f"{file} or a file it names changed while both sides got theirs: run the comparison again.")
        set_up(plan["setup"], old)
        # From here on it runs, so what the last one left no longer counts.
        report.clear()
        set_up(plan["setup"], new)
        told, findings, not_compared = compare_all(cases, old, new, report)
    checked = len(cases) - len(not_compared)
    if findings:
        emit("failed", "; ".join(told), findings, not_compared, checked=checked, inputs=inputs)
    if not_compared:
        emit("unavailable", "Not compared: " + "; ".join(not_compared), checked=checked, not_checked=not_compared)
    emit("passed", "; ".join(told) + ".", checked=checked, inputs=inputs)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--worktree", required=True)
    ap.add_argument("--base", required=True)
    ap.add_argument("--file", default="compare.json")
    a = ap.parse_args()
    # Stopped from outside, the temporary checkouts still go.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    worktree = os.path.realpath(a.worktree)
    report = Report(worktree)
    try:
        compare(worktree, a.base, a.file.strip() or "compare.json", report)
    except CannotCompare as err:
        earlier = f" The figures in {FOLDER} are from an earlier comparison." if report.is_there() else ""
        emit("unavailable", str(err)[:300 - len(earlier)] + earlier)


if __name__ == "__main__":
    main()
