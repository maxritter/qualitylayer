// A git that does not answer is no "no task": the read says so, and the panel in Claude Code waits
// long enough to hear it.

import { afterEach, expect, spyOn, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { emit } from "../../src/cli/output.ts"
import { GIT_WAIT_MS, probeCheckout } from "../../src/core/status/checkout.ts"
import { err } from "../../src/ctx.ts"
import { STATUS_TIMEOUT_MS } from "../../src/workflow/mod/qualitylayer/hooks/atoms.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"

const bin = mkdtempSync(join(tmpdir(), "ql-silent-git-"))
const path = process.env.PATH
afterEach(() => {
  process.env.PATH = path
  rmSync(bin, { recursive: true, force: true })
})

test("a git that gives no answer is told apart from a folder without a repository", () => {
  expect(probeCheckout(tmpdir())).toBeNull()
  fakeExecutable(bin, "git", "await Bun.sleep(60_000)")
  process.env.PATH = bin
  expect(() => probeCheckout(tmpdir(), 1000)).toThrow("Git did not answer within 1 seconds.")
})

test("the plain answer is that sentence alone, and the panel waits longer than git may take", () => {
  const out = spyOn(process.stdout, "write").mockImplementation(() => true)
  const message = "Git did not answer within 10 seconds."
  try {
    expect(emit(err({ code: "git_silent", message }), false)).toBe(1)
    expect(out.mock.calls).toEqual([[`${message}\n`]])
  } finally {
    out.mockRestore()
  }
  expect(GIT_WAIT_MS).toBe(10_000)
  expect(STATUS_TIMEOUT_MS).toBeGreaterThan(GIT_WAIT_MS)
})
