"""Exercise the sealed Playwright history reporter with a private, browser-free fixture."""

import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[3]
SEALER = ROOT / ".github/scripts/release-private-command.py"
module = importlib.util.spec_from_file_location("release_private_command", SEALER)
sealer = importlib.util.module_from_spec(module)
module.loader.exec_module(sealer)
HISTORY = "qualitylayer/tests/frontend/conversation-history.spec.ts"
TURNS = "qualitylayer/tests/frontend/conversation-turns.spec.ts"
NONCE = "raw-private-history-canary"


# Without the key the command is still encrypted; a checkout that has it runs these tests.
LOCKED = (ROOT / sealer.HISTORY_COMMAND).read_bytes().startswith(b"\0GITCRYPT")


@unittest.skipIf(LOCKED, "the private folders are encrypted here")
class SealedHistoryMetadataTest(unittest.TestCase):
    def setUp(self):
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.workspace = Path(home.name).resolve()
        self.package = self.workspace / "qualitylayer"
        self.runner_temp = self.workspace / "runner-temp"
        self.runner_temp.mkdir()
        self.report_dir = self.workspace / "report"
        self.report_dir.mkdir()
        fixture = {
            "qualitylayer/package.json": '{"type":"module"}',
            "qualitylayer/playwright.ui.config.ts": 'export default { testDir: "./tests/frontend", projects: [{ name: "desktop-dark" }] }\n',
            HISTORY: '''
import { expect, test } from "@playwright/test"
test("all 2,000 " + process.env.PRIVATE_TEST_NAME, async ({}, info) => {
  console.log(process.env.PRIVATE_ENVIRONMENT_ENTRY)
  await info.attach("private-attachment", { body: "private-attachment-body" })
  expect("private-actual-value", "private-diagnostic-message").toBe("private-expected-value")
})
'''.lstrip(),
            TURNS: '''
import { test } from "@playwright/test"
test("explicit turn navigation " + process.env.PRIVATE_TEST_NAME, async () => {
  test.setTimeout(120)
  await new Promise((resolve) => setTimeout(resolve, 450))
})
'''.lstrip(),
            "qualitylayer/tests/frontend/other.spec.ts": 'test("unselected", () => {})\n',
        }
        for relative, body in fixture.items():
            path = self.workspace / relative
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(body)
        command = self.workspace / sealer.HISTORY_COMMAND
        command.parent.mkdir(parents=True)
        shutil.copyfile(ROOT / sealer.HISTORY_COMMAND, command)
        (self.package / "node_modules").symlink_to(ROOT / "qualitylayer/node_modules", target_is_directory=True)
        scripts = self.package / "scripts"
        scripts.mkdir()
        for reporter in ("ui-duration-reporter.ts", "ui-history-reporter.ts"):
            shutil.copyfile(ROOT / "qualitylayer/scripts" / reporter, scripts / reporter)
        git = ["git", "-C", str(self.workspace)]
        env = {"PATH": os.environ["PATH"], "HOME": str(self.workspace), "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null"}
        subprocess.run([*git, "init", "-q"], env=env, check=True)
        subprocess.run([*git, "add", "--", *fixture, sealer.HISTORY_COMMAND], env=env, check=True)
        subprocess.run([*git, "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture"], env=env, check=True)
        self.head = subprocess.check_output([*git, "rev-parse", "HEAD"], env=env, text=True).strip()
        self.environment = {
            **env,
            "CI": "true",
            "GITHUB_WORKSPACE": str(self.workspace),
            "GITHUB_SHA": self.head,
            "RUNNER_TEMP": str(self.runner_temp),
            "QL_CI_INPUT_1": "desktop-dark",
            "PRIVATE_TEST_NAME": NONCE,
            "PRIVATE_ENVIRONMENT_ENTRY": "private-environment-value",
        }

    def test_real_playwright_invocation_emits_only_static_location_and_category(self):
        outcome = subprocess.run(
            ["python3", "-B", str(SEALER), "bash", str(self.workspace / sealer.HISTORY_COMMAND)],
            cwd=self.package,
            env=self.environment,
            capture_output=True,
            text=True,
            timeout=20,
        )
        self.assertEqual(outcome.returncode, 1)
        self.assertEqual(outcome.stderr, "")
        actual = json.loads(outcome.stdout)
        self.assertEqual(actual, {
            "failedTestFiles": [HISTORY, TURNS],
            "failedTestLocations": [
                {"file": HISTORY, "line": 2, "kind": "assertion"},
                {"file": TURNS, "line": 2, "kind": "timeout"},
            ],
        })
        for private in (NONCE, "private-diagnostic-message", "private-environment-value", "private-attachment-body"):
            self.assertNotIn(private, outcome.stdout)

    def test_unapproved_rows_and_changed_source_emit_nothing(self):
        scope = (self.workspace, self.head, {HISTORY, TURNS}, set(), None)
        approved = {"file": HISTORY, "line": 2, "kind": "timeout"}
        report = self.report_dir / "results.json"
        for data in (
            {"failures": [{**approved, "file": "qualitylayer/tests/frontend/other.spec.ts"}]},
            {"failures": [{**approved, "line": 1}]},
            {"failures": [{**approved, "kind": NONCE}]},
            {"failures": [{**approved, "attachment": NONCE}]},
            {"failures": [approved], "message": NONCE},
        ):
            with self.subTest(data=data):
                report.write_text(json.dumps(data))
                self.assertEqual(sealer.history_failure_locations(scope, self.report_dir, (0, time.time())), [])
        report.write_text(json.dumps({"failures": [approved]}))
        self.assertEqual(sealer.history_failure_locations(scope, self.report_dir, (0, time.time())), [approved])
        (self.workspace / HISTORY).write_text('test("uncommitted fixture", () => {})\n')
        self.assertEqual(sealer.history_failure_locations(scope, self.report_dir, (0, time.time())), [])

    def test_only_the_exact_sealed_history_command_gets_a_report_directory(self):
        scope = (self.workspace, self.head, {HISTORY, TURNS}, set(), None)
        command = self.workspace / sealer.HISTORY_COMMAND
        environment = {sealer.HISTORY_REPORT_DIR: NONCE}
        self.assertIsNone(sealer.history_report_directory(scope, "pwsh", command, self.runner_temp, environment))
        self.assertEqual(environment, {})
        self.assertIsNone(sealer.history_report_directory(scope, "bash", self.workspace / "elsewhere.sh", self.runner_temp, environment))
        command.write_text("exit 1\n")
        self.assertIsNone(sealer.history_report_directory(scope, "bash", command, self.runner_temp, environment))


if __name__ == "__main__":
    unittest.main()
