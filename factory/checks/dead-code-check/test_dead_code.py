#!/usr/bin/env python3
"""Self-test: python3 test_dead_code.py  (standard library only, temporary git repositories)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "dead_code.py")
FIX = os.path.join(HERE, "fixtures")


def git(repo, *args):
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args], cwd=repo, check=True, capture_output=True)


def run(repo, *extra, env=None):
    res = subprocess.run([sys.executable, SCRIPT, "--worktree", repo, *extra], capture_output=True, text=True,
                         env={**os.environ, **(env or {})})
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


class DeadCodeTest(unittest.TestCase):
    def setUp(self):
        self.repo = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.repo, "app"))
        self.put("billing_base.py.txt", "app/billing.py")
        self.put("checkout.py.txt", "app/checkout.py")
        with open(os.path.join(self.repo, "README.md"), "w") as fh:
            fh.write("shop\n")
        git(self.repo, "init", "-q")
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "base")
        git(self.repo, "tag", "base")

    def tearDown(self):
        shutil.rmtree(self.repo)

    def put(self, fixture, rel):
        shutil.copy(os.path.join(FIX, fixture), os.path.join(self.repo, rel))

    def test_passed_when_new_symbols_are_used(self):
        with open(os.path.join(self.repo, "app", "billing.py"), "a") as fh:
            fh.write("\n\ndef apply_discount(total, percent):\n    return total\n")
        out = run(self.repo, "--since", "base")
        self.assertEqual(out["status"], "passed", out)

    def test_failed_on_new_unused_symbol_and_file(self):
        self.put("billing_head.py.txt", "app/billing.py")
        os.makedirs(os.path.join(self.repo, "lib"))
        self.put("format.ts.txt", "lib/format.ts")
        with open(os.path.join(self.repo, "app", "routed.ts"), "w") as fh:  # file-system routes load by path
            fh.write("export default function Page() { return null }\n")
        out = run(self.repo, "--since", "base")
        self.assertEqual(out["status"], "failed", out)
        messages = sorted(f["message"] for f in out["findings"])
        self.assertTrue(any("`legacy_rounding`" in m for m in messages), messages)
        self.assertTrue(any("`UNUSED_CURRENCY_SYMBOLS`" in m for m in messages), messages)
        self.assertTrue(any("lib/format.ts is new" in m for m in messages), messages)
        self.assertFalse(any("apply_discount" in m or "invoice_total" in m or "routed.ts" in m for m in messages), messages)

    def test_not_needed_without_source_changes(self):
        self.assertEqual(run(self.repo, "--since", "base")["status"], "not-needed")
        with open(os.path.join(self.repo, "README.md"), "a") as fh:
            fh.write("more\n")
        self.assertEqual(run(self.repo, "--since", "base")["status"], "not-needed")

    def test_unavailable(self):
        self.assertEqual(run(self.repo, "--since", "no-such-ref")["status"], "unavailable")
        self.put("billing_head.py.txt", "app/billing.py")
        out = run(self.repo, "--since", "base", "--engine", "vulture", env={"PATH": os.path.dirname(shutil.which("git"))})
        self.assertEqual(out["status"], "unavailable", out)
        with open(os.path.join(self.repo, "app", "billing.py"), "w") as fh:
            fh.write("def broken(:\n")
        out = run(self.repo, "--since", "base")
        self.assertEqual(out["status"], "unavailable", out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
