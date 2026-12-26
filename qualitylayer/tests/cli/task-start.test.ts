// `qualitylayer task start`: a script creates a task that waits on Home with no agent attached, and
// with --plan the local server starts the planning agent for it. Temporary repositories and homes.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { taskCmd } from "../../src/cli/commands/task.ts"
import { projectRuntimeDir, resolveRepo } from "../../src/core/paths.ts"
import { listRuns } from "../../src/core/run/registry.ts"
import { loadTask, readEvents, readmePath } from "../../src/core/task/store.ts"
import { taskSummary } from "../../src/server/api.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

// The Home row model is the page's own. Its modules load under a browser-like global and the global
// goes again at once: the row model needs none to run, and the server tests below keep Bun's fetch.
const rtl = await mountDom()
const { idleRow } = await import("../../src/ui/home-rows.ts")
const { forYouIn } = await import("../../src/ui/model.ts")
unmountDom(rtl)

type Reply = { ok: boolean; [key: string]: unknown }

/**
 * The command as `--json` prints it: its envelope and its exit code. The command is called directly:
 * the licence check around it is `tests/cli/gating.test.ts`'s, and a trial is the acceptance test's.
 */
function through(ctx: ReturnType<typeof memCtx>["ctx"]) {
  return {
    async json(args: string[]): Promise<{ code: number; reply: Reply }> {
      const result = await taskCmd(ctx, args.slice(1))
      return result.ok
        ? { code: 0, reply: { ok: true, ...(result.data as object) } }
        : { code: 1, reply: { ok: false, error: result.error } }
    },
  }
}

let cli: ReturnType<typeof through>
let mem: ReturnType<typeof memCtx>
beforeEach(() => {
  mem = memCtx({ env: { HOME: "/home/test", QUALITYLAYER_NO_COCKPIT: "1" } })
  cli = through(mem.ctx)
})

/** A machine where Codex and Cursor are set up: their folders in HOME, their programs named. */
const bin = mkdtempSync(join(tmpdir(), "ql-task-start-agents-"))
afterAll(() => rmSync(bin, { recursive: true, force: true }))
function withCodexAndCursor(): void {
  mem = memCtx({
    env: {
      HOME: "/home/test",
      QUALITYLAYER_NO_COCKPIT: "1",
      QUALITYLAYER_CODEX_BIN: fakeExecutable(bin, "codex", ""),
      QUALITYLAYER_CURSOR_BIN: fakeExecutable(bin, "cursor-agent", ""),
    },
  })
  for (const folder of [".codex", ".cursor"]) mem.fs.dirs.add(`/home/test/${folder}`)
  cli = through(mem.ctx)
}

async function repoOf() {
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error("repo resolution failed")
  return repo.data
}

describe("task start", () => {
  test("creates the task at Plan and returns its id; it waits with no agent", async () => {
    const repo = await repoOf()

    const { code, reply } = await cli.json(["task", "start", "Add CSV export"])

    expect(code).toBe(0)
    expect(reply).toMatchObject({
      ok: true,
      title: "Add CSV export",
      step: "plan",
      planning: "waiting",
    })
    const slug = String(reply.task)
    expect(reply.id).toBe(`${repo.id}~${slug}`)
    const task = await loadTask(mem.ctx, repo, slug)
    expect(task).toMatchObject({ stage: "plan", type: "feature" })
    if (task === null) throw new Error("the task was not created")
    // The Plan file holds the request; the log holds one created event.
    expect(await mem.ctx.fs.readFile(readmePath(task))).toContain("Add CSV export")
    const records = await readEvents(mem.ctx, task)
    expect(records.filter((r) => r.event === "task_created")).toHaveLength(1)
    // No agent was attached and nothing was started.
    expect(await mem.ctx.fs.exists(`${task.runtimeDir}/session.json`)).toBe(false)
    expect(await mem.ctx.fs.exists(`${mem.ctx.home}/runs`)).toBe(false)
    expect(await mem.ctx.fs.exists(`${task.runtimeDir}/question.json`)).toBe(false)
  })

  test("a plan of the person's own waits on Home too, with the short reply", async () => {
    await mem.fs.writeFile("/repo/plans/export.md", "# Export as CSV\n\nOne file per month.\n")
    const repo = await repoOf()

    const { code, reply } = await cli.json([
      "task",
      "start",
      "--from-plan",
      "/repo/plans/export.md",
    ])

    expect(code).toBe(0)
    expect(reply).toMatchObject({ title: "Export as CSV", step: "plan", planning: "waiting" })
    // The reply says nothing of it: only the person who reads the plain answer needs the next step.
    expect(JSON.stringify(reply)).not.toContain("Start here")
    const typed = await taskCmd(mem.ctx, ["start", "Import from CSV"])
    expect(typed.ok && typed.terminalText).toEndWith(
      "\nplanning: waiting\n\nIt waits on Home in the App. Open it there and press Start here.",
    )
    expect(reply).not.toHaveProperty("instructions")
    const task = await loadTask(mem.ctx, repo, String(reply.task))
    if (task === null) throw new Error("the task was not created")
    expect(task.origin).toBe("existing-plan")
    expect(await mem.ctx.fs.exists(`${task.runtimeDir}/session.json`)).toBe(false)
    expect(await mem.ctx.fs.exists(`${task.runtimeDir}/question.json`)).toBe(false)
    const summary = await taskSummary(mem.ctx, String(reply.id))
    if (!summary.ok) throw new Error(summary.error.message)
    const now = mem.clock.now() + 60_000
    const { shell } = forYouIn({ tasks: [summary.data], project: "", agent: "", now })
    expect(shell.idle.map((idle) => idle.id)).toEqual([String(reply.id)])
  })

  test("a person's own terminal is no agent; an agent known only by its process is one", async () => {
    const env = { HOME: "/home/test", QUALITYLAYER_NO_COCKPIT: "1", TERM_SESSION_ID: "window-1" }
    mem = memCtx({ env })
    const repo = await repoOf()
    const onRecord = async (task: unknown) => {
      const found = await loadTask(mem.ctx, repo, String(task))
      if (found === null) throw new Error("the task was not created")
      return mem.ctx.fs.exists(`${found.runtimeDir}/session.json`)
    }
    const typed = await through(mem.ctx).json(["task", "start", "Add CSV export"])
    expect(typed.reply.planning).toBe("waiting")
    expect(await onRecord(typed.reply.task)).toBe(false)

    mem.ctx.processesAbove = () => [{ pid: 2, agent: "grok" }]
    const started = await through(mem.ctx).json(["task", "start", "Add JSON export"])
    expect(await onRecord(started.reply.task)).toBe(true)
  })

  test("a second identical call creates a second task", async () => {
    const first = await cli.json(["task", "start", "Add CSV export"])
    const second = await cli.json(["task", "start", "Add CSV export"])
    expect(second.code).toBe(0)
    expect(second.reply.task).not.toBe(first.reply.task)
    expect(second.reply.id).not.toBe(first.reply.id)
  })

  test("--type bug makes a bug fix and --title names the task", async () => {
    const repo = await repoOf()
    const { reply } = await cli.json([
      "task",
      "start",
      "The pager crashes when the list is empty",
      "--type",
      "bug",
      "--title",
      "Pager crash",
    ])
    expect(reply).toMatchObject({ ok: true, title: "Pager crash", step: "plan" })
    const task = await loadTask(mem.ctx, repo, String(reply.task))
    expect(task).toMatchObject({ type: "bugfix", title: "Pager crash" })
    expect(await mem.ctx.fs.readFile(readmePath(task as NonNullable<typeof task>))).toContain(
      "The pager crashes when the list is empty",
    )
  })

  test("--planners keeps each extra planner's agent, model and effort with the task", async () => {
    withCodexAndCursor()
    const repo = await repoOf()
    const { reply } = await cli.json([
      "task",
      "start",
      "Add CSV export",
      "--planners",
      "codex:gpt-6.1-sol:medium,cursor:auto",
    ])
    expect(reply).toMatchObject({ ok: true, planners: ["codex:gpt-6.1-sol:medium", "cursor:auto"] })
    const task = await loadTask(mem.ctx, repo, String(reply.task))
    expect(
      JSON.parse(await mem.ctx.fs.readFile(join(String(task?.runtimeDir), "extra-planners.json"))),
    ).toEqual([
      { agent: "codex", model: "gpt-6.1-sol", effort: "medium" },
      { agent: "cursor", model: "auto" },
    ])
    for (const [planners, says] of [
      ["codex:gpt-6.1-sol:max", "Codex plans at low, medium, high or xhigh effort, not max"],
      ["cursor:auto:high", "Cursor sets its effort in the model"],
    ] as const) {
      const refused = await cli.json(["task", "start", "Add CSV export", "--planners", planners])
      expect(refused.code).toBe(1)
      expect(JSON.stringify(refused.reply)).toContain(says)
      expect(JSON.stringify(refused.reply)).toContain("--planners <agent:model[:effort]>")
    }
    // An agent this computer cannot start would never read the Plan: refused, as the App refuses it.
    {
      const refused = await cli.json([
        "task",
        "start",
        "Add CSV export",
        "--planners",
        "codex:gpt-6.1-sol,pi:openai-codex/gpt-6.1-sol",
      ])
      expect(refused.code).toBe(1)
      expect(JSON.stringify(refused.reply)).toContain("Pi is not set up on this computer")
    }
  })

  test("--planners refuses the agent that plans the task, as the App's start does", async () => {
    // A script naming its planner with --plan --agent.
    const scripted = await cli.json([
      "task",
      "start",
      "Add CSV export",
      "--plan",
      "--agent",
      "codex",
      "--planners",
      "codex:gpt-6.1-sol",
    ])
    expect(scripted.code).toBe(1)
    expect(JSON.stringify(scripted.reply)).toContain("Codex is this task's own planner")
    // An agent's own start inside its session.
    mem = memCtx({
      env: { HOME: "/home/test", QUALITYLAYER_NO_COCKPIT: "1", CLAUDE_CODE_SESSION_ID: "s-agent" },
    })
    cli = through(mem.ctx)
    const own = await cli.json([
      "task",
      "start",
      "Add CSV export",
      "--planners",
      "claude-code:opus",
    ])
    expect(own.code).toBe(1)
    expect(JSON.stringify(own.reply)).toContain("Claude Code is this task's own planner")
    expect(await mem.ctx.fs.exists(`${mem.ctx.home}/projects`)).toBe(false)
  })

  test("an empty request, an unknown type and an unknown subcommand exit 1 with the usage", async () => {
    for (const args of [
      ["task", "start"],
      ["task", "start", "   "],
      ["task", "start", "Add CSV export", "--type", "chore"],
    ]) {
      const { code, reply } = await cli.json(args)
      expect(code).toBe(1)
      expect(reply.ok).toBe(false)
      expect(JSON.stringify(reply)).toContain("task start")
    }
    expect(await mem.ctx.fs.exists(`${mem.ctx.home}/projects`)).toBe(false)
  })

  // Inside an agent's session a plain `task start` is the agent's own start (it owns the task); a
  // script's start from there names itself with --plan, and leaves the session where it was.
  test("a script's start inside an agent's session leaves that session where it was", async () => {
    mem = memCtx({
      env: { HOME: "/home/test", QUALITYLAYER_NO_COCKPIT: "1", CLAUDE_CODE_SESSION_ID: "s-agent" },
    })
    cli = through(mem.ctx)
    const repo = await repoOf()

    const first = await cli.json(["task", "start", "Add CSV export", "--plan"])
    const second = await cli.json(["task", "start", "Add CSV export", "--plan"])

    expect(first.code).toBe(0)
    expect(second.reply.task).not.toBe(first.reply.task)
    const task = await loadTask(mem.ctx, repo, String(first.reply.task))
    if (task === null) throw new Error("the task was not created")
    // The agent's session is bound to no new task, keeps no journal of it, and is not asked where to answer.
    const project = projectRuntimeDir(mem.ctx, repo.id)
    expect(await mem.ctx.fs.exists(`${project}/sessions`)).toBe(false)
    expect(await mem.ctx.fs.exists(`${task.runtimeDir}/session.json`)).toBe(false)
    expect(await mem.ctx.fs.exists(`${task.runtimeDir}/question.json`)).toBe(false)
  })
})

/**
 * The stand-in agent: answers `--version`, records its arguments in `QL_STANDIN_LOG` and stays up
 * until the run is stopped. No real agent is ever started.
 */
const STAND_IN = `import { appendFileSync } from "node:fs"
if (process.argv.includes("--version")) {
  console.log("codex-cli 0.162.1")
  process.exit(0)
}
appendFileSync(
  process.env.QL_STANDIN_LOG as string,
  \`\${JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), task: process.env.QUALITYLAYER_TASK })}\\n\`,
)
setInterval(() => {}, 1000)
`

async function standInStarts(
  log: string,
  count: number,
  waitMs = 20_000,
): Promise<{ argv: string[] }[]> {
  const deadline = Date.now() + waitMs
  for (;;) {
    const lines = existsSync(log)
      ? readFileSync(log, "utf8")
          .split("\n")
          .filter((line) => line !== "")
      : []
    if (lines.length >= count || Date.now() > deadline)
      return lines.map((line) => JSON.parse(line) as { argv: string[] })
    await Bun.sleep(40)
  }
}

describe("task start --plan", () => {
  let fixture: TmpRepo | undefined
  afterEach(() => {
    fixture?.cleanup()
    fixture = undefined
  })

  async function planningWorld() {
    await ensureBuilt()
    const world = await tmpRepo()
    fixture = world
    world.env.SHELL = "/bin/sh"
    world.env.QUALITYLAYER_CODEX_BIN = fakeExecutable(world.root, "codex", STAND_IN)
    world.env.QL_STANDIN_LOG = join(world.root, "stand-in.jsonl")
    // The person's planning default is the stand-in's agent; --agent picks it too.
    mkdirSync(join(world.home, ".qualitylayer"), { recursive: true })
    writeFileSync(
      join(world.home, ".qualitylayer", "config.json"),
      JSON.stringify({ planning: { defaults: { agent: "codex" } } }),
    )
    return world
  }
  const homeOf = (world: TmpRepo) => world.env.QUALITYLAYER_HOME as string

  async function stopRuns(server: Cockpit, world: TmpRepo) {
    const cookie = (await server.api("/api/session", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0] as string
    for (const run of listRuns(homeOf(world))) {
      await server.api(`/api/agent-runs/${run.id}/control`, {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({ action: "stop", generation: run.generation }),
      })
    }
    // The hosts end by themselves a moment later; the server and the folders go after them.
    const deadline = Date.now() + 20_000
    while (
      Date.now() < deadline &&
      listRuns(homeOf(world)).some((run) => !["stopped", "failed"].includes(run.status))
    )
      await Bun.sleep(50)
  }

  test("starts the planning agent once, for the new task, through the local server", async () => {
    const world = await planningWorld()
    const server = await startCockpit(world)
    try {
      const started = await world.run(["task", "start", "Rename the export", "--plan", "--json"])

      expect(started.code).toBe(0)
      expect(started.json).toMatchObject({ ok: true, step: "plan", planning: "started" })
      const id = String(started.json.id)
      const list = await server.json("/api/tasks")
      expect(list.tasks).toContainEqual(
        expect.objectContaining({ id, factoryId: "ql/standard", isClassic: false }),
      )
      const detail = await server.json(`/api/tasks/${encodeURIComponent(id)}`)
      expect(detail.task).toMatchObject({
        factoryId: "ql/standard",
        factoryRun: { status: "running", executingStageId: "plan" },
      })
      const alias = await server.json(`/api/task/${encodeURIComponent(id)}`)
      expect(alias.task).toMatchObject({ factoryId: "ql/standard", runId: expect.any(String) })
      const history = await server.json("/api/factories/runs?factoryId=ql%2Fstandard")
      expect(history.runs).toContainEqual(
        expect.objectContaining({ taskId: id, status: "running", stage: "plan" }),
      )
      const runs = listRuns(homeOf(world))
      expect(runs).toHaveLength(1)
      expect(runs[0]?.agent).toBe("codex")
      expect(runs[0]?.purpose).toEqual({
        kind: "task",
        task: String(started.json.id),
        phase: "planning",
      })
      // The task exists once, at Plan, and the stand-in was started once with the planning prompt.
      const starts = await standInStarts(world.env.QL_STANDIN_LOG as string, 1)
      expect(starts).toHaveLength(1)
      expect(starts[0]?.argv.join(" ")).toContain("continue planning task")
      expect(starts[0]?.argv.join(" ")).toContain(String(started.json.task))
      const found = await world.run(["tasks", "--json"])
      expect((found.json.tasks as unknown[]).length).toBe(1)
    } finally {
      await stopRuns(server, world)
      await server.stop()
    }
  })

  /** Every file under a folder, for a search of what was written. */
  function filesUnder(folder: string): string[] {
    if (!existsSync(folder)) return []
    return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) return filesUnder(path)
      return entry.isFile() ? [path] : []
    })
  }

  test("only the server's own key in its header starts planning: no key, a wrong one, another's, a retired one, or one in the address start nothing", async () => {
    const world = await planningWorld()
    const first = await startCockpit(world)
    const retired = first.token
    await first.stop()
    // The key is kept across restarts; removing its file is how a person retires it.
    rmSync(join(homeOf(world), "cockpit.token"))
    const server = await startCockpit(world)
    try {
      expect(server.token).not.toBe(retired)
      const created = await world.run(["task", "start", "Rename the export", "--json"])
      expect(created.code).toBe(0)
      const id = String(created.json.id)
      const added = await world.run([
        "automations",
        "add",
        "--url",
        "https://hooks.example.test/ql",
        "--json",
      ])
      const signing = String(added.json.secret)
      expect(signing.length).toBeGreaterThan(20)
      const start = (purpose: object, settings: object = {}) =>
        JSON.stringify({
          agent: "codex",
          purpose,
          cwd: world.repo,
          works: "checkout",
          mode: "plain",
          settings: { answers: "app", ...settings },
          idempotencyKey: `key-cases:${id}:${JSON.stringify([purpose, settings]).length}`,
        })
      const planning = { kind: "task", task: id, phase: "planning" }
      const post = (query: string, headers: Record<string, string>, body = start(planning)) =>
        fetch(`${server.base}/api/agent-runs${query}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body,
        })
      const wrong = `${server.token.slice(0, -1)}${server.token.endsWith("0") ? "1" : "0"}`
      const refused: [string, string, Record<string, string>][] = [
        ["no key", "", {}],
        ["an empty key", "", { "x-qualitylayer-token": "" }],
        ["a wrong key", "", { "x-qualitylayer-token": wrong }],
        ["the retired key of the server before", "", { "x-qualitylayer-token": retired }],
        ["an automation's signing secret", "", { "x-qualitylayer-token": signing }],
        ["the key in the address", `?token=${server.token}`, {}],
        [
          "the key in the address, named as the header",
          `?x-qualitylayer-token=${server.token}`,
          {},
        ],
        ["the key as a cookie", "", { cookie: `x-qualitylayer-token=${server.token}` }],
        ["the key as a bearer", "", { authorization: `Bearer ${server.token}` }],
      ]
      for (const [name, query, headers] of refused)
        expect([name, (await post(query, headers)).status]).toEqual([name, 401])
      // The key itself starts planning, and the build of an approved Plan: nothing for a task whose
      // Plan nobody approved, no conversation without a task, no shell, no other session's
      // conversation, and no setting only a paired browser may change.
      const key = { "x-qualitylayer-token": server.token }
      const resumed = { ...JSON.parse(start(planning)), resumeNative: "someone-elses-session" }
      const beyond: [string, string, number][] = [
        ["a build of a Plan nobody approved", start({ kind: "task", task: id }), 409],
        ["a run without a task", start({ kind: "new-task", request: "Add a thing" }), 401],
        ["a plain terminal", start({ kind: "terminal" }), 401],
        ["another conversation resumed", JSON.stringify(resumed), 401],
        ["a protected setting", start(planning, { perm: "bypass" }), 401],
      ]
      for (const [name, body, status] of beyond)
        expect([name, (await post("", key, body)).status]).toEqual([name, status])
      expect(listRuns(homeOf(world))).toEqual([])

      const started = await post("", key)
      expect(started.status).toBe(200)
      expect(listRuns(homeOf(world))).toHaveLength(1)
      await standInStarts(world.env.QL_STANDIN_LOG as string, 1)
      // The key is in the server's own two files and nowhere else: no run record, log or agent command holds it.
      const holders = [
        ...filesUnder(homeOf(world)),
        ...filesUnder(join(world.home, ".qualitylayer")),
        world.env.QL_STANDIN_LOG as string,
      ].filter((file) => {
        try {
          return readFileSync(file).includes(server.token)
        } catch {
          return false
        }
      })
      expect([...new Set(holders)].map((file) => basename(file)).sort()).toEqual([
        "cockpit.lock",
        "cockpit.token",
      ])
    } finally {
      await stopRuns(server, world)
      await server.stop()
    }
  })

  test("without --plan the server is not asked: no run exists", async () => {
    const world = await planningWorld()
    const server = await startCockpit(world)
    try {
      const started = await world.run(["task", "start", "Rename the export", "--json"])
      expect(started.json).toMatchObject({ ok: true, planning: "waiting" })
      expect(listRuns(homeOf(world))).toEqual([])
      expect(
        await standInStarts(world.env.QL_STANDIN_LOG as string, 1, 8_000).then((s) => s.length),
      ).toBe(0)
    } finally {
      await server.stop()
    }
  })

  test("--agent picks another agent for the one call", async () => {
    const world = await planningWorld()
    writeFileSync(
      join(world.home, ".qualitylayer", "config.json"),
      JSON.stringify({ planning: { defaults: { agent: "claude-code" } } }),
    )
    const server = await startCockpit(world)
    try {
      const started = await world.run([
        "task",
        "start",
        "Rename the export",
        "--plan",
        "--agent",
        "codex",
        "--json",
      ])
      expect(started.json).toMatchObject({ ok: true, planning: "started" })
      expect(listRuns(homeOf(world)).map((run) => run.agent)).toEqual(["codex"])
    } finally {
      await stopRuns(server, world)
      await server.stop()
    }
  })

  test("with no server to start, the task is still created and planning waits, with the reason", async () => {
    const world = await planningWorld()
    const started = await world.run(["task", "start", "Rename the export", "--plan", "--json"])
    expect(started.code).toBe(0)
    expect(started.json).toMatchObject({ ok: true, step: "plan", planning: "waiting" })
    expect(String(started.json.reason)).toContain("server")
    expect(listRuns(homeOf(world))).toEqual([])
    const found = await world.run(["tasks", "--json"])
    expect((found.json.tasks as unknown[]).length).toBe(1)
  })

  test("a server that refuses the start leaves the task created and says why", async () => {
    const world = await planningWorld()
    const server = await startCockpit(world)
    try {
      // The agent exists but is turned off in Settings: the server refuses, and the reply says so.
      writeFileSync(
        join(world.home, ".qualitylayer", "config.json"),
        JSON.stringify({
          planning: { defaults: { agent: "codex" } },
          agents: { codex: { enabled: false } },
        }),
      )
      const started = await world.run(["task", "start", "Rename the export", "--plan", "--json"])
      expect(started.code).toBe(0)
      expect(started.json).toMatchObject({ ok: true, planning: "waiting" })
      expect(typeof started.json.reason).toBe("string")
      expect(listRuns(homeOf(world)).filter((run) => run.status !== "failed")).toEqual([])
    } finally {
      await server.stop()
    }
  })

  test("--model, --effort and --attach reach the planning agent as the App's New task sends them", async () => {
    const world = await planningWorld()
    writeFileSync(join(world.repo, "notes.md"), "Keep the old names.\n")
    const server = await startCockpit(world)
    try {
      const args = ["task", "start", "Rename the export", "--plan", "--model", "gpt-6.1-sol"]
      const more = ["--effort", "low", "--attach", "notes.md", "--json"]
      const started = await world.run([...args, ...more])
      expect(started.json, started.stdout).toMatchObject({ ok: true, planning: "started" })
      const [run] = listRuns(homeOf(world))
      expect(run?.settings).toMatchObject({ model: "gpt-6.1-sol", effort: "low", answers: "app" })
      expect(run?.launchFiles?.map((file) => file.name)).toEqual(["notes.md"])
      const [start] = await standInStarts(world.env.QL_STANDIN_LOG as string, 1)
      expect(start?.argv.join(" ")).toContain("gpt-6.1-sol")
      expect(start?.argv.join(" ")).toContain("notes.md")
    } finally {
      await stopRuns(server, world)
      await server.stop()
    }
  })

  test("--worktree and --branch make the task where it will work, and leave this checkout alone", async () => {
    const world = await planningWorld()
    const server = await startCockpit(world)
    try {
      const apart = await world.run([
        ...["task", "start", "Rename the export", "--type", "bug", "--gates", "verify-only"],
        ...["--plan", "--worktree", "--json"],
      ])
      expect(apart.json, apart.stdout).toMatchObject({
        ok: true,
        planning: "started",
        branch: "fix/rename-export",
      })
      const worktree = String(apart.json.worktree)
      expect(worktree).toEndWith("-rename-export")
      expect(existsSync(join(worktree, ".git"))).toBe(true)
      const summary = (await server.json("/api/tasks")).tasks as Record<string, unknown>[]
      expect(summary.find((task) => task.id === apart.json.id)).toMatchObject({ type: "bugfix" })
      // This checkout has neither the task nor another branch.
      expect((await world.run(["branch", "--json"])).json.branch ?? "main").toBe("main")

      const plan = join(world.root, "own-plan.md")
      writeFileSync(plan, "# Add a flag\n\nAdd --version to the CLI.\n")
      const adopted = await world.run([
        ...["task", "start", "--from-plan", plan, "--plan", "--branch", "feat/version", "--json"],
      ])
      expect(adopted.json, adopted.stdout).toMatchObject({ ok: true, branch: "feat/version" })
      expect(listRuns(homeOf(world))).toHaveLength(2)

      // With no other choice, its planning agent starts all the same.
      const named = await world.run([
        ...["task", "start", "--from-plan", plan, "--title", "Again", "--plan", "--json"],
      ])
      expect(named.json, named.stdout).toMatchObject({ ok: true, planning: "started" })
      expect(listRuns(homeOf(world))).toHaveLength(3)
      // Project drafts are local. Pack the source here, before the launch changes checkout.
      const folder = join(world.repo, "docs/artifacts/billing")
      mkdirSync(folder, { recursive: true })
      writeFileSync(
        join(folder, "index.html"),
        '<section id="billing"><h1>Usage</h1><img src="meter.png"></section>',
      )
      writeFileSync(join(folder, "meter.png"), "meter")
      const fromArtifact = await world.run([
        "task",
        "start",
        "--from-plan",
        "billing",
        "--title",
        "Meter usage",
        "--plan",
        "--worktree",
        "--json",
      ])
      expect(fromArtifact.json, fromArtifact.stdout).toMatchObject({
        ok: true,
        planning: "started",
      })
      const path = join(
        String(fromArtifact.json.worktree),
        "docs/plans",
        String(fromArtifact.json.task),
        "original-plan.html",
      )
      expect(readFileSync(path, "utf8")).toContain("data:image/png;base64,bWV0ZXI=")
    } finally {
      await stopRuns(server, world)
      await server.stop()
    }
  })

  test("a wrong choice is refused before a task or an agent exists", async () => {
    const world = await planningWorld()
    const start = ["task", "start", "Rename the export"]
    const wrong: [string[], string][] = [
      [["--model", "opus"], "add --plan"],
      [["--plan", "--model"], "--model needs its value"],
      [["--plan", "--effort", "extreme"], "not extreme"],
      [["--plan", "--model", "two words"], "has no model"],
      [["--plan", "--branch", "a", "--worktree"], "--branch or --worktree"],
      [["--plan", "--worktree=Not a name"], "letters, digits and dashes"],
      [["--plan", "--attach", "missing.md"], "could not be read"],
      [["--type", "review", "--plan", "--branch", "x"], "drop --plan"],
    ]
    for (const [args, why] of wrong) {
      const refused = await world.run([...start, ...args, "--json"])
      expect([args, refused.code]).toEqual([args, 1])
      expect(refused.stdout).toContain(why)
    }
    const found = await world.run(["tasks", "--json"])
    expect((found.json.tasks as unknown[]).length).toBe(0)
    expect(listRuns(homeOf(world))).toEqual([])
  })

  test("--agent takes an agent QualityLayer knows", async () => {
    const world = await planningWorld()
    const started = await world.run([
      "task",
      "start",
      "Rename",
      "--plan",
      "--agent",
      "nope",
      "--json",
    ])
    expect(started.code).toBe(1)
    expect(started.json.ok).toBe(false)
    const found = await world.run(["tasks", "--json"])
    expect((found.json.tasks as unknown[]).length).toBe(0)
  })
})

describe("what Home shows for a script's task", () => {
  test("it stands under No agent, not Needs you, and names its project, step and age", async () => {
    const { reply } = await cli.json(["task", "start", "Add CSV export"])
    const summary = await taskSummary(mem.ctx, String(reply.id))
    if (!summary.ok) throw new Error(summary.error.message)
    const now = mem.clock.now() + 60_000
    const { items, shell } = forYouIn({ tasks: [summary.data], project: "", agent: "", now })
    expect(items).toEqual([])
    expect(shell.idle.map((task) => [task.id, task.title])).toEqual([
      [String(reply.id), "Add CSV export"],
    ])
    expect(idleRow(summary.data, now)).toEqual({
      step: "plan",
      words: `${summary.data.projectName} · Plan · 1 min`,
    })
  })
})
