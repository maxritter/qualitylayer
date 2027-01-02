// A failing check on a task's pull request wakes its build session through the server's own
// `wakeDeps` (no fakes) against real agent hosts. The agent is a script that records what it is typed.
//   - A session that is up and idle is told once; one that someone typed in a moment ago is left alone
//     and is told when they have been quiet for 30 seconds.
//   - A session the idle stop ended is resumed (its own native session, a new generation, a detached
//     host) and then told, once. One whose conversation is long is left, and a fresh one starts instead.

import { expect, test as nativeTest } from "bun:test"
import { mkdirSync, realpathSync, writeFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { controlRun } from "../../src/core/run/control.ts"
import {
  connectHost,
  identityState,
  listRuns,
  readHost,
  readLaunch,
  readRun,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import type { PullRequestRecord } from "../../src/core/ship/pr-record.ts"
import { handSkipped, pendingWakes, wakeNote, wakeSession } from "../../src/core/ship/pr-wake.ts"
import { remember } from "../../src/core/ship/pull-request.ts"
import { loadTask, patchReadme, type Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { wakeDeps } from "../../src/server/pull-request-wake.ts"
import { wakeTaskSession } from "../../src/server/task-wake.ts"
import { pullRequestItems } from "../../src/ui/steps/progress/pull-request-items.ts"
import { admitted } from "../helpers/admission.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { installFakeBkt } from "../helpers/fakeBkt.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"
import {
  recordingAgent,
  startWakeSession,
  stopWakeSession,
  typedText,
  until,
} from "../helpers/wakeSession.ts"

const test = nativeTest
const TASK_ID = "project~2026-10-21-the-task"

const failing = (head: string): PullRequestRecord => ({
  url: "https://github.com/acme/web/pull/412",
  number: 412,
  state: "open",
  head,
  base: "main",
  branch: "feature/x",
  checks: [{ name: "CI · Linux", result: "failed", detail: "https://ci/1" }],
  threads: [],
  changesRequested: false,
  reviewers: [],
  stats: null,
  readAt: 1,
})

/** A temp repository and home, an agent script that records its input, and a codex session record. */
async function world() {
  const repo = await tmpRepo()
  const ctx = admitted(realCtx({ env: repo.env, cwd: realpathSync(repo.repo) }))
  const typed = join(repo.root, "typed.txt")
  const agent = recordingAgent(repo.root, typed)
  const runtime = join(ctx.home, "task-runtime")
  mkdirSync(runtime, { recursive: true })
  const session = await startWakeSession(repo, ctx, agent, { id: TASK_ID, runtimeDir: runtime })
  const task = { runtimeDir: runtime } as Task
  const target = (head: string) => ({ task, id: TASK_ID, record: failing(head), held: false })
  return { repo, ctx, home: ctx.home, ...session, typed, task, target }
}

const stopHost = (w: Awaited<ReturnType<typeof world>>) => stopWakeSession(w.ctx, w.id)

type World = Awaited<ReturnType<typeof world>>

/** What the idle stop leaves of the session: stopped, with its guarded restart still valid. */
async function idleStopped(w: World) {
  const stopped = await controlRun(w.ctx, readRun(w.home, w.id) as RunRecord, {
    action: "stop",
    generation: 1,
  })
  const host = readRun(w.home, w.id)?.host
  if (host) await until(() => identityState(host) === "dead")
  expect(stopped.status).toBe("stopped")
  updateRun(w.home, w.id, 1, { guardedRestart: { sequence: 2, valid: true } })
}

/** The run service's resume for a wake-up: the session's own native session, a new generation, a detached host. */
function resumer(w: World, resumes: number[]) {
  return async (run: RunRecord) => {
    resumes.push(run.generation)
    writeLaunch(w.home, run.id, w.launch)
    return controlRun(
      w.ctx,
      run,
      { action: "resume", generation: run.generation, mode: "open" },
      {
        prepareResume: async () => ({
          binary: { path: w.agent, version: "synthetic" },
          launch: readLaunch(w.home, run.id),
        }),
        hostCommand: (id) => [BINARY, "agent-host", "--run", id],
      },
    )
  }
}

test("an idle session is told once; one someone typed in is left alone until they have been quiet for 30 seconds", async () => {
  const w = await world()
  const deps = wakeDeps(w.ctx, async () => {
    throw new Error("a running session is not resumed")
  })
  try {
    const turnEnd = readRun(w.home, w.id)?.runEvents ?? []
    // The person types into the session: the host stamps it.
    const connection = await connectHost(w.home, w.id)
    connection.send({ type: "input", data: Buffer.from("x") })
    connection.close()
    await until(() => readHost(w.home, w.id)?.lastInputAt !== undefined)
    expect(Date.now() - (readHost(w.home, w.id)?.lastInputAt ?? 0)).toBeLessThan(5000)
    expect(await wakeSession(w.ctx, w.target("aaa"), deps)).toBe("waiting")
    expect(typedText(w.typed)).not.toContain("QualityLayer")
    expect(await wakeNote(w.ctx, w.task, failing("aaa"))).toBeNull()

    // Half a minute on (and the draft sent, which ends a turn again): the same event is told, once.
    updateRun(w.home, w.id, 1, { runEvents: turnEnd })
    // The server asks the clock how long the person has been quiet, so the clock is set forward: a
    // value written into the live host's record is written over by the host's next write of it.
    const later = { ...w.ctx, clock: { ...w.ctx.clock, now: () => Date.now() + 40_000 } }
    const laterDeps = wakeDeps(later, async () => {
      throw new Error("a running session is not resumed")
    })
    expect(await wakeSession(later, w.target("aaa"), laterDeps)).toBe("woken")
    await until(() => typedText(w.typed).includes("QualityLayer: pull request #412"))
    expect(typedText(w.typed)).toContain("failing checks (CI · Linux)")
    expect(await wakeNote(w.ctx, w.task, failing("aaa"))).toMatchObject({ state: "woken" })
    expect(await wakeSession(w.ctx, w.target("aaa"), deps)).toBe("none")
    // The message went in as input too: the next event waits out the quiet time as for a person.
    expect(await wakeSession(w.ctx, w.target("bbb"), deps)).toBe("waiting")

    // With little of its plan left the agent is not woken; the person's own click hands it over all the same.
    const [repoId = "", slug = ""] = TASK_ID.split("~")
    const task = { ...w.task, repoId, slug }
    updateRun(w.home, w.id, 1, { runEvents: turnEnd })
    const low = { ...laterDeps, planLeft: async () => 7 }
    expect(await wakeSession(later, w.target("bbb"), low)).toBe("skipped")
    const wake = await wakeNote(later, task, failing("bbb"))
    const waiting = { threads: 0, threadIds: [], failing: 1, changes: false } as never
    const handed: unknown[] = []
    const [row] = pullRequestItems(
      { ...failing("bbb"), followed: true, waiting, wake },
      async () => {
        const tell = async (message: string) => {
          const trigger = { kind: "pull-request", message } as const
          return (await wakeTaskSession(later, task, trigger)).status === "delivered"
        }
        handed.push(await handSkipped(later, task, failing("bbb"), tell))
      },
    )
    expect(row).toMatchObject({ open: true, detail: { action: { label: "Hand to agent" } } })
    await row?.detail?.action?.run()
    expect(handed).toEqual([true])
    await until(() => typedText(w.typed).split("QualityLayer: pull request #412").length === 3)
    expect(await wakeNote(later, task, failing("bbb"))).toMatchObject({ state: "woken" })
  } finally {
    await stopHost(w)
    w.repo.cleanup()
  }
})

test("a session the idle stop ended is resumed once for a failing check and then told", async () => {
  const w = await world()
  try {
    await idleStopped(w)

    const resumes: number[] = []
    const resumeRun = resumer(w, resumes)
    const deps = wakeDeps(w.ctx, resumeRun, 500)
    expect(await wakeSession(w.ctx, w.target("aaa"), deps)).toBe("sending")
    await until(() => typedText(w.typed).includes("QualityLayer: pull request #412"))
    expect(resumes).toEqual([1])
    const resumed = readRun(w.home, w.id) as RunRecord
    expect(resumed.status).toBe("running")
    expect(resumed.generation).toBe(2)
    expect(resumed.nativeSession).toBe("native-wake")
    expect(typedText(w.typed)).toContain("failing checks (CI · Linux)")
    await until(() => readRun(w.home, w.id)?.status === "running")
    await pendingWakes()
    expect(await wakeNote(w.ctx, w.task, failing("aaa"))).toMatchObject({ state: "woken" })
    // The same failure on the same commit: no second resume, no second message.
    expect(await wakeSession(w.ctx, w.target("aaa"), deps)).toBe("none")
    expect(resumes).toEqual([1])
  } finally {
    await stopHost(w)
    w.repo.cleanup()
  }
})

test("a resumed session that cannot be told is stopped again, its restart kept, and the event is not woken", async () => {
  const w = await world()
  try {
    await idleStopped(w)
    const resumes: number[] = []
    const real = wakeDeps(w.ctx, resumer(w, resumes), 500)
    const deps = {
      ...real,
      send: async () => {
        throw new Error("the message could not be typed")
      },
    }
    expect(await wakeSession(w.ctx, w.target("aaa"), deps)).toBe("sending")
    await pendingWakes()
    expect(resumes).toEqual([1])
    expect(await wakeNote(w.ctx, w.task, failing("aaa"))).toMatchObject({
      state: "skipped",
      reason: "Resumed, but the message could not be delivered",
    })
    // Nothing was typed into it, and its agent and host are gone: no process is left for the pull request.
    expect(typedText(w.typed)).not.toContain("QualityLayer")
    const ended = readRun(w.home, w.id) as RunRecord
    expect(ended.generation).toBe(2)
    expect(ended.status).toBe("stopped")
    expect(ended.guardedRestart?.valid).toBe(true)
    for (const identity of [ended.lead, ended.host])
      if (identity) await until(() => identityState(identity) === "dead")
    // A later event finds a session that can be resumed again, as before the first wake-up.
    expect(await deps.place(TASK_ID)).toMatchObject({ say: "ready", stopped: true })
    expect(await wakeSession(w.ctx, w.target("aaa"), deps)).toBe("none")
  } finally {
    await stopHost(w)
    w.repo.cleanup()
  }
})

test("a person who types into the session while it is resumed keeps it; the event is told once they have been quiet", async () => {
  const w = await world()
  try {
    await idleStopped(w)
    const resumes: number[] = []
    const resume = resumer(w, resumes)
    // The person attaches the moment the agent is up, and types.
    const typing = async (run: RunRecord) => {
      const up = await resume(run)
      const connection = await connectHost(w.home, w.id)
      connection.send({ type: "input", data: Buffer.from("x") })
      connection.close()
      await until(() => readHost(w.home, w.id)?.lastInputAt !== undefined)
      return up
    }
    const deps = wakeDeps(w.ctx, typing, 500)
    expect(await wakeSession(w.ctx, w.target("aaa"), deps)).toBe("sending")
    await pendingWakes()
    // Not decided, and not stopped: the session is theirs.
    expect(await wakeNote(w.ctx, w.task, failing("aaa"))).toBeNull()
    const theirs = readRun(w.home, w.id) as RunRecord
    expect(theirs.status).toBe("running")
    expect(theirs.generation).toBe(2)
    expect(typedText(w.typed)).not.toContain("QualityLayer")

    // They sent their message and the agent finished its turn, and half a minute went by.
    const lead = theirs.lead
    if (!lead) throw new Error("no lead")
    const at = new Date(Date.now() - 60_000).toISOString()
    updateRun(w.home, w.id, 2, {
      lastPrompt: { generation: 2, sequence: 3 },
      eventSequence: 4,
      runEvents: [
        {
          generation: 2,
          sequence: 4,
          at,
          nativeSession: "native-wake",
          event: "Stop",
          caller: lead,
          lead: true,
          accepted: true,
        },
      ],
    })
    const later = { ...w.ctx, clock: { ...w.ctx.clock, now: () => Date.now() + 40_000 } }
    expect(await wakeSession(later, w.target("aaa"), wakeDeps(later, typing, 500))).toBe("woken")
    await until(() => typedText(w.typed).includes("QualityLayer: pull request #412"))
    expect(resumes).toEqual([1])
    expect(await wakeNote(w.ctx, w.task, failing("aaa"))).toMatchObject({ state: "woken" })
    expect(await wakeSession(w.ctx, w.target("aaa"), deps)).toBe("none")
  } finally {
    await stopHost(w)
    w.repo.cleanup()
  }
})

test("a long conversation is not read again: a fresh session starts from the task and is told the news", async () => {
  const w = await world()
  const bkt = installFakeBkt(w.repo.root)
  Object.assign(w.repo.env, {
    PATH: `${bkt.bin}${delimiter}${w.repo.env.PATH}`,
    QUALITYLAYER_CODEX_BIN: w.agent,
    QUALITYLAYER_TEAM_POLL_MS: "200",
  })
  const started = await startTaskCmd(w.ctx, ["Add a version flag", "--factory", "ql/standard"])
  if (!started.ok) throw new Error(started.error.message)
  const found = await resolveRepo(w.ctx)
  if (!found.ok) throw new Error(found.error.message)
  const slug = (started.data as { task: string }).task
  const task = (await loadTask(w.ctx, found.data, slug)) as Task
  const id = `${found.data.id}~${slug}`
  let server: Cockpit | undefined
  try {
    await patchReadme(w.ctx, task, { stage: "shipped" })
    await remember(w.ctx, task, bkt.url("SHOP/api#7"))
    bkt.says("SHOP/api#7", { head: "1".repeat(40), builds: { ci: "FAILED" } })
    updateRun(w.home, w.id, 1, { task: id })
    await idleStopped(w)
    const used = { last_token_usage: { input_tokens: 150_000 }, total_token_usage: {} }
    // The conversation is looked for under the day its session started.
    const day = new Date().toISOString().slice(0, 10).replaceAll("-", "/")
    const records = join(w.repo.home, ".codex/sessions", day)
    mkdirSync(records, { recursive: true })
    const line = { type: "event_msg", payload: { type: "token_count", info: used } }
    writeFileSync(join(records, "rollout-1-native-wake.jsonl"), `${JSON.stringify(line)}\n`)
    // A terminal session has the step: nothing starts beside it. Once it is gone, the wake-up goes on.
    const terminal = Bun.spawn(["sleep", "300"])
    const live = join(task.runtimeDir, "live")
    const key = "a".repeat(16)
    mkdirSync(join(live, key), { recursive: true })
    writeFileSync(join(live, "owner.json"), JSON.stringify({ key, at: Date.now() }))
    writeFileSync(join(live, key, "process.json"), JSON.stringify({ pid: terminal.pid }))
    const place = wakeDeps(w.ctx, async (run) => run).place
    expect(await place(id)).toEqual({ say: "skip", reason: "Another session works on this task" })
    terminal.kill()
    await terminal.exited
    expect(await place(id)).toMatchObject({ say: "ready", stopped: true })
    server = await startCockpit(w.repo)
    const told = "QualityLayer: pull request #7 has failing checks (ci)."
    const started = () => listRuns(w.home).find((run) => run.id !== w.id)
    await until(() => started()?.status === "running")
    const fresh = started() as RunRecord
    // Its first event, as a real agent's session start reports it: the message waits for that.
    const lead = readHost(w.home, fresh.id)?.lead
    if (!lead) throw new Error("no lead")
    const first = {
      generation: 1,
      sequence: 1,
      at: new Date().toISOString(),
      event: "SessionStart",
    }
    const owner = { nativeSession: "native-fresh", caller: lead, lead: true, accepted: true }
    updateRun(w.home, fresh.id, 1, { runEvents: [{ ...first, ...owner }] })
    await until(() => typedText(w.typed).includes(told))
    expect(readRun(w.home, w.id)).toMatchObject({ status: "stopped", generation: 1 })
    expect(fresh).toMatchObject({ agent: "codex", status: "running", generation: 1 })
    expect(readLaunch(w.home, fresh.id).argv.join(" ")).toContain(
      `continue the approved task ${slug}`,
    )
  } finally {
    await server?.kill()
    for (const run of listRuns(w.home)) await stopWakeSession(w.ctx, run.id)
    w.repo.cleanup()
  }
})
