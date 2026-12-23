// `build start --agent` and `build schedule`: an approved Plan's build in a session of its own,
// through the real local server with a stand-in agent. A plain `build start` stays this session's.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { listRuns } from "../../src/core/run/registry.ts"
import { runInAgent, typedIn } from "../helpers/agentProcess.ts"
import { approveInCockpit, type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { walkTaskTo } from "../helpers/taskWalk.ts"
import { ensureBuilt, type RunResult, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { budget } from "../helpers/windowsBudget.ts"

/** Answers `--version` and stays up until its run is stopped. No real agent is ever started. */
const STAND_IN = `if (process.argv.includes("--version")) {
  console.log("codex-cli 0.162.1")
  process.exit(0)
}
setInterval(() => {}, 1000)
`

let repo: TmpRepo
let server: Cockpit
let approved = ""
let waiting = ""

const ql = (args: string[]) => repo.run([...args, "--json"])
const CHAT = "a-chat-beside-the-task"
/** Commands an agent runs in a chat of its own, bound to no task. */
const inChat = (commands: string[][]) =>
  runInAgent(
    repo,
    commands.map((args) => ({ args })),
    { env: { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: CHAT, QUALITYLAYER_TASK: "" } },
  )
const messageOf = (reply: RunResult | undefined) =>
  String((reply?.json.error as { message?: string } | undefined)?.message ?? reply?.stdout)
/** The one schedule kept under the home, as it stands in its file. */
const savedSchedule = () => {
  const folder = join(repo.env.QUALITYLAYER_HOME as string, "schedules")
  return JSON.parse(readFileSync(join(folder, readdirSync(folder)[0] ?? ""), "utf8"))
}
const runs = () => listRuns(repo.env.QUALITYLAYER_HOME as string)

beforeAll(async () => {
  await ensureBuilt()
  repo = await tmpRepo()
  repo.env.SHELL = "/bin/sh"
  repo.env.QUALITYLAYER_CODEX_BIN = fakeExecutable(repo.root, "codex", STAND_IN)
  server = await startCockpit(repo)
  approved = (await walkTaskTo(repo, "add a --version flag to the cli", "plan-gate")).slug
  expect((await approveInCockpit(repo, { slug: approved })).status).toBe(200)
  waiting = (await walkTaskTo(repo, "print the config path", "plan-gate")).slug
}, budget(300_000))

afterAll(async () => {
  const cookie = (await server?.api("/api/session", { method: "POST" }))?.headers
    .get("set-cookie")
    ?.split(";")[0] as string
  for (const run of repo ? runs() : [])
    await server.api(`/api/agent-runs/${run.id}/control`, {
      method: "POST",
      headers: { cookie },
      body: JSON.stringify({ action: "stop", generation: run.generation }),
    })
  await server?.stop()
  repo?.cleanup()
}, budget(60_000))

test(
  "a choice without a session to start, or for a Plan nobody approved, starts nothing",
  async () => {
    const wrong: [string[], string][] = [
      [["start", "--task", approved, "--model", "gpt-6.1-sol"], "add --agent"],
      [["start", "--task", approved, "--agent", "nobody"], "--agent names one of"],
      [["start", "--task", approved, "--agent", "codex", "--effort", "extreme"], "not extreme"],
      [["start", "--task", approved, "--agent", "codex", "--unknown"], "usage: qualitylayer build"],
      [["start", "--task", waiting, "--agent", "codex"], "once the person approves it"],
      [["schedule", waiting, "--at", "2030-01-01T08:00Z", "--agent", "codex"], "approves it"],
      [["schedule", approved, "--at", "tomorrow", "--agent", "codex"], "ISO time"],
      // A day that does not exist is refused, never moved to another one.
      [["schedule", approved, "--at", "2030-02-30T08:00+01:00", "--agent", "codex"], "ISO time"],
      [["schedule", approved, "--at", "2030-02-29T08:00", "--agent", "codex"], "ISO time"],
      [["schedule", approved, "--at", "2020-01-01T08:00Z", "--agent", "codex"], "in the future"],
      [["reschedule", approved, "--at", "2030-01-01T08:00Z"], "No build of"],
      [["unschedule", approved], "No build of"],
    ]
    for (const [args, why] of wrong) {
      const refused = await ql(["build", ...args])
      expect([args, refused.code]).toEqual([args, 1])
      expect(refused.stdout).toContain(why)
    }
    expect(runs()).toEqual([])
  },
  budget(120_000),
)

test(
  "a build is scheduled, listed, moved, dropped and started now with the choices it was given",
  async () => {
    const at = new Date(Date.now() + 3 * 3_600_000)
    const later = new Date(Date.now() + 5 * 3_600_000)
    const choices = ["--agent", "codex", "--model", "gpt-6.1-sol", "--effort", "medium"]
    const plan = ["build", "schedule", approved, "--at", at.toISOString(), ...choices]
    typedIn(repo, CHAT, "Move the build to later. Drop it.", "Start it now!")

    expect((await ql(plan)).json).toMatchObject({
      ok: true,
      state: "scheduled",
      agent: "codex",
      model: "gpt-6.1-sol",
      effort: "medium",
      works: "checkout",
      at: at.toISOString(),
    })
    // From here on the schedule is the person's: a session without their words changes nothing.
    const move = ["build", "reschedule", approved, "--at", later.toISOString()]
    for (const args of [
      move,
      ["build", "unschedule", approved],
      ["build", "start-now", approved],
      plan,
    ]) {
      const [silent, invented] = await inChat([args, [...args, "--asked", "Go ahead with it."]])
      expect(messageOf(silent)).toContain("Only the person")
      expect(messageOf(invented)).toContain("not whole sentences")
    }
    expect((await ql(["build", "schedules"])).json.schedules).toMatchObject([
      { task: approved, at: at.toISOString() },
    ])
    expect(runs()).toEqual([])

    const [moved] = await inChat([[...move, "--asked", "Move the build to later."]])
    expect(moved?.json).toMatchObject({ ok: true, at: later.toISOString() })
    expect(savedSchedule()).toMatchObject({ state: "scheduled", changedBy: "command" })
    expect((await ql(["build", "schedules"])).json.schedules).toMatchObject([
      { task: approved, at: later.toISOString() },
    ])
    const [dropped] = await inChat([["build", "unschedule", approved, "--asked", "Drop it"]])
    expect(dropped?.json).toMatchObject({ cancelled: true })
    expect(savedSchedule()).toMatchObject({ state: "cancelled", reason: "Cancelled by command" })
    expect((await ql(["build", "schedules"])).json.schedules).toEqual([])
    expect(runs()).toEqual([])

    const worktree = await ql([...plan, "--worktree=version-flag"])
    expect(worktree.json, worktree.stdout).toMatchObject({ branch: "ql/version-flag" })
    const [now] = await inChat([["build", "start-now", approved, "--asked", "Start it now!"]])
    expect(now?.json, now?.stdout).toMatchObject({ ok: true, state: "started" })
    const [run] = runs()
    expect(run).toMatchObject({
      id: now?.json.run,
      agent: "codex",
      branch: "ql/version-flag",
      settings: { model: "gpt-6.1-sol", effort: "medium" },
    })
    expect(run?.worktreePath).toEndWith("-version-flag")

    // One build at a time: another session cannot be put beside it.
    const second = await ql(["build", "start", "--task", approved, "--agent", "codex"])
    expect(second.code).toBe(1)
    expect(runs()).toHaveLength(1)
  },
  budget(120_000),
)

test(
  "build start --agent builds in its own session and leaves the caller out of the task",
  async () => {
    expect((await approveInCockpit(repo, { slug: waiting })).status).toBe(200)
    const env = { ...repo.env, CLAUDE_CODE_SESSION_ID: "an-unrelated-chat" }
    const args = ["build", "start", "--task", waiting, "--agent", "codex", "--worktree", "--json"]
    const started = await repo.run(args, { env })
    expect(started.json, started.stdout).toMatchObject({
      ok: true,
      task: waiting,
      agent: "codex",
      works: "worktree",
    })
    const run = runs().find((entry) => entry.id === started.json.run)
    expect(run).toMatchObject({ agent: "codex", purpose: { kind: "task" } })
    expect(run?.purpose).not.toHaveProperty("phase")
    const bound = await Bun.file(join(run?.taskRuntimeDir ?? "", "session.json"))
      .json()
      .catch(() => null)
    expect(JSON.stringify(bound)).not.toContain("an-unrelated-chat")
  },
  budget(120_000),
)
