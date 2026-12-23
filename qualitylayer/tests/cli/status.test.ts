// `qualitylayer status --json`: what the Claude Code mod draws, read from the CLI so the mod never
// parses task files. The built binary runs against a temp repository and a temp HOME.

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

let repo: TmpRepo
beforeEach(async () => {
  repo = await tmpRepo()
})
afterEach(() => repo.cleanup())

async function runtimeOf(slug: string): Promise<string> {
  const projects = join(repo.home, ".qualitylayer", "projects")
  const [project] = await Array.fromAsync(
    new Bun.Glob("*").scan({ cwd: projects, onlyFiles: false }),
  )
  return join(projects, project as string, "tasks", slug)
}

async function patchJson(path: string, patch: Record<string, unknown>): Promise<void> {
  await Bun.write(path, JSON.stringify({ ...(await Bun.file(path).json()), ...patch }))
}

const STEPS = [
  ["plan", "Plan", "Plan"],
  ["implement", "Implement", "Build"],
  ["verify", "Verify", "Check"],
] as const

const TRACK = (now: (typeof STEPS)[number][0]) => {
  const at = STEPS.findIndex(([id]) => id === now)
  return STEPS.map(([id, label, group], i) => ({
    id,
    label,
    group,
    state: i < at ? "done" : i === at ? "now" : "todo",
  }))
}

describe("qualitylayer status --json", () => {
  test("a task waiting at the Plan gate: the gate, a helper with its line, the other agent's review", async () => {
    const left = await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })
    const runtime = await runtimeOf(left.taskSlug)
    const now = Date.now()
    await patchJson(join(runtime, "gate.json"), { opened: now - 12 * 60_000 })
    await patchJson(join(runtime, "session.json"), { agent: "claude-code" })
    await Bun.write(
      join(repo.home, ".qualitylayer", "config.json"),
      '{"models":{"claude-code":{"helpers":"opus"}}}',
    )
    await Bun.write(
      join(runtime, "helpers.json"),
      JSON.stringify({
        started: now - 5 * 60_000,
        stage: "plan",
        role: "artifact-check",
        ids: ["h-1", "h-2"],
        lines: {
          "h-1": { id: "h-1", line: "reading 01-plan.md", at: now - 60_000 },
          // Silent for longer than 30 minutes: not shown.
          "h-2": { id: "h-2", line: "an old line", at: now - 45 * 60_000 },
        },
      }),
    )
    await Bun.write(
      join(runtime, "review-plan.json"),
      JSON.stringify({
        point: "plan",
        by: "codex",
        name: "Codex",
        model: "gpt-6.1-sol",
        state: "done",
        started: now - 6 * 60_000,
        ended: now - 2 * 60_000,
        findings: 10,
      }),
    )

    const status = await repo.run(["status"])

    expect(status.code).toBe(0)
    expect(status.json).toMatchObject({
      ok: true,
      task: { slug: left.taskSlug, kind: "Feature", stage: "plan" },
      gate: { target: "01-plan.md", minutes: 12 },
      review: { name: "Codex", model: "gpt-6.1-sol", state: "done", findings: 10 },
    })
    expect(status.json.track).toEqual(TRACK("plan"))
    // The model is the requested dispatch model; a configuration read later is never inferred.
    expect(status.json.helpers).toEqual([
      {
        id: "h-1",
        role: "artifact-check",
        model: null,
        model_source: "unknown",
        state: "running",
        line: "reading 01-plan.md",
        minutes: 1,
      },
    ])
  })

  test("at an open Plan gate a script reads the step and that the person is waited for", async () => {
    const left = await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })

    const status = await repo.run(["status", "--task", left.taskSlug, "--json"])

    expect(status.code).toBe(0)
    expect(status.json).toMatchObject({
      ok: true,
      task: { slug: left.taskSlug, stage: "plan" },
      gate: { target: "01-plan.md" },
      waiting_on: { kind: "person" },
    })
    expect(typeof (status.json.waiting_on as { reason: unknown }).reason).toBe("string")
    expect((status.json.task as { id: string }).id).toEndWith(`~${left.taskSlug}`)
  })

  test("at the start of the build: the cards' slices and the quality pass rows", async () => {
    await runAgent(repo, "add a --version flag to the cli", { build: true, stopAt: "implement" })

    const status = await repo.run(["status"])

    expect(status.json.gate).toBeUndefined()
    expect(status.json.task).toMatchObject({ stage: "implement" })
    expect(status.json.track).toEqual(TRACK("implement"))
    expect(status.json.build).toEqual({
      slices: [
        { n: 1, title: "The binary prints its version", done: 0, total: 2 },
        { n: 2, title: "The help text lists the flag", done: 0, total: 1 },
      ],
    })
    // The quality pass is the security review, only across a trust boundary: this Plan crosses none.
    expect(status.json.quality).toEqual([{ step: "security", state: "off" }])
  })

  test("a bug takes the same three steps", async () => {
    await runAgent(repo, "fix the crash in the pager", { type: "bugfix", stopAt: "plan" })
    const status = await repo.run(["status"])
    expect(status.json.task).toMatchObject({ kind: "Bug fix", stage: "plan" })
    expect(status.json.track).toEqual(TRACK("plan"))
  })

  test("--session: the session that works on the task sees it; another session in the same repository sees none", async () => {
    // The task is started in the owner's Claude Code session, which binds it.
    repo.env.CLAUDE_CODE_SESSION_ID = "owner-session"
    const left = await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })
    delete repo.env.CLAUDE_CODE_SESSION_ID

    const owner = await repo.run(["status", "--session", "owner-session"])
    expect(owner.json.task).toMatchObject({ slug: left.taskSlug })

    // A plain session in the same checkout and branch that never ran QualityLayer: no band.
    const other = await repo.run(["status", "--session", "video-session"])
    expect(other.code).toBe(0)
    expect(other.json).toMatchObject({ ok: true, task: null })
  })

  test("--session needs an id", async () => {
    const status = await repo.run(["status", "--session"])
    expect(status.code).toBe(1)
    expect(status.json.ok).toBe(false)
  })

  test("three sessions in one checkout stay on their own tasks and a new task rebinds its owner", async () => {
    repo.env.QUALITYLAYER_SESSION = "owner-one"
    const first = await repo.run(["task", "start", "First feature"])
    expect(first.code).toBe(0)
    repo.env.QUALITYLAYER_SESSION = "owner-two"
    const second = await repo.run(["task", "start", "Second feature"])
    expect(second.code).toBe(0)
    expect(second.json.task).not.toBe(first.json.task)
    expect((await repo.run(["status", "--session", "owner-one"])).json.task).toMatchObject({
      slug: first.json.task,
    })
    expect((await repo.run(["status", "--session", "owner-two"])).json.task).toMatchObject({
      slug: second.json.task,
    })
    expect((await repo.run(["status", "--session", "never-ran-ql"])).json.task).toBeNull()
    repo.env.QUALITYLAYER_SESSION = "owner-one"
    const third = await repo.run(["task", "start", "Third feature"])
    expect(third.code).toBe(0)
    expect((await repo.run(["status", "--session", "owner-one"])).json.task).toMatchObject({
      slug: third.json.task,
    })
    expect((await repo.run(["status", "--session", "owner-two"])).json.task).toMatchObject({
      slug: second.json.task,
    })
  })

  test("with no open task it says so", async () => {
    const status = await repo.run(["status"])
    expect(status.code).toBe(0)
    expect(status.json).toEqual({ ok: true, task: null })
  })

  test("a failure while reading the task is an error the mod can show, not 'no open task'", async () => {
    const left = await runAgent(repo, "add a --version flag to the cli", {
      build: true,
      stopAt: "implement",
    })
    const details = join(repo.repo, "docs", "plans", left.taskSlug, "agents", "02-implement.md")
    expect(await Bun.file(details).exists()).toBe(true)
    const backup = `${details}.status-test-backup`
    await rename(details, backup)
    await mkdir(details)
    try {
      const status = await repo.run(["status"])
      expect(status.code).toBe(1)
      expect(status.json.ok).toBe(false)
      expect(String((status.json.error as Record<string, unknown>).message)).toMatch(
        /EISDIR|is a directory/i,
      )
    } finally {
      await rm(details, { recursive: true, force: true })
      await rename(backup, details)
    }
  })

  test("it makes at most one git call", async () => {
    await runAgent(repo, "add a --version flag to the cli", { gate: leaveAtPlan })
    // A `git` first on PATH that logs each call and hands it to the real one.
    const bin = join(repo.root, "bin")
    const log = join(repo.root, "git-calls.log")
    await mkdir(bin, { recursive: true })
    await writeFile(
      join(bin, "git"),
      `#!/bin/sh\necho "$*" >> "${log}"\nexec "${Bun.which("git")}" "$@"\n`,
    )
    await chmod(join(bin, "git"), 0o755)
    const env = { ...repo.env, PATH: `${bin}:${repo.env.PATH}` }
    const proc = Bun.spawn([BINARY, "status", "--json"], {
      cwd: repo.repo,
      env,
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(await proc.exited).toBe(0)
    const calls = (await Bun.file(log).text()).trim().split("\n")
    expect(calls).toHaveLength(1)
  })
})
