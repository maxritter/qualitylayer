// A factory's own stages (Bugfix's Reproduce) and their gates, on the real blueprints: the start, the
// CLI's compass, `status`, Home and the App's decision agree on the stage the pinned run stands on.
import { afterEach, describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { nextCmd } from "../../src/cli/commands/next.ts"
import { statusCmd } from "../../src/cli/commands/status.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { verifyCmd } from "../../src/cli/commands/verify.ts"
import { readProgress } from "../../src/core/board/progress.ts"
import type { BoardCard, BoardState } from "../../src/core/board/types.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { launchStageOf } from "../../src/core/factory-runtime/stage-compass.ts"
import { stageGateHold } from "../../src/core/factory-runtime/stage-hold.ts"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import { buildStartVerb } from "../../src/core/next-build.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { stagePrompt } from "../../src/core/run/launch-spec.ts"
import { readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { advance } from "../../src/core/task/machine.ts"
import { loadTask, patchReadme, registerProject, type Task } from "../../src/core/task/store.ts"
import { type Ctx, type Result, realCtx } from "../../src/ctx.ts"
import { taskDetail } from "../../src/server/api-detail.ts"
import { taskSummary } from "../../src/server/api-summary.ts"
import { taskDecisionRoute } from "../../src/server/task-decision-route.ts"
import { ownWords } from "../../src/ui/home-rows-helpers.ts"
import { forYouIn } from "../../src/ui/model.ts"
import { factoryStageDoc } from "../../src/ui/model-tabs.ts"
import { underItsAgent } from "../helpers/processesAbove.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
})

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

async function fixture() {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "factory-stage-gate-")))
  roots.push(root)
  const cwd = join(root, "repo")
  const ctx = underItsAgent(
    realCtx({
      cwd,
      env: {
        HOME: root,
        QUALITYLAYER_HOME: join(root, "home"),
        PATH: process.env.PATH,
        QUALITYLAYER_NO_COCKPIT: "1",
      },
    }),
  )
  await ctx.fs.mkdir(cwd)
  await ctx.git.run(cwd, ["init", "-q"])
  const repo = unwrap(await resolveRepo(ctx))
  await registerProject(ctx, repo)
  const begin = async (factory: string, ...args: string[]) => {
    const reply = unwrap(
      await startTaskCmd(ctx, ["Clock is off", "--factory", factory, "--app", ...args]),
    ) as Record<string, unknown>
    return { reply, slug: String(reply.task) }
  }
  const load = async (slug: string): Promise<Task> => {
    const task = await loadTask(ctx, repo, slug)
    if (!task) throw new Error("Missing task")
    return task
  }
  const pin = async (slug: string) => {
    const run = await readTaskFactoryRun(ctx, (await load(slug)).runtimeDir)
    if (!run) throw new Error("Missing run")
    return run
  }
  const complete = async (slug: string) =>
    unwrap(
      await factoryCmd(ctx, [
        "complete",
        "--attempt",
        String((await pin(slug)).executingAttemptId),
      ]),
    )
  const decide = async (slug: string, decision: string, remark?: string) => {
    const run = await pin(slug)
    const hold = stageGateHold(run)
    if (!hold) throw new Error("No stage gate waits")
    const response = await taskDecisionRoute(
      ctx,
      `${repo.id}~${slug}`,
      ["api", "tasks", "id", "factory-gate"],
      new Request("http://localhost/", {
        method: "POST",
        body: JSON.stringify({
          expectedRevision: run.revision,
          inputId: crypto.randomUUID(),
          decision,
          remark,
          gateKey: {
            runId: run.runId,
            attemptId: hold.attempt.attemptId,
            gateId: hold.gate.gateId,
            revisionDigest: hold.gate.revisionDigest,
            candidateDigest: null,
          },
        }),
      }),
      true,
    )
    expect(response?.status).toBe(200)
  }
  return { ctx, repo, begin, load, pin, complete, decide }
}

const next = async (ctx: Ctx) => unwrap(await nextCmd(ctx, []))
const status = async (ctx: Ctx) =>
  unwrap(await statusCmd(ctx, [])) as {
    moves: { command: string; by: string }[]
    track: { label: string; state: string }[]
    waiting_on: { kind: string; reason: string }
    needs_you: { words: string } | null
  }

describe("Bugfix's Reproduce", () => {
  test("the start, next, status and the launch prompt name Reproduce, never an approved Plan", async () => {
    const f = await fixture()
    const { reply, slug } = await f.begin("ql/bugfix", "--param", "planApproval=ask")
    const run = await f.pin(slug)
    const command = `qualitylayer factory complete --attempt ${run.executingAttemptId} --output <file>`
    expect(reply).toMatchObject({
      factory_stage: { id: "reproduce", label: "Reproduce" },
      moves: [{ command }],
    })
    expect(String(reply.message)).toContain("at Reproduce")
    expect(String(reply.instructions)).toContain("Make the bug happen before anything changes")
    expect((await next(f.ctx)).moves).toMatchObject([{ command, by: "agent" }])

    const report = await status(f.ctx)
    expect(report.moves).toMatchObject([{ command }])
    expect(report.track.map((s) => `${s.label}:${s.state}`)).toEqual([
      "Reproduce:now",
      "Root cause:todo",
      "Fix:todo",
      "Verify & PR:todo",
    ])
    const id = `${f.repo.id}~${slug}`
    expect(unwrap(await taskSummary(f.ctx, id)).action).toBeNull()
    const prompt = stagePrompt("codex", slug, await launchStageOf(f.ctx, await f.load(slug)))
    expect(prompt).not.toContain("approved plan")

    // The App's Plan page claims no approval, and Fix has one page whichever page it is opened from.
    const detail = unwrap(await taskDetail(f.ctx, id))
    expect(detail.stops?.reproduce?.state).toBe("working")
    expect(detail.stops?.["root-cause"]?.state).toBe("none")
    const { stages } = run.pinnedSpec.blueprint
    expect(stages.fix && factoryStageDoc(detail, stages.fix)).toBe("checkpoint")
    expect(stages.reproduce && factoryStageDoc(detail, stages.reproduce)).toBeNull()
  })

  test("at its gate every surface waits for the person, and nothing else decides it", async () => {
    const f = await fixture()
    const { slug } = await f.begin("ql/bugfix")
    await f.complete(slug)

    const compass = await next(f.ctx)
    expect(compass.moves).toMatchObject([{ command: "qualitylayer next", by: "person" }])
    expect(compass.waiting_for).toContain("Reproduce")
    expect(compass.brief).toBeUndefined()
    const report = await status(f.ctx)
    expect(report.waiting_on).toMatchObject({ kind: "person", reason: "stage_decision" })
    expect(report.needs_you?.words).toBe("Reproduce · your decision")

    const refused = await buildStartVerb(f.ctx)
    expect(refused).toMatchObject({ ok: false, error: { code: "bad_args" } })
    if (!refused.ok) expect(refused.error.message).toContain("Reproduce waits")

    const id = `${f.repo.id}~${slug}`
    const task = unwrap(await taskSummary(f.ctx, id))
    const now = f.ctx.clock.now()
    const item = forYouIn({ tasks: [task], project: "", agent: "", now }).items[0]
    if (!item) throw new Error("Home has no row for the waiting gate")
    expect(item.action).toMatchObject({ label: "Review", route: { stageId: "reproduce" } })
    expect(ownWords(item, task, undefined, now, false)).toMatchObject({
      move: "Review Reproduce",
      work: "Review the reproduction and its red output.",
    })
    expect(resolveTaskAttention(unwrap(await taskDetail(f.ctx, id)))).toMatchObject({
      kind: "factory-gate",
      actionLabel: "Review Reproduce",
    })
    const card = { id: "B-1", task: id, state: "active", stage: task.stage } as BoardCard
    const board = await readProgress(f.ctx, f.repo, { cards: [card] } as BoardState)
    expect(board.cards[0]).toMatchObject({ state: "needs-you", status: "Review the stage" })

    // The Plan's own approval and gate records belong to Root cause, not to this gate.
    expect((await advance(f.ctx, await f.load(slug), "gate_approved")).ok).toBe(false)
    await patchReadme(f.ctx, await f.load(slug), { gate: "01-plan.md" })
    expect(stageGateHold(await f.pin(slug))?.gate.gateId).toBe("repro")
  })

  test("a correction wakes the agent with the words; the confirmation opens Root cause", async () => {
    const f = await fixture()
    const { slug } = await f.begin("ql/bugfix")
    await f.complete(slug)
    await f.decide(slug, "changes-requested", "Use the winter date as well.")
    expect((await f.pin(slug)).executingStageId).toBe("reproduce")
    expect((await next(f.ctx)).message).toContain("Use the winter date as well.")
    const [wake] = await readPendingWakes(f.ctx, await f.load(slug))
    expect(wake?.trigger).toMatchObject({
      kind: "factory-gate",
      remark: "Use the winter date as well.",
    })

    // Completing the round shows the agent heard it: no wake is left to cover the next decision.
    await f.complete(slug)
    expect(await readPendingWakes(f.ctx, await f.load(slug))).toEqual([])
    await f.decide(slug, "approved")
    expect((await f.pin(slug)).executingStageId).toBe("root-cause")
    expect((await f.load(slug)).stage).toBe("plan")
    expect((await next(f.ctx)).moves.map((m) => m.command)).toContain("qualitylayer gate open plan")
    const report = await status(f.ctx)
    expect(report.track.map((s) => s.state)).toEqual(["done", "now", "todo", "todo"])
  })
})

test("Verify's one line says FAIL and names the factory's check that failed", async () => {
  const f = await fixture()
  const root = f.repo.root
  const git = async (...args: string[]) => {
    const who = ["-c", "user.name=t", "-c", "user.email=t@e.x"]
    const run = await f.ctx.git.run(root, [...who, ...args])
    if (run.code !== 0) throw new Error(run.stderr)
    return run.stdout.trim()
  }
  await Bun.write(join(root, "app.txt"), "one\n")
  await git("add", "app.txt")
  await git("commit", "-qm", "init")
  const { slug } = await f.begin("ql/bugfix")
  await f.complete(slug)
  await f.decide(slug, "approved")
  await patchReadme(f.ctx, await f.load(slug), { base: await git("rev-parse", "HEAD") })
  unwrap(await advance(f.ctx, await f.load(slug), "gate_approved"))
  // The fix without a test: Bugfix asks for one.
  await Bun.write(join(root, "app.txt"), "two\n")
  unwrap(await advance(f.ctx, await f.load(slug), "tasks_complete"))
  const reply = unwrap(await verifyCmd(f.ctx, ["--no-formal", "--no-security", "--no-qlty"]))
  // A partial run leaves the factory's checks out; the full one runs them and says one thing.
  expect(reply).not.toHaveProperty("suite")
  const full = unwrap(await verifyCmd(f.ctx, ["--no-formal"])) as { ok: boolean; summary: string }
  expect(full).toMatchObject({ ok: false, suite: { fact: "suite.failed" } })
  expect(full.summary).toStartWith("FAIL (0 tokens")
  expect(full.summary).toContain("regression-test failed")
})

test("blueprints that start at the Plan keep the Plan's start, moves and gate", async () => {
  for (const factory of ["ql/delivery", "ql/hotfix", "ql/migration-zero-downtime"]) {
    const f = await fixture()
    const { reply, slug } = await f.begin(factory)
    expect(reply.step).toBe("plan")
    expect((await next(f.ctx)).moves.map((m) => m.command)).toContain("qualitylayer gate open plan")
    await patchReadme(f.ctx, await f.load(slug), { gate: "01-plan.md" })
    expect((await f.pin(slug)).status).toBe("waiting-human")
    // The Plan's gate is the Plan page's: no stage page takes it too.
    expect(stageGateHold(await f.pin(slug))).toBeNull()
    expect(unwrap(await advance(f.ctx, await f.load(slug), "gate_approved")).stage).toBe(
      "implement",
    )
    const summary = unwrap(await taskSummary(f.ctx, `${f.repo.id}~${slug}`))
    expect(summary.action).toBe("implement")
  }
})
