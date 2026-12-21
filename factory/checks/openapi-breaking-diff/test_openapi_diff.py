#!/usr/bin/env python3
"""Self-test: python3 test_openapi_diff.py  (standard library only, temporary git repositories)."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "openapi_diff.py")
FIX = os.path.join(HERE, "fixtures")


def git(repo, *args):
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args], cwd=repo, check=True, capture_output=True)


def run(repo, since="base", spec="", env=None):
    res = subprocess.run([sys.executable, SCRIPT, "--worktree", repo, "--since", since, "--spec", spec],
                         capture_output=True, text=True, env={**os.environ, **(env or {})})
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


class OpenApiDiffTest(unittest.TestCase):
    def setUp(self):
        self.repo = tempfile.mkdtemp()
        git(self.repo, "init", "-q")
        shutil.copy(os.path.join(FIX, "base.yaml"), os.path.join(self.repo, "openapi.yaml"))
        git(self.repo, "add", ".")
        git(self.repo, "commit", "-qm", "base")
        git(self.repo, "tag", "base")

    def tearDown(self):
        shutil.rmtree(self.repo)

    def put(self, name):
        shutil.copy(os.path.join(FIX, name), os.path.join(self.repo, "openapi.yaml"))

    def test_passed_on_additive_change(self):
        self.put("head-compatible.yaml")
        out = run(self.repo)
        self.assertEqual(out["status"], "passed", out)

    def test_failed_on_breaking_change(self):
        self.put("head-breaking.yaml")
        for env in ({}, {"QL_OPENAPI_NO_PYYAML": "1"}):
            out = run(self.repo, env=env)
            self.assertEqual(out["status"], "failed", out)
            rules = {f["ruleId"].split("/")[1] for f in out["findings"]}
            self.assertEqual(rules, {"path-removed", "response-field-removed", "request-field-required", "parameter-required"}, out)
            messages = " ".join(f["message"] for f in out["findings"])
            self.assertIn("`[].tools`", messages)
            self.assertIn("`workspaceId`", messages)

    def test_not_needed_when_unchanged_or_absent(self):
        self.assertEqual(run(self.repo)["status"], "not-needed")
        os.remove(os.path.join(self.repo, "openapi.yaml"))
        git(self.repo, "rm", "-q", "--cached", "openapi.yaml")
        git(self.repo, "commit", "-qm", "drop")
        self.assertEqual(run(self.repo, since="HEAD")["status"], "not-needed")

    def test_unavailable_on_unknown_base_or_bad_spec(self):
        self.assertEqual(run(self.repo, since="no-such-ref")["status"], "unavailable")
        with open(os.path.join(self.repo, "openapi.yaml"), "a") as fh:
            fh.write("paths: [unterminated\n  - :\n")
        self.assertEqual(run(self.repo, env={"QL_OPENAPI_NO_PYYAML": "1"})["status"], "unavailable")


if __name__ == "__main__":
    unittest.main(verbosity=2)
