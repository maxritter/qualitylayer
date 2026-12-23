// The built-in check `regression-test`: the change adds or edits a test that is still there.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { CheckResult } from "./builtin-checks.ts"

const TEST_FILE =
  /(^|\/)(tests?|__tests__|spec)\/|(^|\/)test_[^/]+\.py$|_test\.(py|go)$|\.(test|spec)\.[cm]?[jt]sx?$/

/** `changedFiles` names what the change touches, a file it deletes too: only one on disk counts. */
export async function regressionTest(
  ctx: Ctx,
  root: string,
  changedFiles: readonly string[],
): Promise<CheckResult> {
  const tests = changedFiles.filter((path) => TEST_FILE.test(path))
  const there = await Promise.all(tests.map((path) => ctx.fs.exists(join(root, path))))
  const count = there.filter(Boolean).length
  return count > 0
    ? {
        outcome: "passed",
        summary: `${count} ${count === 1 ? "test file" : "test files"} added or changed`,
      }
    : {
        outcome: "failed",
        summary: "No test added or changed",
        reason: "Add a test that fails without the fix. A deleted test does not count.",
      }
}
