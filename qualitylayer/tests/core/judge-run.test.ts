// `qualitylayer verdict run <assignment> -- <program> [args…]`: a judge runs one of the task's
// checks and keeps the output as evidence. A real Verify round (Machines, 10 November 2026): the
// brief's check read `cd qualitylayer && bun run typecheck`; the judge ran `verdict run <id> -- bun
// run typecheck`, which ran from the repository root, printed `error: Script not found
// "typecheck"`, and was recorded as evidence three times.

import { describe, expect, test } from "bun:test"
import { mkdir, readdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { agentFileOf } from "../../src/core/docs/names.ts"
import { checkCommandFor, judgeRun } from "../../src/core/judge-run.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { listTasks, loadTask } from "../../src/core/task/store.ts"
import { readAssignment } from "../../src/core/verification.ts"
import { realCtx } from "../../src/ctx.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { runAgent } from "../helpers/scriptedAgent.ts"

describe("which of the task's checks a judge's command is", () => {
  const typecheck = "cd qualitylayer && bun run typecheck"
  const lint = "bun run lint"
  const npmTest = "cd 'my app' && npm test"
  const checks = [typecheck, lint, npmTest]

  test("the check's own words, or its command without the folder it changes into", () => {
    expect(checkCommandFor(["bun", "run", "typecheck"], checks)).toBe(typecheck)
    expect(checkCommandFor(["cd qualitylayer && bun run typecheck"], checks)).toBe(typecheck)
    expect(checkCommandFor(["bun", "run", "lint"], checks)).toBe(lint)
    expect(checkCommandFor(["npm", "test"], checks)).toBe(npmTest)
  })

  test("anything else is no check: it runs as one program, as before", () => {
    expect(checkCommandFor(["bun", "run", "build"], checks)).toBeNull()
    expect(checkCommandFor(["bun", "run", "typecheck", "--watch"], checks)).toBeNull()
    expect(checkCommandFor(["git", "status"], checks)).toBeNull()
    expect(checkCommandFor([], checks)).toBeNull()
  })
})

/** A task in Verify with a judged round that passed, in a real repository whose check lives in a subfolder. */
async function judged() {
  const repo = await cachedRepo("judge-run", async (fresh) => {
    await runAgent(fresh, "add a --version flag", { build: true, verify: [true], stopAt: "final" })
  })
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const found = await resolveRepo(ctx)
  if (!found.ok) throw Error(found.error.message)
  const row = (await listTasks(ctx, found.data)).find((task) => task.stage === "verify")
  if (!row) throw Error("fixture did not reach Verify")
  const task = await loadTask(ctx, found.data, row.slug)
  if (!task) throw Error("missing fixture task")
  // The Plan's check changes into a folder first, as a monorepo's does; its agents' file holds it.
  const plan = join(task.dir, agentFileOf("plan"))
  const text = await ctx.fs.readFile(plan)
  const check = "cd app && bun run typecheck"
  await ctx.fs.writeFile(
    plan,
    text.replace(/^\*\*Project checks:\*\*.*$/m, `**Project checks:** \`${check}\``),
  )
  await mkdir(join(repo.repo, "app"), { recursive: true })
  await writeFile(
    join(repo.repo, "app", "package.json"),
    `${JSON.stringify({ name: "app", scripts: { typecheck: "echo typecheck ran in $(basename $PWD)" } })}\n`,
  )
  const assignment = (await readAssignment(ctx, task))?.id
  if (!assignment) throw Error("no assignment")
  const evidence = async () => (await readdir(join(task.dir, "evidence")).catch(() => [])).sort()
  return { repo, ctx, task, assignment, check, evidence }
}

describe("verdict run", () => {
  test("a check named without its folder runs as the check runner runs it, and the record names that command", async () => {
    const f = await judged()
    try {
      const before = await f.evidence()
      const ran = await judgeRun(f.ctx, f.task, {
        assignment: f.assignment,
        argv: ["bun", "run", "typecheck"],
        name: "typecheck",
      })
      if (!ran.ok) throw Error(ran.error.message)
      expect(ran.data.exit).toBe(0)
      expect(ran.data.tail).toContain("typecheck ran in app")
      expect(ran.data.evidence).toBe("evidence/typecheck.txt")
      const record = await f.ctx.fs.readFile(join(f.task.dir, ran.data.evidence))
      expect(record).toContain(`$ ${f.check}`)
      expect(record).toContain("typecheck ran in app")
      expect(await f.evidence()).toEqual([...before, "typecheck.txt"].sort())
    } finally {
      f.repo.cleanup()
    }
  })

  test.skipIf(process.platform === "win32")(
    "a command that leaves a program running answers with its own result",
    async () => {
      const f = await judged()
      try {
        await writeFile(join(f.repo.repo, "leaves.sh"), "sleep 60 &\necho tests passed\n")
        const ran = await judgeRun(f.ctx, f.task, {
          assignment: f.assignment,
          argv: ["sh", "leaves.sh"],
        })
        if (!ran.ok) throw Error(ran.error.message)
        expect(ran.data.exit).toBe(0)
        expect(ran.data.tail).toContain("tests passed")
        // It was done within its time, also when the wait for its last output runs past that.
        await writeFile(join(f.repo.repo, "leaves.sh"), "sleep 60 &\nsleep 0.3\necho done\n")
        const close = await judgeRun(f.ctx, f.task, {
          ...{ assignment: f.assignment, argv: ["sh", "leaves.sh"], seconds: 1 },
        })
        expect(close).toMatchObject({ ok: true, data: { exit: 0, timedOut: false } })
      } finally {
        f.repo.cleanup()
      }
    },
    30_000,
  )

  test("a command that could not be started is no evidence: nothing is recorded, and the reply names the checks as they run", async () => {
    const f = await judged()
    try {
      const before = await f.evidence()
      for (const argv of [
        ["bun", "run", "no-such-script"],
        ["definitely-not-a-program-of-this-machine", "--version"],
      ]) {
        const ran = await judgeRun(f.ctx, f.task, { assignment: f.assignment, argv })
        expect(ran.ok, argv.join(" ")).toBe(false)
        if (ran.ok) continue
        expect(ran.error.code).toBe("bad_args")
        expect(ran.error.message).toContain("could not be started")
        expect(ran.error.message).toContain("Nothing was recorded")
        expect(ran.error.message).toContain(f.check)
        expect(ran.error.message).toContain(
          `qualitylayer verdict run ${f.assignment} --task ${f.task.slug} -- bun run typecheck`,
        )
      }
      expect(await f.evidence()).toEqual(before)
      // A program that starts and fails is evidence, as before: the failure is the finding.
      const failed = await judgeRun(f.ctx, f.task, {
        assignment: f.assignment,
        argv: ["git", "rev-parse", "--verify", "no-such-ref"],
      })
      if (!failed.ok) throw Error(failed.error.message)
      expect(failed.data.exit).not.toBe(0)
      expect(await f.evidence()).toHaveLength(before.length + 1)
    } finally {
      f.repo.cleanup()
    }
  })
})
