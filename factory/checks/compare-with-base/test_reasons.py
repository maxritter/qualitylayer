#!/usr/bin/env python3
"""Self-test: python3 test_reasons.py  (rows that are meant to move; temporary git repositories)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True

HERE = os.path.dirname(os.path.abspath(__file__))
OLD = "day,note,orders,net\n1,a,2,10.00\n2,b,1,5.00\n3,c,4,8.00\n"
RUN = f"{sys.executable} show.py"
MOVED = {"why": "Refunds count later.", "columns": ["net"], "keys": [2]}


def git(repo, *args):
    return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                          cwd=repo, check=True, capture_output=True, text=True).stdout


class ReasonsTest(unittest.TestCase):
    def setUp(self):
        self.repo = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.repo)
        git(self.repo, "init", "-q")
        self.write("show.py", "print(open('table.csv').read(), end='')\n")
        self.write("table.csv", OLD)
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "base")
        git(self.repo, "tag", "base")

    def write(self, name, text):
        with open(os.path.join(self.repo, name), "w", encoding="utf-8") as fh:
            fh.write(text)

    def check(self, status, table, *reasons, plan=None, **case):
        self.write("table.csv", table)
        self.write("compare.json", json.dumps({**(plan or {}), "cases": [
            {"name": "Daily", "run": RUN, "output": "rows", "key": ["day"], "reasons": list(reasons), **case}]}))
        res = subprocess.run([sys.executable, os.path.join(HERE, "compare.py"), "--worktree", self.repo, "--base", "base"],
                             capture_output=True, text=True)
        self.assertEqual(res.returncode, 0, res.stderr)
        out = json.loads(res.stdout)
        self.assertEqual(out["status"], status, out)
        return out

    def rules(self, out):
        return [found["ruleId"].split("/")[1] for found in out["findings"]]

    def report(self):
        with open(os.path.join(self.repo, ".qualitylayer", "compare", "result.json"), encoding="utf-8") as fh:
            return json.load(fh)

    def test_a_reason_covers_its_row_and_column(self):
        out = self.check("passed", OLD.replace("5.00", "4.00"), MOVED, totals={"net": -1, "orders": 0})
        self.assertIn("1 of 3 rows moved, 0 without a reason; totals: net -1.00", out["summary"])
        told = self.report()[0]
        self.assertEqual(told["reasons"], [{"why": MOVED["why"], "rows": 1, "change": {"net": "-1.00"}, "example": "2: net 5.00 -> 4.00"}])
        self.assertEqual(told["totals"]["orders"], {"before": "7", "now": "7", "change": "0"})
        self.assertNotIn("note", told["totals"])

    def test_another_row_or_column_needs_its_own(self):
        self.assertEqual(self.rules(self.check("failed", OLD.replace("5.00", "4.00").replace("8.00", "9.00"), MOVED)), ["no-reason"])
        out = self.check("failed", OLD.replace("2,b,1,5.00", "2,b,3,4.00"), MOVED)
        self.assertEqual(self.rules(out), ["no-reason"])
        self.assertIn("orders moved in 1 rows without an agreed reason (orders +2). 2: orders 1 -> 3", out["findings"][0]["message"])

    def test_an_expected_row_has_to_move(self):
        self.assertEqual(self.rules(self.check("failed", OLD.replace("5.00", "4.00"), {**MOVED, "keys": [2, 3]})), ["did-not-move"])
        self.assertEqual(self.rules(self.check("failed", OLD, {**MOVED, "keys": "all"})), ["did-not-move"])

    def test_every_named_column_of_every_named_row_has_to_move(self):
        out = self.check("failed", OLD.replace("5.00", "4.00"), {**MOVED, "columns": ["net", "orders"]})
        self.assertEqual(self.rules(out), ["did-not-move"])
        self.assertIn("1 values should have changed and did not (2: orders). Reason given: Refunds count later.", out["findings"][0]["message"])
        out = self.check("failed", OLD.replace("5.00", "4.00"), {**MOVED, "keys": [2, 9]})
        self.assertIn("(9: net)", out["findings"][0]["message"])

    def test_all_is_every_row_but_the_ones_named_as_staying(self):
        table, every = OLD.replace("5.00", "4.00").replace("8.00", "9.00"), {**MOVED, "keys": "all"}
        out = self.check("failed", table, every)
        self.assertIn("1 values should have changed and did not (1: net)", out["findings"][0]["message"])
        self.check("passed", table, {**every, "except": [1]})
        self.assertEqual(self.rules(self.check("failed", table, {**every, "except": [1, 3]})), ["no-reason"])
        self.check("unavailable", table, {**MOVED, "except": [1]})

    def test_all_of_the_rows_that_come_or_go(self):
        go = {"why": "Closed.", "rows": "missing", "keys": "all"}
        self.assertIn("2 rows should be missing and are not (1; 2)", self.check("failed", OLD.replace("3,c,4,8.00\n", ""), go)["findings"][0]["message"])
        self.check("passed", OLD.replace("3,c,4,8.00\n", ""), {**go, "except": [1, 2]})
        come = {"why": "New day.", "rows": "added", "keys": "all"}
        self.assertIn("3 rows should be added and are not", self.check("failed", OLD + "4,d,0,1.00\n", come)["findings"][0]["message"])

    def test_a_total_that_was_not_agreed(self):
        out = self.check("failed", OLD.replace("5.00", "4.00"), MOVED, totals={"net": 0})
        self.assertEqual(self.rules(out), ["total"])
        self.assertEqual(self.rules(self.check("failed", OLD.replace("5.00", "4.00"), MOVED, totals={"note": 0})), ["total"])

    def test_rows_that_come_and_go(self):
        table = OLD.replace("3,c,4,8.00\n", "4,d,0,-2.00\n")
        come, go = {"why": "Refund only.", "rows": "added", "keys": ["4"]}, {"why": "Closed.", "rows": "missing", "keys": ["3"]}
        self.check("passed", table, come, go, totals={"net": -10})
        self.assertEqual(self.rules(self.check("failed", table, come)), ["no-reason"])

    def test_a_new_column_moves_every_row(self):
        table = "day,note,orders,net,tax\n1,a,2,10.00,1\n2,b,1,5.00,1\n3,c,4,8.00,1\n"
        self.check("passed", table, {"why": "Tax is shown.", "columns": ["tax"], "keys": "all"})
        self.assertEqual(self.rules(self.check("failed", table)), ["no-reason"])

    def test_new_rows_that_cannot_be_read_by_their_key_fail(self):
        for row in ("3,c,4,8.00\n", "4,d,1,2.00,9\n"):
            self.assertEqual(self.rules(self.check("failed", OLD + row)), ["rows-broken"])

    def test_a_value_two_reasons_cover_counts_for_neither_alone(self):
        pending = {"why": "Pending ones are left out.", "columns": ["net"], "keys": [2, 3]}
        self.check("passed", OLD.replace("5.00", "4.00").replace("8.00", "9.00"), MOVED, pending)
        self.assertEqual([(told["why"], told["rows"], told["change"]) for told in self.report()[0]["reasons"]],
                         [("Refunds count later. + Pending ones are left out.", 1, {"net": "-1.00"}),
                          ("Pending ones are left out.", 1, {"net": "+1.00"})])

    def test_tolerance_is_for_numbers_only(self):
        self.check("passed", OLD.replace("5.00", "5.004"), tolerance=0.01)
        self.check("failed", OLD.replace("5.00", "5.004"))
        self.check("failed", OLD.replace(",b,", ",007,").replace(",c,", ",7,"), tolerance=9)

    def test_unavailable(self):
        for wrong in ({"speedup": 2}, {"tolerance": -1}, {"totals": {"net": "0"}}, {"output": "exact", "key": []}):
            self.check("unavailable", OLD, MOVED, **wrong)
        for reason in ({**MOVED, "why": ""}, {**MOVED, "columns": []}, {**MOVED, "keys": []}, {**MOVED, "rows": "moved"}):
            self.check("unavailable", OLD, reason)
        self.write("show.py", "import os\nprint('day,net\\n1,' + str(os.getpid()))\n")
        git(self.repo, "commit", "-qam", "base")
        git(self.repo, "tag", "-f", "base")
        self.assertIn("other rows on every run", self.check("unavailable", OLD)["summary"])

    def in_report(self):
        return sorted(os.listdir(os.path.join(self.repo, ".qualitylayer", "compare")))

    def test_the_report_is_no_part_of_the_change_and_never_passes_for_a_new_one(self):
        self.check("passed", OLD.replace("5.00", "4.00"), MOVED)
        self.assertEqual(sorted(git(self.repo, "status", "--porcelain").split()), ["??", "M", "compare.json", "table.csv"])
        self.assertEqual(len(self.report()[0]["files"]), 2)
        # It could not run, so it removes nothing and says whose figures still stand there.
        self.assertIn("from an earlier comparison", self.check("unavailable", OLD, {**MOVED, "why": ""})["summary"])
        self.assertEqual(self.report()[0]["reasons"][0]["rows"], 1)
        # It ran: nothing of the last one is left.
        self.check("unavailable", OLD, run="true")
        self.assertFalse(os.path.exists(os.path.join(self.repo, ".qualitylayer", "compare")))

    def test_only_what_a_comparison_wrote_is_removed(self):
        folder = os.path.join(self.repo, ".qualitylayer", "compare")
        os.makedirs(folder)
        self.write(".qualitylayer/compare/sample.csv", "kept\n")
        self.check("passed", OLD.replace("5.00", "4.00"), MOVED)
        self.assertEqual(self.in_report(), [".comparison.json", ".gitignore", "1-daily-before.txt", "1-daily-now.txt", "result.json", "sample.csv"])
        self.write(".qualitylayer/compare/1-daily-now.txt", "my notes\n")
        self.check("passed", OLD.replace("5.00", "4.00"), MOVED, name="Weekly")
        self.assertIn("1-daily-now.txt", self.in_report())
        self.assertNotIn("1-daily-before.txt", self.in_report())
        self.check("passed", OLD, reasons=None)
        self.assertEqual(self.in_report(), [".gitignore", "1-daily-now.txt", "sample.csv"])

    def test_an_ignore_file_somebody_else_put_there_stays(self):
        os.makedirs(os.path.join(self.repo, ".qualitylayer", "compare"))
        self.write(".qualitylayer/compare/.gitignore", "*\n")
        self.check("passed", OLD.replace("5.00", "4.00"), MOVED)
        self.check("passed", OLD, reasons=None)
        self.assertEqual(self.in_report(), [".gitignore"])

    def test_a_file_in_the_way_is_named_and_stays(self):
        os.makedirs(os.path.join(self.repo, ".qualitylayer", "compare"))
        self.write(".qualitylayer/compare/result.json", "by hand")
        self.assertIn("compare/result.json was not written by a comparison", self.check("unavailable", OLD.replace("5.00", "4.00"), MOVED)["summary"])
        with open(os.path.join(self.repo, ".qualitylayer/compare/result.json"), encoding="utf-8") as fh:
            self.assertEqual(fh.read(), "by hand")

    @unittest.skipIf(os.name == "nt", "links need a permission on Windows")
    def test_nothing_is_written_or_removed_through_a_link(self):
        outside = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, outside)
        os.mkdir(os.path.join(self.repo, ".qualitylayer"))
        os.symlink(outside, os.path.join(self.repo, ".qualitylayer", "compare"))
        self.assertIn("leads elsewhere", self.check("unavailable", OLD.replace("5.00", "4.00"), MOVED)["summary"])
        self.assertEqual(os.listdir(outside), [])

    def test_input_that_git_ignores_reaches_both_sides(self):
        self.write("show.py", "print(open('sample.csv').read(), end='')\n")
        self.write(".gitignore", "sample.csv\n")
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "base")
        git(self.repo, "tag", "-f", "base")
        self.write("sample.csv", OLD)
        self.check("passed", OLD + "\n", plan={"files": ["sample.csv"]})


if __name__ == "__main__":
    unittest.main(verbosity=2)
