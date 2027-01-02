// What an agent reads about a factory's runs, and how it waits for its tasks.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { rm } from "node:fs/promises"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { handleRuns } from "../../src/cli/commands/factory-runs.ts"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { tasksCmd } from "../../src/cli/commands/tasks.ts"
import { computeFigures } from "../../src/core/factory-runs/figures.ts"
import { runRounds } from "../../src/core/factory-runs/rounds.ts"
import type { StageAttemptRecord } from "../../src/factory-contracts.ts"
import { type Repo, type World, world } from "../helpers/lastingWorld.ts"

let w: World
let repo: Repo
beforeAll(async () => {
  w = await world({ offline: true })
  repo = await w.repo("runs")
})
afterAll(() => w.cleanup())

const attempt = (stageId: string, to: string, more: object = {}) =>
  ({
    stageId,
    status: "passed",
    gates: [],
    durationMs: 60_000,
    startedAt: 0,
    endedAt: 60_000,
    transitionTaken: { to, reason: "Routed via suite.failed" },
    ...more,
  }) as unknown as StageAttemptRecord

test("rounds are counted from the attempts, each with a reason a person can use", () => {
  const failed = {
    stepId: "project-checks",
    point: "suite",
    outcome: "failed",
    summary: "./suite .: exit 1",
    reason: "672 passed\n3 failed, 669 passed in 20s",
    findings: [],
  }
  const attempts = [
    attempt("implement", "checks"),
    attempt("checks", "implement", { status: "failed", checkRecords: [failed] }),
    attempt("implement", "checks"),
    attempt("checks", "verify"),
    attempt("verify", "implement", {
      gates: [{ state: "changes-requested", remark: "Dates are still local." }],
    }),
  ]
  expect(runRounds(attempts).map((round) => [round.result, round.why, round.sent_to])).toEqual([
    ["passed", "", null],
    ["failed", "3 tests failed", "implement"],
    ["passed", "", null],
    ["passed", "", null],
    ["changes-requested", "Dates are still local.", "implement"],
  ])
  // The person's request empties the engine's fix budgets; the figures do not read them.
  const figures = computeFigures([{ attempts, status: "completed" }])
  expect([figures.firstTimeRight, figures.rounds]).toEqual([0, 2])
  // One that never started says nothing about how the factory works.
  const waiting = { attempts: [], status: "starting" as const }
  expect(computeFigures([{ attempts, status: "completed" }, waiting])).toMatchObject({
    ...{ runs: 2, firstTimeRight: 0, rounds: 2 },
  })
  expect(computeFigures([waiting]).firstTimeRight).toBeNull()
})

test("an unknown factory or option is refused, and a run whose task is gone is over", async () => {
  const refused = async (args: string[]) => {
    const result = await handleRuns(repo.ctx, args)
    return result.ok ? "" : result.error.message
  }
  expect(await refused(["nonsense"])).toContain("No factory is called nonsense")
  expect(await refused(["--limt", "1"])).toContain('Did you mean "--limit"?')
  // The same words wherever a name was mistyped, and no task starts on another factory than the named one.
  const message = async (reply: ReturnType<typeof handleRuns>) => {
    const result = await reply
    return result.ok ? "" : result.error.message
  }
  for (const [reply, meant] of [
    [startTaskCmd(repo.ctx, ["Wrong dates", "--factry", "ql/bugfix"]), "--factory"],
    [startTaskCmd(repo.ctx, ["Wrong dates", "--factory", "ql/bugfx"]), "ql/bugfix"],
    [factoryCmd(repo.ctx, ["show", "bugfx"]), "ql/bugfix"],
    [factoryCmd(repo.ctx, ["plan", "ql/bugfx"]), "ql/bugfix"],
    [tasksCmd(repo.ctx, ["--status", "aproved"]), "approved"],
  ] as const)
    expect(await message(reply)).toContain(`Did you mean "${meant}"?`)
  expect((await tasksCmd(repo.ctx, ["--status", "verify"])).ok).toBe(true)

  const started = await startTaskCmd(repo.ctx, ["Dates in exports are wrong"])
  if (!started.ok) throw new Error(started.error.message)
  const { task } = started.data as { task: string }
  const statusNow = async () => {
    const result = await handleRuns(repo.ctx, ["standard"])
    if (!result.ok) throw new Error(result.error.message)
    return (result.data as { runs: { task: string; status: string }[] }).runs.find(
      (run) => run.task === task,
    )?.status
  }
  expect(await statusNow()).toBe("running")
  await rm(`${repo.dir}/docs/plans/${task}`, { recursive: true })
  expect(await statusNow()).toBe("closed")
})

test("tasks --wait returns as soon as the Plan waits for the person", async () => {
  const task = await repo.task("Totals in exports are wrong")
  const path = `${task.dir}/01-plan.md`
  const plan = await repo.ctx.fs.readFile(path)
  await repo.ctx.fs.writeFile(
    path,
    plan.replace("## Done means\n", "## Done means\n\n1. An export adds up.\n"),
  )
  const waiting = tasksCmd(repo.ctx, ["--wait", task.slug, "--wait-seconds", "30"])
  const opened = await gateCmd(repo.ctx, ["open", "plan"])
  expect(opened.ok).toBe(true)
  const found = await waiting
  expect(found.ok && found.data).toMatchObject({
    task: task.slug,
    // Asked again without it, the same news would come back at once.
    next: expect.stringMatching(/^qualitylayer tasks --wait .* --after \d/),
    say: expect.stringContaining(`inbox show ${repo.ref.id}~${task.slug}`),
  })
})
