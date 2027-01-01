// A factory is supervised, so its runs stand in the App and wait for the person, or it runs in the
// background: an agent works through it alone, and only the factory's Runs know of it.

import { afterAll, expect, test } from "bun:test"
import { chmod, mkdir, readdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { doneCmd } from "../../src/cli/commands/done.ts"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { nextCmd } from "../../src/cli/commands/next.ts"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { taskCost } from "../../src/core/cost/index.ts"
import { dispatchInboundAutomationTask } from "../../src/core/factory-runtime/automation-dispatch.ts"
import { setAutomationLocallyEnabled } from "../../src/core/factory-runtime/automation-states.ts"
import { currentDefinition } from "../../src/core/factory-runtime/enabled-automations.ts"
import { tickAllEnabledInboundAutomations } from "../../src/core/factory-runtime/inbound-scheduler.ts"
import { checkoutIdOf } from "../../src/core/factory-runtime/paths.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { runRound, startRound } from "../../src/core/factory-runtime/round.ts"
import type { RoundParts } from "../../src/core/factory-runtime/round-parts.ts"
import { readSchedulerEntry } from "../../src/core/factory-runtime/scheduler-state.ts"
import { listInbox } from "../../src/core/inbox/inbox.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { openQuestion } from "../../src/core/task/question.ts"
import { resolveTask, type Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { documentsFs } from "../../src/publication-fs.ts"
import { listAllTasks, taskDetail } from "../../src/server/api.ts"
import { shippedWord } from "../../src/ui/shell/landing-words.ts"
import { endedAlone, resultOf } from "../../src/ui/steps/RunResult.tsx"
import { stageView } from "../../src/ui/steps/stage-view.ts"
import { cleanWorlds, unwrap, type World, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const ROUND = `schemaVersion: "0.2.0"
name: Round
description: Looks after the open pull requests.
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: review
  runs: MODE
blueprint:
  worker: lead
  start: { to: report }
  stages:
    report:
      displayName: Report
      worker: lead
      prompt: { file: stages/report.md }
      outputs: What was done.
      gates:
        final:
          prompt: Read what was done.
          outputs: Close the round, or say what is missing.
          x-qualitylayer: { kind: approve, final: true }
      to:
        - { stage: report, when: Changes., x-qualitylayer: { fact: gate.changes-requested, gate: final } }
        - { stage: end, when: Closed., x-qualitylayer: { fact: gate.approved, gate: final } }
      x-qualitylayer: { surface: stage, page: none }
`

const factory = async (w: World, name: string, runs: string) => {
  const folder = join(w.cwd, ".qualitylayer/factories", name)
  await mkdir(join(folder, "stages"), { recursive: true })
  await mkdir(join(folder, "workers/lead"), { recursive: true })
  await writeFile(join(folder, "factory.yaml"), ROUND.replace("MODE", runs))
  await writeFile(join(folder, "stages/report.md"), "Say what was done.\n")
  await writeFile(
    join(folder, "workers/lead/worker.md"),
    "---\nworkerRole: foreman\ndescription: Works.\nx-qualitylayer: { uses: ql/builder }\n---\n\nWork.\n",
  )
}

test("a background run asks nobody, ends by itself and stays out of the App's lists", async () => {
  const w = await world()
  await factory(w, "alone", "background")
  await factory(w, "watched", "supervised")

  // The agent's own record, and what somebody's look at the costs read of it while the run went on.
  const session = "0a0a0a0a-0000-4000-8000-000000000002"
  const calls: string[] = []
  const cost = async (task: Task, more: number) => {
    const usage = { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000 }
    for (const at of Array.from({ length: more }, () => new Date())) {
      const message = { id: `m${calls.length}`, role: "assistant", model: "claude-opus-5-6", usage }
      const row = { type: "assistant", sessionId: session, cwd: w.cwd, timestamp: at, message }
      calls.push(JSON.stringify({ ...row, requestId: message.id }))
      await Bun.sleep(5)
    }
    await Bun.write(
      join(w.root, ".claude/projects/p", `${session}.jsonl`),
      calls.map((call) => `${call}\n`).join(""),
    )
    const note = { agent: "claude-code", id: session, at: 1, source: "workflow" }
    await writeFile(join(task.runtimeDir, "cost-sessions.json"), JSON.stringify([note]))
  }
  const round = async (name: string) => {
    const started = await startTaskCmd(w.ctx, [`Round of ${name}`, "--factory", `local/${name}`])
    const { task: slug } = unwrap(started) as { task: string }
    const task = await w.load(slug)
    const said = JSON.stringify(unwrap(await nextCmd(w.ctx, [])))
    const asked = await questionCmd(w.ctx, ["ask", "Which one?", "A", "B"])
    const run = await readTaskFactoryRun(w.ctx, task.runtimeDir)
    const listed = async () => (await listAllTasks(w.ctx)).some((each) => each.slug === slug)
    const running = await listed()
    const attempt = run?.executingAttemptId ?? ""
    await cost(task, 1)
    const done = unwrap(await doneCmd(w.ctx, ["--attempt", attempt]))
    return {
      slug,
      said,
      asks: asked.ok,
      listed: [running, await listed()],
      question: await openQuestion(w.ctx, task),
      inbox: unwrap(await listInbox(w.ctx)).items.some((item) => item.slug === slug),
      stage: (await w.load(slug)).stage,
      status: (await readTaskFactoryRun(w.ctx, task.runtimeDir))?.status,
      left: await readdir(join(w.cwd, "docs/plans")),
      done: JSON.stringify(done),
    }
  }

  const alone = await round("alone")
  expect(alone).toMatchObject({
    asks: false,
    listed: [false, false],
    question: null,
    inbox: false,
    stage: "shipped",
    status: "completed",
    // Nor does its folder stay in the repository, and it still opens from the factory's Runs.
    left: [],
  })
  expect(alone.said).not.toContain("page-report")
  expect(alone.done).toContain("The run is over")
  const opened = async (slug: string) =>
    unwrap(await taskDetail(w.ctx, `${w.repo.id}~${slug}`)).title
  expect(await opened(alone.slug)).toBe("Round of alone")
  // Opened from there it ends as done, never as shipped, with what its last stage said.
  const ended = unwrap(await taskDetail(w.ctx, `${w.repo.id}~${alone.slug}`))
  expect(shippedWord(ended)).toBe("Done")
  const end = stageView(ended, "stage:report")
  const run = end && endedAlone(end)
  if (!run) throw new Error("No end of the run")
  const output =
    "# Report\n\nTwo requests wait.\n\n- One is red.\n- One has\n  no reader.\n- C.\n- D."
  expect(resultOf(run)).toEqual(["The run is done"])
  expect(resultOf({ ...run, attempts: run.attempts.map((each) => ({ ...each, output })) })).toEqual(
    ["Two requests wait", "One is red.", "One has no reader.", "C."],
  )
  // The answer after its last command is the run's too; what the same chat does later is not.
  const task = await w.load(alone.slug)
  // Its documents are read where they were kept, and nothing else of the home with them.
  const beside = documentsFs(w.ctx, { ...task, dir: task.runtimeDir })
  const other = join(task.runtimeDir, "events.ndjson")
  expect(await beside.readFile(other).catch(String)).toContain("escapes the task")
  const listed = async () => {
    const { runs } = unwrap(await factoryCmd(w.ctx, ["runs", "alone"])) as {
      runs: { run: string }[]
    }
    return unwrap(await factoryCmd(w.ctx, ["runs", "--run", runs[0]?.run ?? "", "--raw"]))
  }
  const spent = { tokens: 2220, cached: 2000, output: 20 }
  await taskCost(w.ctx, task)
  await cost(task, 1)
  expect(await listed()).toMatchObject({
    status: "completed",
    title: "Round of alone",
    usage: spent,
  })
  await cost(task, 3)
  expect(await listed()).toMatchObject({ usage: spent })
  expect((await taskCost(w.ctx, task)).total.all).toBe(5 * 1110)
  // Put away while it still runs, its folder goes the same way.
  const cut = unwrap(await startTaskCmd(w.ctx, ["Cut round", "--factory", "local/alone"])) as {
    task: string
  }
  expect(await readdir(join(w.cwd, "docs/plans"))).toEqual([cut.task])
  await setArchived(w.ctx, await w.load(cut.task), true)
  expect(await readdir(join(w.cwd, "docs/plans"))).toEqual([])
  expect(await opened(cut.task)).toBe("Cut round")
  // It starts only when it is named: a person's new tasks are never sent there.
  expect((await factoryCmd(w.ctx, ["default-for", "project", "alone"])).ok).toBe(false)

  // One that ends red is as much over: its folder goes too, and no later command finds it open.
  await factory(w, "red", "background")
  await writeFile(
    join(w.cwd, ".qualitylayer/factories/red/factory.yaml"),
    ROUND.replace(
      "MODE",
      "background\n  checks: { suites: { ok: { steps: [{ id: ok, run: exit 1 }] } } }",
    ).replace("page: none", "page: none, suite: ok"),
  )
  const { task: red } = unwrap(
    await startTaskCmd(w.ctx, ["Round of red", "--factory", "local/red"]),
  ) as { task: string }
  const at = await readTaskFactoryRun(w.ctx, (await w.load(red)).runtimeDir)
  const attempt = at?.executingAttemptId ?? ""
  const over = await factoryCmd(w.ctx, [
    "complete",
    "--attempt",
    attempt,
    "--not-run",
    "It stays so",
  ])
  expect(JSON.stringify(unwrap(over))).toContain("The run is over")
  expect((await w.load(red)).stage).toBe("abandoned")
  expect(await readdir(join(w.cwd, "docs/plans"))).toEqual([])

  expect(await w.git("status", "--short", "docs")).toBe("")

  const watched = await round("watched")
  expect(watched).toMatchObject({ listed: [true, true], inbox: true, status: "waiting-human" })
  expect(watched.said).toContain("no page is drawn")
  expect(watched.done).not.toContain("page-report")
  // Archived, it waits for nobody, in the command as in the App.
  await setArchived(w.ctx, await w.load(watched.slug), true)
  const runs = unwrap(await factoryCmd(w.ctx, ["runs", "watched", "--json"]))
  expect(runs).toMatchObject({ runs: [{ status: "closed" }] })
})

const PULLS = `schemaVersion: "0.2.0"
name: Pull requests
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: review
  runs: background
  parameters: { here: { type: string, label: Here, default: REPO } }
  checks:
    suites:
      mine:
        label: Mine
        steps:
          - { id: fixed, run: "test -f ROOT/fixed && test ! -e stray" }
          - { id: param, run: "test ! -e {param:here}/stray" }
          - { id: escaped, run: 'test ! -e ESCAPED/stray' }
      told: { label: Told, steps: [{ id: told, run: "test ! -f ROOT/red" }] }
blueprint:
  worker: lead
  start: { to: mine }
  stages:
    mine:
      displayName: Mine
      worker: lead
      prompt: Fix what is red.
      to: reviews
      x-qualitylayer: { surface: stage, suite: mine, work: "cat ROOT/mine" }
    reviews:
      displayName: Reviews
      worker: lead
      prompt: Read them.
      to: tell
      x-qualitylayer: { surface: stage, work: "sh ROOT/reviews | cat" }
    tell:
      displayName: Tell
      worker: lead
      prompt: Say what is left.
      to: end
      x-qualitylayer: { surface: stage, suite: told }
`
const HOURLY = `---
enabled: true
stage: mine
triggers: [{ provider: schedule, event: cron_fired, schedule: { name: hourly, cron: "0 * * * *" } }]
x-qualitylayer: { enabledLocally: false }
---
`

test("a round starts only for something new, skips what cannot run, and ends whatever happens to it", async () => {
  const w = await world()
  await factory(w, "pulls", "background")
  const folder = join(w.cwd, ".qualitylayer/factories/pulls")
  // The checkout's own path, given as a parameter or with a backslash in it, is the copy's as well.
  const pulls = PULLS.replaceAll("ROOT", w.root)
    .replace("REPO", w.cwd)
    .replace("ESCAPED", () => w.cwd.replace(/(?=\w+$)/, "\\"))
  await writeFile(join(folder, "factory.yaml"), pulls)
  await mkdir(join(folder, "automations/hourly"), { recursive: true })
  await writeFile(join(folder, "automations/hourly/automation.md"), HOURLY)
  const open = (name: string, text: string) => writeFile(join(w.root, name), text)
  await open("reviews", "exit 0")
  await open("mine", "")
  // An agent of the person's, found on their PATH; what works in its place is below.
  const bin = join(w.root, "bin")
  await mkdir(bin)
  await writeFile(join(bin, "claude"), "#!/bin/sh\n")
  await chmod(join(bin, "claude"), 0o755)
  let hours = 0
  const get = (name: string) =>
    name === "PATH" ? `${bin}:${process.env.PATH}` : w.ctx.env.get(name)
  const ctx: Ctx = {
    ...w.ctx,
    env: { ...w.ctx.env, get },
    clock: { ...w.ctx.clock, now: () => Date.now() + hours * 3_600_000 },
    admission: { check: async () => ({ ok: true, data: {} }) } as unknown as Ctx["admission"],
  }

  const asked: string[] = []
  const found: (string | null)[] = []
  const parts: RoundParts = {
    holds: async () => ({ ok: true }),
    agent: async (_ctx, { prompt }) => {
      asked.push(prompt)
      await edits.atWork?.()
      found.push((await resolveTask(ctx, w.repo))?.slug ?? null)
      if (prompt.includes("The try before you")) await open("fixed", "")
      return { ok: true, text: "Pushed.", usage: { fresh: 1, cached: 2, output: 3, ms: 4 } }
    },
    actions: async () => ({
      approveIn: async () => [],
      act: async () => ({ ok: true, text: "" }),
      done: () => ["Pushed to #1"],
      close: async () => {},
    }),
    mailbox: async () => ({ close: async () => {} }),
    help: () => "./round push <n>",
  }

  const ref = { projectId: w.repo.id, checkoutId: checkoutIdOf(w.cwd), factoryId: "pulls" }
  const enabled = { ref, checkoutRoot: w.cwd, automationId: "hourly" }
  const definition = await currentDefinition(ctx, enabled)
  if (!definition) throw new Error("No definition")
  await setAutomationLocallyEnabled(
    ctx,
    { ...enabled, ...definition },
    { automationId: "hourly", enabled: true },
  )
  // The checks run in the copy of that yes, not in the checkout.
  await writeFile(join(w.cwd, "stray"), "")
  const entry = () => readSchedulerEntry(ctx, ref, "hourly")
  let slug = ""
  /** What the person changes in the repository meanwhile. */
  let edits: { started?: () => Promise<void>; atWork?: () => Promise<void> } = {}
  /** One tick; the round it starts works at once, or its process dies before it did anything. */
  const tick = async (later: number, dies = false) => {
    hours += later
    let started = 0
    await tickAllEnabledInboundAutomations(ctx, async (event) => {
      started++
      if (!event.work) return dispatchInboundAutomationTask(ctx, event)
      await edits.started?.()
      await startRound(ctx, event, event.work, parts, async (_at, task) => {
        slug = task.slug
        const gone = Bun.spawn(["true"])
        await gone.exited
        return gone.pid
      })
      if (!dies) await runRound(ctx, slug, parts)
    })
    return started
  }
  const run = async () => readTaskFactoryRun(ctx, (await w.load(slug)).runtimeDir)

  await tick(0)
  expect(await tick(1)).toBe(0)
  expect((await entry())?.lastOutcome).toBe("no-op")

  // Mine has work and Reviews no sign-in, in a pipe that hides it: the others go on.
  await open("mine", "#1 red")
  await open("reviews", "echo 'gh auth login' >&2; exit 4")
  expect(await tick(1)).toBe(1)
  expect(asked).toHaveLength(3)
  expect(asked[0]).toContain("#1 red")
  expect(asked[1]).toContain("Mine is not done: 1 failed")
  // The person's own session is never led to it.
  expect(found).toEqual([null, null, null])
  expect(await run()).toMatchObject({
    status: "completed",
    attempts: [
      {
        stageId: "mine",
        status: "passed",
        output: expect.stringContaining("Pushed to #1"),
        usage: { fresh: 2, cached: 4, output: 6, ms: 8 },
      },
      { stageId: "reviews", status: "incomplete", output: "Not run: gh auth login" },
      { stageId: "tell", status: "passed" },
    ],
  })
  expect(await entry()).toMatchObject({
    lastOutcome: "dispatched",
    lastError: "Reviews: gh auth login",
  })
  expect((await entry())?.round).toBeUndefined()

  // The same as last time is nothing new; a missing sign-in is still said.
  expect(await tick(1)).toBe(0)
  expect(await entry()).toMatchObject({
    lastOutcome: "failed",
    lastError: "Reviews: gh auth login",
  })
  await open("reviews", "exit 0")

  // Its process dies: the next tick closes it, and the work is taken up again.
  await open("mine", "#2 red")
  expect(await tick(1, true)).toBe(1)
  expect(await tick(0)).toBe(0)
  expect(await run()).toMatchObject({
    status: "cancelled",
    attempts: [{ output: expect.stringContaining("The round stopped here") }],
  })
  expect((await entry())?.lastOutcome).toBe("failed")
  await open("red", "")
  expect(await tick(1)).toBe(1)
  expect(asked[3]).toContain("Pushed to #1")
  expect(asked[3]).toContain("#2 red")

  // The last stage stayed red: over, and in nobody's way.
  expect(await run()).toMatchObject({ status: "failed" })
  expect((await w.load(slug)).stage).toBe("abandoned")
  expect(await resolveTask(ctx, w.repo)).toBeNull()
  expect(await readdir(join(w.cwd, "docs/plans"))).toEqual([])
  await rm(join(w.root, "red"))

  // The factory is edited while a round starts, or while it works: neither goes on under the old yes.
  const wider = pulls.replace(
    "  runs: background\n",
    "  runs: background\n  triggers: { prPolicy: { ownPrs: { push: auto } } }\n",
  )
  const edit = () => writeFile(join(folder, "factory.yaml"), wider)
  await open("mine", "#3 red")
  await rm(join(w.root, "fixed"))
  edits = { started: edit }
  asked.length = 0
  await tick(1)
  expect(asked).toEqual([])
  expect((await entry())?.lastError).toContain("changed since you switched")
  await writeFile(join(folder, "factory.yaml"), pulls)
  edits = { atWork: edit }
  expect(await tick(1)).toBe(1)
  expect(asked).toHaveLength(1)
  const stopped = await run()
  expect(stopped?.status).toBe("cancelled")
  expect(stopped?.attempts[0]?.output).toContain("changed since you switched")
  expect(stopped?.attempts[0]?.checkRecords ?? []).toEqual([])
}, 60_000)
