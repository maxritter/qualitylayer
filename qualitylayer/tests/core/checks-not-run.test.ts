// A check whose command never ran its work (no project file, no such script, no such command) is
// recorded as failed with the reason, never as a pass. The wrong implementation this rejects is
// one that trusts the exit code alone: `bun run test x.test.ts` with no project file exits 0.

import { describe, expect, onTestFinished, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  type CommandRunner,
  readCheckRecords,
  runCheck,
  shellRunner,
  verifiedTasks,
} from "../../src/core/checks.ts"
import { CHECKS_RECORD } from "../../src/core/docs/names.ts"
import { TASK_CARDS } from "../helpers/taskDocs.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

const VERIFY = "bun test tests/version.test.ts"

test.skipIf(process.platform === "win32")(
  "a check timeout also stops descendants holding its output pipes",
  async () => {
    const cwd = mkdtempSync(join(tmpdir(), "ql-check-timeout-"))
    try {
      const result = await shellRunner("sleep 2 & wait", cwd, 50)
      expect(result.exit).toBeNull()
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  },
)

test.skipIf(process.platform === "win32")(
  "a check counts by its own result, and the program it left behind is stopped and named",
  async () => {
    const run = async (exit: number) => {
      const cwd = mkdtempSync(join(tmpdir(), "ql-check-left-"))
      onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
      const left = join(cwd, "left.pid")
      const command = `sleep 60 & echo $! > left.pid; echo done; exit ${exit}`
      const { f, reply } = await checkT1(command, (line, _cwd, _limit, stream) =>
        shellRunner(line, cwd, 45_000, stream),
      )
      const pid = Number(readFileSync(left, "utf8"))
      expect(() => process.kill(pid, 0)).toThrow()
      return { reply, line: await f.ctx.fs.readFile(join(f.task.dir, CHECKS_RECORD)), command }
    }
    const passed = await run(0)
    expect(passed.reply.results[0]).toMatchObject({ exit: 0, passed: true })
    expect(passed.reply.results[0]?.timedOut).toBeUndefined()
    expect(passed.reply.message).toBe(
      `\`${passed.command}\` passed. It left a program running, which QualityLayer stopped.`,
    )
    expect(passed.line).toMatch(
      / · exit 0 · .* · it left a program running, which QualityLayer stopped$/m,
    )
    const failed = await run(3)
    expect(failed.reply.results[0]).toMatchObject({ exit: 3, passed: false })
    expect(failed.reply.message).toContain(
      `\`${failed.command}\` failed. It left a program running, which QualityLayer stopped.`,
    )
  },
  30_000,
)

async function checkT1(command: string, runner: CommandRunner) {
  const f = await verifyFixture(TASK_CARDS.replace(VERIFY, command), { checks: false })
  const reply = await runCheck(f.ctx, f.task, { kind: "task", id: "T1" }, runner)
  if (!reply.ok) throw new Error(reply.error.message)
  return { f, reply: reply.data }
}

describe("a command that could not run", () => {
  test("a script run in a folder with no project file is a failure that names the reason", async () => {
    const empty = mkdtempSync(join(tmpdir(), "ql-not-run-"))
    onTestFinished(() => rmSync(empty, { recursive: true, force: true }))
    const { f, reply } = await checkT1("bun run test x.test.ts", (command, _cwd, timeout) =>
      shellRunner(command, empty, timeout),
    )
    expect(reply.passed).toBe(false)
    expect(reply.results[0]).toMatchObject({ ran: true, passed: false })
    expect(reply.results[0]?.notRun).toContain("no package.json")
    const record = (await readCheckRecords(f.ctx, f.task))[0]
    expect(record?.exit).not.toBe(0)
    expect(record?.notRun).toContain("no package.json")
    expect((await verifiedTasks(f.ctx, f.task)).has("T1")).toBe(false)
    const log = await f.ctx.fs.readFile(join(f.task.dir, CHECKS_RECORD))
    expect(log).toMatch(
      /^- T1 · working tree \(base [^)]+\) · `bun run test x\.test\.ts` · failed: no package\.json/m,
    )
  })

  test("the runner's own refusal in the output fails the check whatever the exit code", async () => {
    for (const output of [
      'error: Script not found "test"\n',
      'npm error Missing script: "test"\n',
      "sh: 1: nonexistent: command not found\n",
      "\u001b[2m Test Files \u001b[22m \u001b[33m1 skipped\u001b[39m (1)\n",
    ]) {
      const { reply } = await checkT1("run-it", async () => ({ exit: 0, ms: 4, output }))
      expect(reply.passed).toBe(false)
      expect(reply.results[0]?.notRun).toBe(Bun.stripANSI(output).trim())
    }
  })

  test("a test run with passing tests and some skipped tests remains a pass", async () => {
    const { reply } = await checkT1("npx vitest run", async () => ({
      exit: 0,
      ms: 630,
      output: "Test Files 1 passed | 1 skipped (2)\nTests 3 passed | 16 skipped (19)\n",
    }))
    expect(reply.passed).toBe(true)
    expect(reply.results[0]?.notRun).toBeUndefined()
  })

  test("bun running a file or a local binary is a pass; a name that is neither still fails", async () => {
    const ok = async () => ({ exit: 0, ms: 4, output: "" })
    const checked = async (command: string, present?: string) => {
      const f = await verifyFixture(TASK_CARDS.replace(VERIFY, command), {
        checks: false,
      })
      if (present !== undefined) await f.ctx.fs.writeFile(join(f.repoRoot, present), "// there\n")
      const reply = await runCheck(f.ctx, f.task, { kind: "task", id: "T1" }, ok)
      if (!reply.ok) throw new Error(reply.error.message)
      return reply.data
    }
    expect((await checked("bun run names.ts", "names.ts")).passed).toBe(true)
    expect((await checked("bun run tsc", "node_modules/.bin/tsc")).passed).toBe(true)
    const ghost = await checked("bun run ghost")
    expect(ghost.passed).toBe(false)
    expect(ghost.results[0]?.notRun).toContain("no package.json")
  })

  test("a quoted folder in `cd` is resolved without its quotes", async () => {
    const ok = async () => ({ exit: 0, ms: 4, output: "" })
    const checked = async (dir: string, script: string) => {
      const f = await verifyFixture(TASK_CARDS.replace(VERIFY, `cd ${dir} && bun run ${script}`), {
        checks: false,
      })
      const folder = dir.replace(/^["']|["']$/g, "")
      await f.ctx.fs.writeFile(
        join(f.repoRoot, folder, "package.json"),
        '{ "scripts": { "lint": "biome check" } }\n',
      )
      const reply = await runCheck(f.ctx, f.task, { kind: "task", id: "T1" }, ok)
      if (!reply.ok) throw new Error(reply.error.message)
      return reply.data
    }
    for (const dir of ['"app"', "'app'", '"my app"', "app"]) {
      const reply = await checked(dir, "lint")
      expect(reply.results[0]?.notRun).toBeUndefined()
      expect(reply.passed).toBe(true)
    }
    const missing = await checked('"app"', "build")
    expect(missing.results[0]?.notRun).toContain('no "build" script')
  })

  test("a failure that was not run again names the command and its exit in the message", async () => {
    const { reply } = await checkT1("run-it", async () => ({ exit: 1, ms: 4, output: "1 fail\n" }))
    expect(reply.passed).toBe(false)
    expect(reply.message).toContain(
      // This fixture's checkout cannot be listed, so no reason is known: the reply claims none.
      // (It used to say "since its output names no file another session changed" for every case.)
      "`run-it` failed: exit 1; it was not run again on a clean copy (you can run the check again).",
    )
  })

  test("a command that ran and passed is still recorded as a pass", async () => {
    // Its output may mention a refusal in passing; only a line that is the refusal counts.
    const output = 'tests print: Script not found "x" and the suite passed\n 3 pass\n'
    const { f, reply } = await checkT1("bun test x", async () => ({ exit: 0, ms: 4, output }))
    expect(reply.passed).toBe(true)
    expect(reply.results[0]?.notRun).toBeUndefined()
    expect([...(await verifiedTasks(f.ctx, f.task))]).toEqual(["T1"])
  })
})

// 10 Nov 2026: a card's command refused in the shared checkout because another session saved a file
// while the test runner captured the tree; the run on the clean copy is the verdict, and the record
// named the first run's refusal instead of what the clean copy returned.
describe("a command run again on a clean copy", () => {
  const REFUSED =
    "INCOMPLETE BUILD (source_changed): src/other.ts: build source changed while being captured. No binary was compiled and no tests ran; rerun when the named inputs settle.\n"
  const HEADER = "\n--- run again on a copy of HEAD plus this slice's own files ---\n"
  /** What the clean-copy wrapper hands back: the first run kept apart, the log holding both. */
  const rerun =
    (exit: number, output: string): CommandRunner =>
    async () => ({
      exit,
      ms: 4,
      output: `${REFUSED}${HEADER}${output}`,
      isolated: ["src/other.ts"],
      first: { exit: 2, output: REFUSED },
      // What the wrapper read in the copy the rerun ran in.
      notRun: output === REFUSED ? REFUSED.trim() : null,
    })

  test("a rerun that does not say whether it did its work is never a pass", async () => {
    const unsaid: CommandRunner = async () => ({
      exit: 0,
      ms: 4,
      output: `${REFUSED}${HEADER} 3 pass\n`,
      isolated: ["src/other.ts"],
      first: { exit: 2, output: REFUSED },
    })
    const { reply } = await checkT1("run-it", unsaid)
    expect(reply.passed).toBe(false)
    expect(reply.results[0]).toMatchObject({ exit: 1, passed: false })
    expect(reply.results[0]?.notRun).toContain("did not say whether it did its work")
  })

  test("the first run's refusal does not stand against the copy's pass", async () => {
    const { f, reply } = await checkT1("run-it", rerun(0, " 3 pass\n"))
    expect(reply.passed).toBe(true)
    expect(reply.results[0]?.notRun).toBeUndefined()
    expect((await readCheckRecords(f.ctx, f.task))[0]).toMatchObject({ exit: 0 })
    expect([...(await verifiedTasks(f.ctx, f.task))]).toEqual(["T1"])
  })

  test("a failure on the copy says what each run returned", async () => {
    const { f, reply } = await checkT1("run-it", rerun(1, " 0 pass\n 1 fail\n"))
    expect(reply.passed).toBe(false)
    // The copy ran its tests: its failure is the verdict, not the first run's refusal.
    expect(reply.results[0]).toMatchObject({ exit: 1, passed: false })
    expect(reply.results[0]?.notRun).toBeUndefined()
    expect(reply.message).toContain(
      "`run-it`: exit 2 in this checkout, did none of its work (INCOMPLETE BUILD (source_changed)",
    )
    expect(reply.message).toContain(
      "; run again on a copy of HEAD plus this slice's own files: exit 1, so it failed.",
    )
    const log = await f.ctx.fs.readFile(join(f.task.dir, CHECKS_RECORD))
    const checkRow = log.split("\n").find((line) => line.startsWith("- T1 · "))
    expect(checkRow).toMatch(/^- T1 · isolated copy \(base [^)]+\) · `run-it` · exit 1 · /)
    expect(checkRow).toContain("in the checkout: exit 2; left out 1 file")
    expect(checkRow).toContain("src/other.ts")
  })

  test("a refusal on the copy too is a check that did none of its work", async () => {
    const { reply } = await checkT1("run-it", rerun(2, REFUSED))
    expect(reply.passed).toBe(false)
    expect(reply.results[0]?.notRun).toBe(REFUSED.trim())
    expect(reply.message).toContain(
      "own files: exit 2, did none of its work (INCOMPLETE BUILD (source_changed)",
    )
  })
})
