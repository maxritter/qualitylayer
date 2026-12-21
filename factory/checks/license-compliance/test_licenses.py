#!/usr/bin/env python3
"""Self-test: python3 test_licenses.py  (standard library only, temporary git repositories)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "licenses.py")
FIX = os.path.join(HERE, "fixtures")


def git(repo, *args):
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args], cwd=repo, check=True, capture_output=True)


def run(repo, *extra):
    res = subprocess.run([sys.executable, SCRIPT, "--worktree", repo, *extra], capture_output=True, text=True)
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


class LicenseTest(unittest.TestCase):
    def setUp(self):
        self.repo = tempfile.mkdtemp()
        git(self.repo, "init", "-q")
        with open(os.path.join(self.repo, "README.md"), "w") as fh:
            fh.write("app\n")
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "base")
        git(self.repo, "tag", "base")

    def tearDown(self):
        shutil.rmtree(self.repo)

    def lock(self, name):
        shutil.copy(os.path.join(FIX, name), os.path.join(self.repo, "package-lock.json"))

    def test_passed_on_permissive_lockfile(self):
        self.lock("package-lock.json")
        out = run(self.repo, "--since", "base")
        self.assertEqual(out["status"], "passed", out)
        self.assertEqual(out["checked"], 4)  # dev dependency skipped

    def test_failed_on_denied_or_not_allowed(self):
        self.lock("package-lock-copyleft.json")
        out = run(self.repo, "--since", "base")
        self.assertEqual(out["status"], "failed", out)
        rules = sorted(f["ruleId"] for f in out["findings"])
        self.assertEqual(rules, ["license-compliance/denied", "license-compliance/unknown"])
        self.lock("package-lock.json")
        out = run(self.repo, "--since", "base", "--allow", "MIT,Apache-2.0,BSD-*,ISC")
        self.assertEqual(out["status"], "failed", out)
        self.assertEqual([f["message"].split()[0] for f in out["findings"]], ["caniuse-lite"])  # dompurify passes via OR

    def test_venv_metadata(self):
        site = os.path.join(self.repo, ".venv", "lib", "python3.12", "site-packages")
        for name in ("psycopg", "httpx"):
            os.makedirs(os.path.join(site, f"{name}.dist-info"))
            shutil.copy(os.path.join(FIX, "venv-sample", f"{name}-METADATA.txt"), os.path.join(site, f"{name}.dist-info", "METADATA"))
        out = run(self.repo, "--all")
        self.assertEqual(out["status"], "passed", out)  # LGPL is not denied by default
        out = run(self.repo, "--all", "--deny", "LGPL-*")
        self.assertEqual(out["status"], "failed", out)

    def test_not_needed_without_changed_sources(self):
        self.assertEqual(run(self.repo, "--since", "base")["status"], "not-needed")

    def test_unavailable(self):
        self.assertEqual(run(self.repo, "--since", "no-such-ref")["status"], "unavailable")
        with open(os.path.join(self.repo, "package-lock.json"), "w") as fh:
            fh.write("{ not json")
        out = run(self.repo, "--since", "base")
        self.assertEqual(out["status"], "unavailable", out)
        self.assertEqual(out["notChecked"][0]["path"], "package-lock.json")


if __name__ == "__main__":
    unittest.main(verbosity=2)
