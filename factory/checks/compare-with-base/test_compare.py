#!/usr/bin/env python3
"""Self-test: python3 test_compare.py  (standard library only, temporary git repositories)."""
import hashlib
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from decimal import Decimal
from unittest import mock

sys.dont_write_bytecode = True

import compare
import sides
from check_result import CannotCompare
from compare import judge_time, run_case

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "compare.py")
OLD = "print('id,cents\\n1,500\\n2,80')\n"
NEW = "# faster\n" + OLD
RUN = f"{sys.executable} report.py"


def git(repo, *args):
    return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                          cwd=repo, check=True, capture_output=True, text=True).stdout


class CompareTest(unittest.TestCase):
    def setUp(self):
        self.repo = os.path.realpath(tempfile.mkdtemp())
        self.scratch = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.repo)
        self.addCleanup(shutil.rmtree, self.scratch)
        git(self.repo, "init", "-q")
        self.write("report.py", OLD)
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "base")
        git(self.repo, "tag", "base")

    def write(self, name, text):
        with open(os.path.join(self.repo, name), "w", encoding="utf-8") as fh:
            fh.write(text)

    def plan(self, *cases, **more):
        self.write("compare.json", json.dumps({"cases": list(cases), **more}))

    def command(self, *extra):
        return [sys.executable, SCRIPT, "--worktree", self.repo, "--base", "base", *extra]

    def env(self):
        return {**os.environ, "TMPDIR": self.scratch}

    def check(self, status, *extra):
        res = subprocess.run(self.command(*extra), capture_output=True, text=True, env=self.env())
        self.assertEqual(res.returncode, 0, res.stderr)
        out = json.loads(res.stdout)
        self.assertEqual(out["status"], status, out)
        self.assert_nothing_left()
        return out

    def assert_nothing_left(self):
        self.assertEqual(os.listdir(self.scratch), [])
        self.assertEqual(len(git(self.repo, "worktree", "list").splitlines()), 1)

    def rules(self, out):
        return [found["ruleId"].split("/")[1] for found in out["findings"]]

    def test_passed_with_the_same_result(self):
        self.write("report.py", NEW)
        self.plan({"name": "Report", "run": RUN})
        self.assertEqual(self.check("passed")["summary"], "Report: same result.")

    def test_failed_different_result(self):
        self.write("report.py", NEW.replace("2,80", "2,90"))
        self.plan({"run": RUN, "speedup": 1.5})
        out = self.check("failed")
        self.assertEqual(self.rules(out), ["different-result"])
        self.assertIn("was `2,80`, now `2,90`", out["findings"][0]["message"])

    def test_failed_when_the_new_code_or_its_setup_breaks(self):
        self.write("report.py", "raise SystemExit(3)\n")
        self.plan({"run": RUN})
        self.assertEqual(self.rules(self.check("failed")), ["run-failed"])
        self.plan({"run": RUN}, setup=RUN)
        self.assertEqual(self.rules(self.check("failed")), ["setup-failed"])

    def test_rows_by_key(self):
        case = {"run": RUN, "output": "rows", "key": ["id"]}
        self.write("report.py", "print('id,cents\\n2,80\\n1,500')\n")
        self.plan(case)
        self.check("passed")
        self.write("report.py", "print('id,cents\\n2,90\\n3,1')\n")
        message = self.check("failed")["findings"][0]["message"]
        for part in ("1 of 2 rows missing (1)", "1 rows added (3)", "2: cents '80' -> '90'"):
            self.assertIn(part, message)
        self.write("report.py", "print('id,cents\\n1,500\\n2,80\\n2,80')\n")
        self.assertIn("two rows share the key 2", self.check("failed")["findings"][0]["message"])
        self.write("report.py", "print('[{\"id\": \"1\", \"cents\": \"7\"}, {\"id\": \"2\", \"cents\": \"8\"}]')\n")
        self.plan({**case, "ignore": ["cents"]})
        self.check("passed")

    def test_a_shared_file_and_uncommitted_work_reach_both_sides(self):
        self.write("report.py", OLD + "# edited\n")
        self.write("bench.py", "import report\n")
        self.plan({"run": f"{sys.executable} bench.py"}, files=["bench.py"])
        self.check("passed")
        self.plan({"run": f"{sys.executable} bench.py"})
        self.check("unavailable")

    def test_an_ignored_file_reaches_both_sides(self):
        self.write(".gitignore", "input.csv\n")
        self.write("input.csv", "1\n")
        self.plan({"run": f"{sys.executable} -c \"print(open('input.csv').read())\""}, files=["input.csv"])
        self.check("passed")

    def inputs(self):
        self.write(".gitignore", "input.csv\ndata/\n")
        self.write("input.csv", "1\n")
        os.makedirs(os.path.join(self.repo, "data"), exist_ok=True)
        self.write("data/a.csv", "1\n")
        self.plan({"run": RUN}, files=["input.csv", "data"])
        return {each["path"]: each["sha256"] for each in self.check("passed")["inputs"]}

    def test_it_names_its_inputs_by_their_content(self):
        first = self.inputs()
        self.assertEqual(sorted(first), ["compare.json", "data", "input.csv"])
        self.assertEqual(first["input.csv"], hashlib.sha256(b"1\n").hexdigest())
        self.assertEqual(self.inputs(), first)
        self.write("data/b.csv", "1\n")
        self.assertNotEqual(self.inputs()["data"], first["data"])

    def test_an_input_that_changes_while_it_is_copied_proves_nothing(self):
        self.write(".gitignore", "compare.json\ninput.csv\n")
        for name, text in (("compare.json", json.dumps({"cases": [{"run": "echo new-command"}], "files": ["input.csv"]})), ("input.csv", "2\n")):
            self.write("input.csv", "1\n")
            self.plan({"run": RUN}, files=["input.csv"])
            with mock.patch.object(sides, "copy_over", self.copying(name, text)), self.subTest(name=name), \
                    self.assertRaisesRegex(CannotCompare, "changed while"):
                compare.compare(self.repo, "base", "compare.json", mock.Mock())

    def copying(self, name, text):
        """Copies as before, and changes the named file between the two sides."""
        def copied(source, target, names, real=sides.copy_over):
            real(source, target, names)
            self.write(name, text)
        return copied

    def test_a_named_file_that_is_not_there_is_refused(self):
        self.write("report.py", NEW)
        self.plan({"run": RUN}, files=["data/sampel.csv"])
        self.assertIn("`data/sampel.csv`, which is not there", self.check("unavailable")["summary"])

    @unittest.skipIf(os.name == "nt", "links need a permission on Windows")
    def test_a_folder_linked_from_outside_is_refused(self):
        os.mkdir(os.path.join(self.repo, "data"))
        os.symlink(self.scratch, os.path.join(self.repo, "data", "more"))
        self.plan({"run": RUN}, files=["data"])
        self.assertIn("`data/more` links to a folder", self.check("unavailable")["summary"])

    def test_git_that_fails_is_never_an_empty_change(self):
        for broken in ("diff", "ls-files"):
            def failing(cwd, *args):
                return None if args[0] == broken else real(cwd, *args)
            real = sides.git
            with mock.patch.object(sides, "git", failing), self.assertRaisesRegex(CannotCompare, "Git could not list"):
                with sides.Sides(self.repo, "base", []):
                    pass

    def test_a_command_with_the_full_path_of_this_checkout_is_refused(self):
        self.write("report.py", NEW.replace("2,80", "2,90"))
        self.plan({"run": f"{sys.executable} {self.repo}/report.py"})
        self.assertIn("both sides would run the new code", self.check("unavailable")["summary"])

    @unittest.skipIf(os.name == "nt", "links need a permission on Windows")
    def test_every_way_to_name_this_checkout_is_refused(self):
        self.write("report.py", NEW.replace("2,80", "2,90"))
        link = os.path.join(self.scratch_of_links(), "shop")
        os.symlink(self.repo, link)
        for run in (f"{sys.executable} {link}/report.py", f"cd '{link}' && {RUN}", f'{sys.executable} "$QL_WORKTREE/report.py"', f"{sys.executable} {self.repo}"):
            with self.subTest(run=run):
                self.plan({"run": run})
                self.assertIn("both sides would run the new code", self.check("unavailable")["summary"])

    def scratch_of_links(self):
        folder = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, folder)
        return folder

    def test_a_folder_beside_this_checkout_is_not_this_checkout(self):
        self.write("report.py", NEW)
        beside = f"{self.repo}-data"
        os.mkdir(beside)
        self.addCleanup(shutil.rmtree, beside)
        self.plan({"run": f"{RUN} && ls {beside}"})
        self.check("passed")

    def test_the_whole_checkout_is_no_shared_file(self):
        self.write("report.py", NEW)
        for whole in (".", "./"):
            self.plan({"run": RUN}, files=[whole])
            self.assertIn("the whole repository", self.check("unavailable")["summary"])

    def test_a_column_that_is_not_compared_is_named(self):
        self.write("report.py", NEW.replace("2,80", "2,90"))
        self.plan({"name": "Report", "run": RUN, "output": "rows", "key": ["id"], "ignore": ["cents"]})
        self.assertEqual(self.check("passed")["summary"], "Report: same result, cents not compared.")

    def test_a_file_named_like_the_base_is_no_reason_to_stop(self):
        self.write("base", "1")
        self.write("report.py", NEW)
        self.plan({"run": RUN})
        self.check("passed")

    @unittest.skipIf(os.name == "nt", "links need a permission on Windows")
    def test_nothing_is_written_through_a_link_of_the_old_version(self):
        outside = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, outside)
        kept = os.path.join(outside, "bench.py")
        with open(kept, "w", encoding="utf-8") as fh:
            fh.write("print('kept')\n")
        link = os.path.join(self.repo, "bench")
        os.symlink(outside, link)
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "link")
        git(self.repo, "tag", "-f", "base")
        os.remove(link)
        os.mkdir(link)
        self.write("bench/bench.py", "print('new')\n")
        self.plan({"run": f"{sys.executable} bench/bench.py"}, files=["bench/bench.py"])
        self.assertIn("through a link", self.check("unavailable")["summary"])
        self.plan({"run": f"{sys.executable} bench/bench.py"}, files=["bench"])
        self.check("passed")
        with open(kept, encoding="utf-8") as fh:
            self.assertEqual(fh.read(), "print('kept')\n")

    def test_a_folder_that_became_a_file(self):
        os.mkdir(os.path.join(self.repo, "data"))
        self.write("data/a.txt", "1")
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "folder")
        shutil.rmtree(os.path.join(self.repo, "data"))
        self.write("data", "1")
        self.plan({"run": RUN})
        self.check("passed")

    def test_not_needed(self):
        self.check("not-needed")

    def test_unavailable(self):
        self.write("report.py", NEW)
        self.assertIn("No compare.json", self.check("unavailable")["summary"])
        self.assertIn("no commit gone", self.check("unavailable", "--base", "gone")["summary"])
        self.write("compare.json", "{ broken")
        self.check("unavailable")
        self.plan({"run": RUN, "speedUp": 5})
        self.assertIn("unknown keys speedUp", self.check("unavailable")["summary"])
        self.plan({"run": RUN}, setup="exit 4")
        self.assertIn("The setup failed on the old code", self.check("unavailable")["summary"])
        self.plan({"run": RUN}, files=["../outside.py"])
        self.check("unavailable")
        self.plan({"run": f"{sys.executable} -c 'import os; print(os.urandom(9))'"})
        self.assertIn("another output on every run", self.check("unavailable")["summary"])
        self.plan({"run": f"{RUN} > table.csv"})
        self.assertIn("neither side printed anything", self.check("unavailable")["summary"])

    @unittest.skipIf(os.name == "nt", "Windows ends a process without a signal")
    def test_stopped_from_outside_it_leaves_nothing(self):
        self.write("report.py", NEW)
        self.plan({"run": f"{sys.executable} -c 'import time; time.sleep(60)'"})
        run = subprocess.Popen(self.command(), env=self.env(), stdout=subprocess.DEVNULL, start_new_session=True)
        while not (os.listdir(self.scratch) and os.path.isdir(os.path.join(self.scratch, os.listdir(self.scratch)[0], "new"))):
            time.sleep(0.05)
        os.killpg(run.pid, signal.SIGTERM)
        run.wait(30)
        self.assert_nothing_left()


class FixedSide:
    """A side whose runs take the seconds it is given."""

    def __init__(self, label, times):
        self.label, self.times = label, iter(times)

    def run(self, _):
        return 0, b"1,500", "", next(self.times)


class TimeTest(unittest.TestCase):
    """The rule on given numbers: no real timing decides these."""

    CASE = {"name": "Report", "run": "report", "output": "exact", "ignore": [], "speedup": 5, "pairs": 3}

    def test_a_timed_case(self):
        # The first run of each side does not count.
        old, new = FixedSide("old", [9, 2, 2, 2]), FixedSide("new", [9, 0.2, 0.2, 0.2])
        told, found = run_case(self.CASE, old, new)
        self.assertIsNone(found)
        self.assertIn("10.00x as fast", told)
        self.assertIn("same result", told)

    def rule(self, old, new):
        found = judge_time(self.CASE, old, new)[1]
        return found and found["ruleId"].split("/")[1]

    def test_the_rule(self):
        old = [2.5, 2.6, 2.4, 2.5, 2.7]
        self.assertIsNone(judge_time({**self.CASE, "speedup": Decimal("1.5")}, old, [1.2, 1.3, 1.2, 1.2, 1.3])[1])
        self.assertIsNone(self.rule(old, [0.2, 0.21, 0.2, 0.9, 0.2]))
        self.assertEqual(self.rule(old, [1.2, 1.3, 1.2, 1.2, 1.3]), "target-missed")
        self.assertEqual(self.rule(old, [2.4, 2.6, 2.3, 2.5, 2.6]), "inside-noise")
        self.assertEqual(self.rule([2.50, 2.51, 2.50, 2.50, 2.51], [2.45, 2.46, 2.45, 2.45, 2.46]), "inside-noise")
        self.assertEqual(self.rule(old, [3.5, 3.6, 3.4, 3.5, 3.7]), "slower")


if __name__ == "__main__":
    unittest.main(verbosity=2)
