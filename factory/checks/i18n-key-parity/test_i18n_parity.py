#!/usr/bin/env python3
"""Self-test: python3 test_i18n_parity.py  (standard library only, temporary git repositories)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "i18n_parity.py")
FIX = os.path.join(HERE, "fixtures", "sample-locales")


def git(repo, *args):
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args], cwd=repo, check=True, capture_output=True)


def run(repo, *extra):
    res = subprocess.run([sys.executable, SCRIPT, "--worktree", repo, *extra], capture_output=True, text=True)
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


class I18nParityTest(unittest.TestCase):
    def setUp(self):
        self.repo = tempfile.mkdtemp()
        self.loc = os.path.join(self.repo, "src", "locales")
        os.makedirs(self.loc)
        shutil.copy(os.path.join(FIX, "en.json"), self.loc)
        git(self.repo, "init", "-q")
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "base")
        git(self.repo, "tag", "base")

    def tearDown(self):
        shutil.rmtree(self.repo)

    def test_passed_when_locales_match(self):
        shutil.copy(os.path.join(FIX, "de.json"), self.loc)
        out = run(self.repo, "--since", "base")
        self.assertEqual(out["status"], "passed", out)
        self.assertEqual(out["checked"], 1)

    def test_failed_on_missing_keys_and_placeholders(self):
        shutil.copy(os.path.join(FIX, "fr-gaps.json.txt"), os.path.join(self.loc, "fr.json"))
        out = run(self.repo, "--since", "base")
        self.assertEqual(out["status"], "failed", out)
        rules = sorted(f["ruleId"].split("/")[1] for f in out["findings"])
        self.assertEqual(rules, ["missing", "orphan", "placeholder"], out)
        missing = next(f for f in out["findings"] if f["ruleId"].endswith("/missing"))
        self.assertEqual(missing["file"], "src/locales/fr.json")

    def test_namespaced_layout_missing_file(self):
        os.makedirs(os.path.join(self.loc, "en"))
        os.makedirs(os.path.join(self.loc, "de"))
        shutil.copy(os.path.join(FIX, "en.json"), os.path.join(self.loc, "en", "inbox.json"))
        out = run(self.repo, "--since", "base")
        self.assertEqual(out["status"], "failed", out)
        self.assertEqual(out["findings"][0]["ruleId"], "i18n-key-parity/missing-file")

    def test_not_needed(self):
        self.assertEqual(run(self.repo, "--since", "base")["status"], "not-needed")
        empty = tempfile.mkdtemp()
        try:
            self.assertEqual(run(empty)["status"], "not-needed")
        finally:
            shutil.rmtree(empty)

    def test_unavailable(self):
        self.assertEqual(run(self.repo, "--since", "no-such-ref")["status"], "unavailable")
        with open(os.path.join(self.loc, "de.json"), "w") as fh:
            fh.write("{ broken")
        out = run(self.repo, "--since", "base")
        self.assertEqual(out["status"], "unavailable", out)
        out = run(self.repo, "--since", "base", "--base-locale", "pt")
        self.assertEqual(out["status"], "unavailable", out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
