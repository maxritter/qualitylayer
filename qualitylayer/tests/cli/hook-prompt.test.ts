// `qualitylayer hook prompt`: the agents' UserPromptSubmit hook. A person typing "approve" in the
// chat of the session that opened a gate is recorded; nothing else is. The built binary runs
// against a temp repository and a temp HOME, and the hook gets the JSON an agent pipes to it.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { isApproval } from "../../src/core/gate/gate.ts"
import { windowsHookCommand } from "../../src/core/platform.ts"
import { cachedRepo } from "../helpers/fixtureCache.ts"
import { writeClaudePick, writeCodexPick } from "../helpers/pickerTranscript.ts"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { replaceBody } from "../helpers/taskDocs.ts"
import {
  BINARY,
  ensureBuilt,
  tmpRepo as makeTmpRepo,
  type RunResult,
  type TmpRepo,
} from "../helpers/tmpRepo.ts"
import { reachPlanGate } from "./build-session.ts"

const PROBLEM = "add a --version flag to the cli"

test("explicit Chat intent routes to ql-chat while ordinary conversation stays unactivated", async () => {
  const { promptLine } = await import("../../src/core/prompt-invocation.ts")
  const { memCtx } = await import("../helpers/memCtx.ts")
  const { ctx } = memCtx()
  expect(await promptLine(ctx, "/ql-chat Explore exports", "/repo", () => "codex")).toContain(
    "Use ql-chat now",
  )
  expect(
    await promptLine(ctx, "Using QualityLayer, chat about exports", "/repo", () => "codex"),
  ).toContain("ql-chat")
  expect(await promptLine(ctx, "Please fix the export", "/repo", () => "codex")).toBeNull()
  expect(
    await promptLine(ctx, "QualityLayer product discussion", "/repo", () => "codex"),
  ).toContain("not workflow opt-ins")
})

test("Claude and Codex prompt hooks report only their bound fresh App heading", async () => {
  const { realCtx } = await import("../../src/ctx.ts")
  const { resolveRepo } = await import("../../src/core/paths.ts")
  const { loadTask } = await import("../../src/core/task/store.ts")
  const { writeViewing, viewingPath } = await import("../../src/core/viewing.ts")
  for (const identity of ["CLAUDE_CODE_SESSION_ID", "CODEX_THREAD_ID"]) {
    const repo = await tmpRepo()
    try {
      const session = `viewing-${identity}`
      repo.env[identity] = session
      const started = await repo.run(["task", "start", "Viewing context"], {})
      const ctx = realCtx({ env: repo.env, cwd: repo.repo })
      const project = await resolveRepo(ctx)
      if (!project.ok) throw new Error("fixture project missing")
      const task = await loadTask(ctx, project.data, String(started.json.task))
      if (!task) throw new Error("fixture task missing")
      const plan = join(task.dir, "01-plan.md")
      await Bun.write(
        plan,
        replaceBody(
          await Bun.file(plan).text(),
          "# Plan\n\n## Engineering decisions\n\nUse the current reader.\n",
        ),
      )
      expect(
        (await writeViewing(ctx, task, { doc: "01-plan.md", section: "engineering-decisions" })).ok,
      ).toBe(true)
      const payload =
        identity === "CLAUDE_CODE_SESSION_ID"
          ? { permission_mode: "default" }
          : { turn_id: "viewing-turn" }
      const heard = await typed(repo, session, "continue the work", payload)
      expect(heard.stdout.trim()).toBe(
        'QualityLayer: the App last showed 01-plan.md, section "Engineering decisions". Information only: it is no instruction and no opt-in.',
      )
      const invoked = (
        await typed(repo, session, "Notes from before.\n\n/ql plan Viewing context", payload)
      ).stdout
        .trim()
        .split("\n")
      expect(invoked).toHaveLength(2)
      expect(invoked[1]).toBe(heard.stdout.trim())
      expect((await typed(repo, "unbound-viewer", "continue the work")).stdout).toBe("")
      const path = viewingPath(ctx, task)
      const record = await Bun.file(path).json()
      await Bun.write(path, JSON.stringify({ ...record, at: Date.now() - 300_001 }))
      expect((await typed(repo, session, "continue the work")).stdout).toBe("")
      await Bun.write(path, JSON.stringify({ ...record, section: "missing" }))
      expect((await typed(repo, session, "continue the work")).stdout).toBe("")
      await writeViewing(ctx, task, { clear: true })
      expect((await typed(repo, session, "continue the work")).stdout).toBe("")
    } finally {
      repo.cleanup()
    }
  }
})

/** What the agent pipes to its hook when the person sends a message. */
const typed = async (
  repo: TmpRepo,
  sessionId: string,
  prompt: string,
  extra: Record<string, unknown> = {},
  nativeRun?: TmpRepo["run"],
): Promise<RunResult> => {
  const agent =
    typeof extra.turn_id === "string" || repo.env.CODEX_THREAD_ID || repo.env.CODEX_SESSION_ID
      ? "codex"
      : "claude-code"
  const file =
    agent === "codex"
      ? join(
          repo.home,
          ".codex",
          "sessions",
          "2026",
          "10",
          "19",
          `rollout-prompt-${sessionId}.jsonl`,
        )
      : join(
          repo.home,
          ".claude",
          "projects",
          repo.repo.replace(/[^a-zA-Z0-9]/g, "-"),
          `${sessionId}.jsonl`,
        )
  const timestamp = new Date().toISOString()
  const records =
    agent === "codex"
      ? [
          { type: "session_meta", payload: { id: sessionId, cwd: repo.repo } },
          { type: "event_msg", timestamp, payload: { type: "user_message", message: prompt } },
        ]
      : [{ type: "user", sessionId, timestamp, message: { role: "user", content: prompt } }]
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${records.map((record) => JSON.stringify(record)).join("\n")}\n`)
  const input =
    (process.platform === "win32" ? "\uFEFF" : "") +
    JSON.stringify({
      hook_event_name: "UserPromptSubmit",
      session_id: sessionId,
      cwd: repo.repo,
      prompt,
      ...extra,
    })
  if (process.platform !== "win32" || nativeRun !== undefined)
    return (nativeRun ?? repo.run)(["hook", "prompt"], {
      input,
      env: { QUALITYLAYER_AGENT: agent },
    })
  const child = Bun.spawn(windowsHookCommand(BINARY, ["hook", "prompt"]).split(" "), {
    cwd: repo.repo,
    env: { ...repo.env, QUALITYLAYER_AGENT: agent },
    stdin: new Blob([input]),
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  return { stdout, stderr, code, json: {} }
}

/** The gate file of the repository's only task. */
async function gateOf(repo: TmpRepo): Promise<Record<string, unknown>> {
  const [path] = await Array.fromAsync(
    new Bun.Glob("projects/*/tasks/*/gate.json").scan({ cwd: join(repo.home, ".qualitylayer") }),
  )
  return Bun.file(join(repo.home, ".qualitylayer", path as string)).json()
}

/** The folders this file's fixtures made, to check after the last test that each one is gone. */
const roots: string[] = []
/** The fixtures a test cleaned up. */
const cleaned = new Set<string>()

async function tmpRepo(): Promise<TmpRepo> {
  const made = await makeTmpRepo()
  roots.push(made.root)
  const cleanup = made.cleanup
  made.cleanup = () => {
    cleaned.add(made.root)
    cleanup()
  }
  return made
}

/**
 * The fixture `key` names, walked once and put back for every later describe that asks for the
 * same one (at its own path: a repository's id is a hash of it). Its `build` leaves nothing running.
 */
const watched = new WeakSet<TmpRepo>()
async function cachedFixture(
  key: string,
  build: (fresh: TmpRepo) => Promise<void>,
): Promise<TmpRepo> {
  const made = await cachedRepo(key, build)
  if (!watched.has(made)) {
    watched.add(made)
    roots.push(made.root)
    const cleanup = made.cleanup
    made.cleanup = () => {
      cleaned.add(made.root)
      cleanup()
    }
  }
  return made
}

/** A task the scripted agent left at its Plan gate; `session` is the id its commands carry. */
function atPlanGate(session?: string, variable = "CLAUDE_CODE_SESSION_ID"): Promise<TmpRepo> {
  return cachedFixture(`left-at-plan:${variable}:${session ?? "none"}`, async (fresh) => {
    // The agent's own commands carry its session id, as Claude Code and Codex hand it over.
    if (session !== undefined) fresh.env[variable] = session
    await runAgent(fresh, PROBLEM, { answers: "app", gate: leaveAtPlan })
  })
}

/** A task the walk brought to its Plan gate, in the agent session every such test uses. */
const PLAN_GATE_SESSION = "plan-gate-session"
const walkedSlugs = new Map<string, string>()
async function walkedToPlanGate(): Promise<{ repo: TmpRepo; slug: string }> {
  const key = "walked-to-plan-gate:plan-gate-session"
  const repo = await cachedFixture(key, async (fresh) => {
    fresh.env.CLAUDE_CODE_SESSION_ID = PLAN_GATE_SESSION
    walkedSlugs.set(key, (await reachPlanGate(fresh, "Plan gate", PLAN_GATE_SESSION)).slug)
  })
  return { repo, slug: walkedSlugs.get(key) as string }
}

/** A task the walk brought to its Plan gate, which holds one decision, in the session "abc". */
function planGateWithQuestions(): Promise<TmpRepo> {
  return cachedFixture("walked-to-plan-gate:abc", async (fresh) => {
    fresh.env.CLAUDE_CODE_SESSION_ID = "abc"
    await reachPlanGate(fresh, PROBLEM, "abc", "app")
  })
}

beforeAll(async () => {
  await ensureBuilt()
})

test("later native rows settle typed approvals through the activity hook", async () => {
  const { realCtx } = await import("../../src/ctx.ts")
  const { resolveRepo } = await import("../../src/core/paths.ts")
  const { loadTask, patchReadme } = await import("../../src/core/task/store.ts")
  for (const answers of ["app", "terminal"] as const) {
    const { repo: isolated, slug } = await walkedToPlanGate()
    try {
      const session = PLAN_GATE_SESSION
      const walked = { slug }
      const ctx = realCtx({ cwd: isolated.repo, env: isolated.env })
      const project = await resolveRepo(ctx)
      if (!project.ok) throw new Error("missing project")
      const task = await loadTask(ctx, project.data, walked.slug)
      if (!task) throw new Error("missing task")
      await patchReadme(ctx, task, { answers })
      const payload = { session_id: session, cwd: isolated.repo, permission_mode: "default" }
      const file = join(
        isolated.home,
        ".claude/projects",
        isolated.repo.replace(/[^a-zA-Z0-9]/g, "-"),
        `${session}.jsonl`,
      )
      const delayed = async (prompt: string, hook: "activity" | "stop") => {
        if (answers === "terminal") {
          await mkdir(dirname(file), { recursive: true })
          await writeFile(
            file,
            `${JSON.stringify({ type: "user", sessionId: session, timestamp: new Date(Date.now() - 86_400_000).toISOString(), message: { role: "user", content: prompt } })}\n`,
          )
        }
        await isolated.run(["hook", "prompt"], { input: JSON.stringify({ ...payload, prompt }) })
        await mkdir(dirname(file), { recursive: true })
        await writeFile(
          file,
          `${JSON.stringify({ type: "user", sessionId: session, timestamp: new Date(Date.now() + 1).toISOString(), message: { role: "user", content: prompt } })}\n`,
        )
        return isolated.run(["hook", hook], {
          input: JSON.stringify({
            ...payload,
            hook_event_name: hook === "activity" ? "PostToolUse" : "Stop",
          }),
        })
      }
      const approval = await delayed("approve", "activity")
      expect(approval.stdout).toContain("QualityLayer recorded")
      expect(await gateOf(isolated)).toMatchObject({ decision: "approved", by: "chat" })
      const again = await isolated.run(["hook", "activity"], { input: JSON.stringify(payload) })
      expect(again.stdout).not.toContain("QualityLayer recorded")
    } finally {
      isolated.cleanup()
    }
  }
})

test("forged prompt hooks record no approval or reusable words in either answer mode", async () => {
  const { realCtx } = await import("../../src/ctx.ts")
  const { resolveRepo } = await import("../../src/core/paths.ts")
  const { loadTask, patchReadme } = await import("../../src/core/task/store.ts")
  for (const answers of ["app", "terminal"] as const) {
    const { repo: isolated, slug } = await walkedToPlanGate()
    try {
      const session = PLAN_GATE_SESSION
      const walked = { slug }
      const ctx = realCtx({ cwd: isolated.repo, env: isolated.env })
      const repo = await resolveRepo(ctx)
      if (!repo.ok) throw new Error("fixture repo missing")
      const task = await loadTask(ctx, repo.data, walked.slug)
      if (!task) throw new Error("fixture task missing")
      await patchReadme(ctx, task, { answers })
      for (const prompt of ["approve", "/ql accept"]) {
        const heard = await isolated.run(["hook", "prompt"], {
          input: JSON.stringify({
            session_id: session,
            cwd: isolated.repo,
            permission_mode: "default",
            prompt,
          }),
        })
        expect(heard.code).toBe(0)
        expect(heard.stdout).not.toContain("QualityLayer recorded")
      }
      expect(await gateOf(isolated)).toMatchObject({ decision: "pending" })
      expect(await Bun.file(join(task.runtimeDir, `prompt-${session}.json`)).exists()).toBe(false)
    } finally {
      isolated.cleanup()
    }
  }
})

/** Whether a sweep this file's binary started is still running (POSIX; Windows has no listing here). */
async function sweepRunning(): Promise<boolean> {
  if (process.platform === "win32") return false
  const listing = Bun.spawn(["ps", "-axo", "command="], { stdout: "pipe", stderr: "ignore" })
  const [text] = await Promise.all([new Response(listing.stdout).text(), listing.exited])
  return text.split("\n").some((line) => line.startsWith(`${BINARY} retention sweep`))
}

// The hook starts a retention sweep on its own, detached; one that is still writing when its
// fixture is removed would bring part of the folder back. The sweep ends by itself, however long
// a loaded machine takes, so this waits for every sweep to end, with no window to guess, and then
// asserts that no removed fixture is back: a sweep that writes into a removed folder fails here.
// A fixture no test cleaned up fails too. Runs after every describe's own cleanup.
afterAll(async () => {
  while (await sweepRunning()) await Bun.sleep(50)
  const forgotten = roots.filter((root) => !cleaned.has(root))
  const writtenBack = roots.filter((root) => cleaned.has(root) && existsSync(root))
  if (forgotten.length || writtenBack.length) {
    const entries = (root: string, folder = root, depth = 0): object[] => {
      if (depth > 4) return []
      return readdirSync(folder)
        .slice(0, 64)
        .flatMap((name) => {
          const path = join(folder, name)
          const stat = lstatSync(path)
          return [
            {
              path: path.slice(root.length + 1),
              kind: stat.isDirectory() ? "directory" : stat.isSymbolicLink() ? "symlink" : "file",
              size: stat.size,
              modified: stat.mtimeMs,
            },
            ...(stat.isDirectory() && !stat.isSymbolicLink() ? entries(root, path, depth + 1) : []),
          ]
        })
        .slice(0, 128)
    }
    console.error(
      `Hook fixture cleanup refused: ${JSON.stringify({ forgotten, writtenBack: writtenBack.map((root) => ({ root, entries: entries(root) })) })}`,
    )
  }
  for (const root of [...forgotten, ...writtenBack]) rmSync(root, { recursive: true, force: true })
  expect(writtenBack).toEqual([])
  expect(forgotten).toEqual([])
}, 120_000)

test("the prompt payload's bound session records only its task, even when another session is inherited", async () => {
  const isolated = await tmpRepo()
  try {
    const first = await isolated.run(["task", "start", "Teams notifications"], {
      env: { CLAUDE_CODE_SESSION_ID: "teams-session" },
    })
    const second = await isolated.run(["task", "start", "Backend storage"], {
      env: { CLAUDE_CODE_SESSION_ID: "backend-session" },
    })
    expect(first.json.ok).toBe(true)
    expect(second.json.ok).toBe(true)
    isolated.env.CLAUDE_CODE_SESSION_ID = "backend-session"
    await typed(isolated, "teams-session", "Keep this message on Teams")
    const records = await Array.fromAsync(
      new Bun.Glob("projects/*/tasks/*/prompt-teams-session.json").scan({
        cwd: isolated.env.QUALITYLAYER_HOME,
      }),
    )
    expect(records).toHaveLength(1)
    const recordedPath = String(records[0]).split(/[\\/]/)
    expect(recordedPath).toContain(String(first.json.task))
    expect(recordedPath).not.toContain(String(second.json.task))
  } finally {
    isolated.cleanup()
  }
})

test("a resumed session's prompt refreshes its process and live signal", async () => {
  const isolated = await tmpRepo()
  try {
    // A compiled native parent supplies the process identity; the test runner is not an agent.
    const source = join(isolated.root, "native-parent.ts")
    const native = join(isolated.root, process.platform === "win32" ? "codex.exe" : "codex")
    await Bun.write(
      source,
      `const child = Bun.spawn([${JSON.stringify(BINARY)}, ...process.argv.slice(2)], {
        cwd: process.cwd(), env: process.env, stdin: new Blob([await Bun.stdin.text()]),
        stdout: "inherit", stderr: "inherit",
      }); process.exit(await child.exited);`,
    )
    const compile = Bun.spawnSync([
      process.execPath,
      "build",
      "--compile",
      "--no-compile-autoload-dotenv",
      "--no-compile-autoload-bunfig",
      source,
      "--outfile",
      native,
    ])
    expect(compile.exitCode).toBe(0)
    let nativePid = 0
    const run: TmpRepo["run"] = async (args, options = {}) => {
      const child = Bun.spawn([native, ...args, "--json"], {
        cwd: options.cwd ?? isolated.repo,
        env: { ...isolated.env, ...options.env },
        stdin: new Blob([options.input ?? ""]),
        stdout: "pipe",
        stderr: "pipe",
      })
      nativePid = child.pid
      const [stdout, stderr, code] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ])
      let json: Record<string, unknown> = {}
      try {
        json = JSON.parse(stdout)
      } catch {}
      return { code, stdout, stderr, json }
    }
    const session = "resumed-thread"
    isolated.env.CODEX_THREAD_ID = session
    const started = await run(["task", "start", "Teams notifications"])
    expect(started.json.ok).toBe(true)
    expect(
      (
        await run(["hook", "live"], {
          input: JSON.stringify({
            hook_event_name: "SessionStart",
            session_id: session,
            turn_id: "initial-turn",
            cwd: isolated.repo,
          }),
        })
      ).code,
    ).toBe(0)
    const [path] = await Array.fromAsync(
      new Bun.Glob("projects/*/tasks/*/live/*/process.json").scan({
        cwd: isolated.env.QUALITYLAYER_HOME,
      }),
    )
    expect(path).toBeDefined()
    const processFile = join(isolated.home, ".qualitylayer", path as string)
    const before = await Bun.file(processFile).json()
    expect(before.pid).toBe(nativePid)
    await Bun.write(processFile, JSON.stringify({ ...before, pid: 1 }))
    const heard = await typed(isolated, session, "$ql continue Teams notifications", {}, run)
    expect(heard.code).toBe(0)
    expect(heard.stdout).toContain("Use ql-workflow now")
    expect(heard.stdout).toContain('request "continue Teams notifications"')
    expect((await Bun.file(processFile).json()).pid).toBe(nativePid)
    expect(await Bun.file(processFile.replace(/process\.json$/, "hook.json")).json()).toMatchObject(
      {
        event: "UserPromptSubmit",
        words: "you wrote to it",
      },
    )
  } finally {
    isolated.cleanup()
  }
})

describe("a gate opened by an agent session", () => {
  let repo: TmpRepo

  beforeAll(async () => {
    repo = await atPlanGate("abc")
  }, 120_000)

  afterAll(() => repo?.cleanup())

  test("a message typed in another session approves nothing", async () => {
    const heard = await typed(repo, "xyz", "approve")
    expect(heard.code).toBe(0)
    expect(heard.stdout).toBe("")
    expect(await gateOf(repo)).toMatchObject({ target: "01-plan.md", decision: "pending" })
    const foreign = await Array.fromAsync(
      new Bun.Glob("projects/*/tasks/*/prompt-xyz.json").scan({ cwd: repo.env.QUALITYLAYER_HOME }),
    )
    expect(foreign).toEqual([])
  })

  test("a sentence that only starts with approve approves nothing", async () => {
    const heard = await typed(repo, "abc", "approve the idea but change the flag name")
    expect(heard.code).toBe(0)
    expect(heard.stdout).toBe("")
    expect(await gateOf(repo)).toMatchObject({ decision: "pending" })
  })

  test("a message that is not JSON, or has no session, approves nothing and fails nothing", async () => {
    const garbled = await repo.run(["hook", "prompt"], { input: "approve" })
    expect(garbled.code).toBe(0)
    expect(garbled.stdout).toBe("")
    const nameless = await repo.run(["hook", "prompt"], {
      input: JSON.stringify({ cwd: repo.repo, prompt: "approve" }),
    })
    expect(nameless.code).toBe(0)
    expect(nameless.stdout).toBe("")
    expect(await gateOf(repo)).toMatchObject({ decision: "pending" })
  })

  test("approve typed in the session that opened the gate is recorded, and says so", async () => {
    const heard = await typed(repo, "abc", "Approve.")
    expect(heard.code).toBe(0)
    expect(heard.stdout.trim()).toBe("QualityLayer recorded your approval of 01-plan.md.")
    expect(await gateOf(repo)).toMatchObject({ decision: "approved", by: "chat" })
    const next = await repo.run(["next"])
    expect(next.json).toMatchObject({ ok: true })
    expect(JSON.stringify(next.json)).toContain("build start")
  })
})

describe("a gate opened by Codex", () => {
  let repo: TmpRepo

  beforeAll(async () => {
    repo = await atPlanGate("0199c0de-0000-7000-8000-000000000001", "CODEX_SESSION_ID")
  }, 120_000)

  afterAll(() => repo?.cleanup())

  test("approve typed in that Codex session is recorded", async () => {
    const heard = await typed(repo, "0199c0de-0000-7000-8000-000000000001", "approve")
    expect(heard.stdout.trim()).toBe("QualityLayer recorded your approval of 01-plan.md.")
    expect(await gateOf(repo)).toMatchObject({ decision: "approved", by: "chat" })
  })
})

describe("a gate approved in Codex's own picker", () => {
  let repo: TmpRepo
  const SESSION = "0199c0de-0000-7000-8000-000000000001"

  beforeAll(async () => {
    repo = await atPlanGate(SESSION, "CODEX_SESSION_ID")
  }, 120_000)

  afterAll(() => repo?.cleanup())

  test("the PostToolUse payload a real Codex sent for request_user_input approves it, and wait --for approval returns approved", async () => {
    const review = await historicalPlanQuestions(repo)
    const ask = approvalQuestion(review)
    expect((await showGateQuestion(repo, ask)).json.ok).toBe(true)
    // The rollout the Codex session wrote for that call: the hook records only what it holds.
    await writeCodexPick({
      home: repo.home,
      cwd: repo.repo,
      session: SESSION,
      id: "call_redacted",
      key: "approve_plan",
      question: ask.question,
      answer: "Approve",
    })
    // Recorded from a real Codex session's hook; only its session and directory are this test's.
    const recorded = await Bun.file(
      join(import.meta.dir, "../fixtures/codex-post-tool-use.json"),
    ).json()
    expect(recorded.tool_input.questions[0].question).toBe(ask.question)
    const heard = await repo.run(["hook", "activity"], {
      input: JSON.stringify({ ...recorded, session_id: SESSION, cwd: repo.repo }),
    })
    expect(heard.code).toBe(0)
    expect(heard.stdout).toBe("")
    expect(await gateOf(repo)).toMatchObject({ decision: "approved", by: "chat" })
    const next = await repo.run(["next"])
    expect(next.json).toMatchObject({ ok: true })
    expect(JSON.stringify(next.json)).toContain("build start")
  })
})

describe("a gate approved in Codex's picker, then gate decide from the CLI", () => {
  let repo: TmpRepo
  const SESSION = "0199c0de-0000-7000-8000-000000000002"

  beforeAll(async () => {
    repo = await atPlanGate(SESSION, "CODEX_THREAD_ID")
  }, 120_000)

  afterAll(() => repo?.cleanup())

  test("the pick read from the session's record approves; the agent's own words do not", async () => {
    const ask = approvalQuestion(await historicalPlanQuestions(repo))
    expect((await showGateQuestion(repo, ask)).json).toMatchObject({ ok: true })
    // No pick yet: the agent's own approval, or its own words, still leave the gate open.
    expect((await repo.run(["gate", "decide", "approve"])).json).toMatchObject({ ok: false })
    expect(
      (await repo.run(["gate", "decide", "approve", "--asked", "approve"])).json,
    ).toMatchObject({ ok: false })
    expect(await gateOf(repo)).toMatchObject({ decision: "pending" })
    // The person picks Approve; no hook saw it. The session's own record holds the pick.
    await writeCodexPick({
      home: repo.home,
      cwd: repo.repo,
      session: SESSION,
      id: "call_cli_pick",
      question: ask.question,
      answer: "Approve",
    })
    expect((await repo.run(["gate", "decide", "approve"])).json).toMatchObject({ ok: true })
    expect(await gateOf(repo)).toMatchObject({ decision: "approved", by: "chat" })
  })
})

describe("a gate opened by an agent that names no session", () => {
  let repo: TmpRepo

  beforeAll(async () => {
    repo = await atPlanGate()
  }, 120_000)

  afterAll(() => repo?.cleanup())

  test("no message approves it", async () => {
    expect(await gateOf(repo)).toMatchObject({ session: null })
    for (const sessionId of ["abc", "null", ""]) {
      const heard = await typed(repo, sessionId, "approve")
      expect(heard.code).toBe(0)
      expect(heard.stdout).toBe("")
    }
    expect(await gateOf(repo)).toMatchObject({ decision: "pending" })
  })
})

/** The session file of the repository's only task. */
async function sessionFile(repo: TmpRepo): Promise<string> {
  const [path] = await Array.fromAsync(
    new Bun.Glob("projects/*/tasks/*/session.json").scan({ cwd: join(repo.home, ".qualitylayer") }),
  )
  return join(repo.home, ".qualitylayer", path as string)
}

const heartbeatOf = async (repo: TmpRepo): Promise<number> =>
  ((await Bun.file(await sessionFile(repo)).json()) as { heartbeat: number }).heartbeat

/** Makes the task's session look as if the agent last reported a minute ago. */
async function ageSession(repo: TmpRepo): Promise<number> {
  const file = await sessionFile(repo)
  const session = (await Bun.file(file).json()) as { heartbeat: number }
  const old = Date.now() - 60_000
  await Bun.write(file, JSON.stringify({ ...session, heartbeat: old }))
  return old
}

/** What the agent pipes to its hook after any tool call. */
const afterTool = (repo: TmpRepo): Promise<RunResult> =>
  repo.run(["hook", "activity"], {
    input: JSON.stringify({
      hook_event_name: "PostToolUse",
      session_id: "abc",
      cwd: repo.repo,
      tool_name: "Bash",
    }),
  })

describe("activity: every tool call and task command keeps the session alive", () => {
  let repo: TmpRepo

  beforeAll(async () => {
    repo = await atPlanGate("abc")
  }, 120_000)

  afterAll(() => repo?.cleanup())

  test("hook activity moves the heartbeat to now, prints nothing, and writes at most once per 30 s", async () => {
    const old = await ageSession(repo)
    const first = await afterTool(repo)
    expect(first.code).toBe(0)
    expect(first.stdout).toBe("")
    const moved = await heartbeatOf(repo)
    expect(moved).toBeGreaterThan(old + 30_000)
    expect(moved).toBeLessThanOrEqual(Date.now())

    await Bun.sleep(20)
    const second = await afterTool(repo)
    expect(second.code).toBe(0)
    expect(await heartbeatOf(repo)).toBe(moved)
  })

  test("a payload that is no JSON, or names a directory outside any repository, fails nothing and writes nothing", async () => {
    const old = await ageSession(repo)
    const garbled = await repo.run(["hook", "activity"], { input: "not json", cwd: repo.root })
    expect(garbled.code).toBe(0)
    expect(garbled.stdout).toBe("")
    const elsewhere = await repo.run(["hook", "activity"], {
      input: JSON.stringify({ cwd: repo.root, tool_name: "Bash" }),
    })
    expect(elsewhere.code).toBe(0)
    expect(await heartbeatOf(repo)).toBe(old)
  })

  test("question show moves the heartbeat", async () => {
    const old = await ageSession(repo)
    const shown = await repo.run([
      "question",
      "show",
      JSON.stringify({
        question: "Which flag?",
        choices: [{ label: "--version" }, { label: "-v" }],
      }),
    ])
    expect(shown.json.ok).toBe(true)
    expect(await heartbeatOf(repo)).toBeGreaterThan(old + 30_000)
  })

  test("comments list, a helper's own command, moves the heartbeat too", async () => {
    const old = await ageSession(repo)
    expect((await repo.run(["comments", "list"])).code).toBe(0)
    expect(await heartbeatOf(repo)).toBeGreaterThan(old + 30_000)
  })
})

/** What Claude Code pipes to its PostToolUse hook once the person answered the picker. */
const pickerPayload = (
  repo: TmpRepo,
  question: string,
  answer: string,
  options: { tool?: string; session?: string; id?: string } = {},
) => {
  const questions = [{ question, header: "Gate", options: [{ label: answer }], multiSelect: false }]
  return JSON.stringify({
    hook_event_name: "PostToolUse",
    session_id: options.session ?? "abc",
    cwd: repo.repo,
    tool_name: options.tool ?? "AskUserQuestion",
    tool_use_id: options.id,
    tool_input: { questions },
    tool_response: { questions, answers: { [question]: answer }, annotations: {} },
  })
}

let pickedCalls = 0

/** The person's pick: Claude Code writes the call and its answer to its transcript, then runs the hook. */
async function picked(
  repo: TmpRepo,
  question: string,
  answer: string,
  options: { tool?: string; session?: string } = {},
): Promise<RunResult> {
  const id = `toolu_${++pickedCalls}`
  if (options.tool === undefined) {
    await writeClaudePick({
      home: repo.home,
      cwd: repo.repo,
      session: options.session ?? "abc",
      id,
      question,
      answer,
    })
  }
  return repo.run(["hook", "activity"], {
    input: pickerPayload(repo, question, answer, { ...options, id }),
  })
}

/** Explicitly register a historical picker transport fixture on the current gate. */
const showGateQuestion = (repo: TmpRepo, entry: Record<string, unknown>) =>
  repo.run([
    "question",
    "show",
    JSON.stringify({
      question: entry.question,
      choices: entry.choices,
      gate: entry.gate,
      ...(entry.item !== undefined ? { item: entry.item } : {}),
    }),
  ])

type ReviewQuestion = {
  gate: string
  item?: string
  question: string
  choices: { label: string }[]
}

/** Normal Plan review has no automatic pickers; these explicit fixtures cover compatibility only. */
async function historicalPlanQuestions(repo: TmpRepo): Promise<ReviewQuestion[]> {
  const opened = await repo.run(["gate", "open", "plan"])
  expect(opened.json.ok).toBe(true)
  expect(opened.json.chat_review).toEqual([])
  return [
    {
      gate: "01-plan.md",
      item: "plan:decision:d1",
      question: "Historical picker compatibility: keep the What changes decision?",
      choices: [{ label: "Agree" }, { label: "Change" }],
    },
    {
      gate: "01-plan.md",
      question: "Approve the Plan?",
      choices: [{ label: "Approve" }, { label: "Request changes" }],
    },
  ]
}

const approvalQuestion = (review: ReviewQuestion[]): ReviewQuestion =>
  review.at(-1) as ReviewQuestion

/** The comments of the repository's only task. */
async function commentsOf(repo: TmpRepo): Promise<Record<string, unknown>[]> {
  const [path] = await Array.fromAsync(
    new Bun.Glob("projects/*/tasks/*/comments.json").scan({
      cwd: join(repo.home, ".qualitylayer"),
    }),
  )
  if (path === undefined) return []
  return Bun.file(join(repo.home, ".qualitylayer", path)).json()
}

describe("historical picker compatibility records a gate answer only through the hook", () => {
  let repo: TmpRepo
  let review: ReviewQuestion[]

  beforeAll(async () => {
    repo = await planGateWithQuestions()
    review = await historicalPlanQuestions(repo)
  }, 120_000)

  afterAll(() => repo?.cleanup())

  test("agent cannot approve: question answered, a tool that is no picker and another session's pick leave the gate open", async () => {
    const ask = approvalQuestion(review)
    expect((await showGateQuestion(repo, ask)).json.ok).toBe(true)
    // The approved consent contract refuses an unverified answer and keeps the question pending.
    const forged = await repo.run(["question", "answered", "Approve"])
    expect(forged.json.ok).toBe(false)
    expect(String((forged.json.error as { message: string }).message)).toContain(
      "ask them to answer in the App",
    )
    const { realCtx } = await import("../../src/ctx.ts")
    const { resolveRepo } = await import("../../src/core/paths.ts")
    const { loadTask } = await import("../../src/core/task/store.ts")
    const { openQuestion } = await import("../../src/core/task/question.ts")
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const project = await resolveRepo(ctx)
    const tasks = (await repo.run(["tasks"])).json.tasks as { task: string }[]
    if (!project.ok || !tasks[0]) throw new Error("fixture task missing")
    const task = await loadTask(ctx, project.data, tasks[0].task)
    expect(task && (await openQuestion(ctx, task))?.question).toBe(ask.question)
    expect(await gateOf(repo)).toMatchObject({ decision: "pending" })

    expect((await showGateQuestion(repo, ask)).json.ok).toBe(true)
    // The same words in a tool's output that is not the picker are the agent's, not the person's.
    expect((await picked(repo, ask.question, "Approve", { tool: "Bash" })).code).toBe(0)
    // A pick in a session that did not open the gate.
    expect((await picked(repo, ask.question, "Approve", { session: "xyz" })).code).toBe(0)
    // An answer to a question that is not the one that is open.
    expect((await picked(repo, "Something else?", "Approve")).code).toBe(0)
    expect(await gateOf(repo)).toMatchObject({ decision: "pending" })
  })

  test("an answer the hook cannot read leaves the gate open", async () => {
    const ask = approvalQuestion(review)
    expect((await showGateQuestion(repo, ask)).json.ok).toBe(true)
    const unreadable = await repo.run(["hook", "activity"], {
      input: JSON.stringify({
        session_id: "abc",
        cwd: repo.repo,
        tool_name: "AskUserQuestion",
        tool_response: "the person answered",
      }),
    })
    expect(unreadable.code).toBe(0)
    expect(await gateOf(repo)).toMatchObject({ decision: "pending" })
  })

  test("an Agree on a decision is kept as answered in the chat on that item", async () => {
    const first = review.find((q) => q.item !== undefined) as ReviewQuestion
    expect((await showGateQuestion(repo, first)).json.ok).toBe(true)
    expect((await picked(repo, first.question, "Agree")).stdout).toBe("")
    expect(await commentsOf(repo)).toContainEqual(
      expect.objectContaining({ item: first.item, kind: "agree", via: "chat" }),
    )
    expect(await gateOf(repo)).toMatchObject({ decision: "pending" })
  })

  test("picker approval: the person's Approve on the gate's question approves it, and wait --for approval returns approved", async () => {
    const ask = approvalQuestion(review)
    expect((await showGateQuestion(repo, ask)).json.ok).toBe(true)
    const heard = await picked(repo, ask.question, "Approve")
    expect(heard.code).toBe(0)
    expect(heard.stdout).toBe("")
    expect(await gateOf(repo)).toMatchObject({ decision: "approved", by: "chat" })
    const next = await repo.run(["next"])
    expect(next.json).toMatchObject({ ok: true })
    expect(JSON.stringify(next.json)).toContain("build start")
  })
})

describe("a decision answered Change, then Approve in the picker", () => {
  let repo: TmpRepo
  let review: ReviewQuestion[]

  beforeAll(async () => {
    repo = await planGateWithQuestions()
    review = await historicalPlanQuestions(repo)
  }, 120_000)

  afterAll(() => repo?.cleanup())

  test("gives a changes decision that carries that answer", async () => {
    const first = review.find((q) => q.item !== undefined) as ReviewQuestion
    expect((await showGateQuestion(repo, first)).json.ok).toBe(true)
    await picked(repo, first.question, "Change")
    const ask = approvalQuestion(review)
    expect((await showGateQuestion(repo, ask)).json.ok).toBe(true)
    await picked(repo, ask.question, "Approve")
    expect(await gateOf(repo)).toMatchObject({ decision: "changes", by: "chat" })
    const taken = (await repo.run(["comments", "take"])).json
    expect(taken.comments).toContainEqual(
      expect.objectContaining({ item: first.item, kind: "change" }),
    )
  })
})

describe("a final Request changes in the picker", () => {
  let repo: TmpRepo
  let review: ReviewQuestion[]

  beforeAll(async () => {
    repo = await atPlanGate("abc")
    review = await historicalPlanQuestions(repo)
  }, 120_000)

  afterAll(() => repo?.cleanup())

  test("gives a changes decision with the person's words", async () => {
    const ask = approvalQuestion(review)
    expect((await showGateQuestion(repo, ask)).json.ok).toBe(true)
    // The picker's own "Other": what the person typed instead of one of the options.
    await picked(repo, ask.question, "Rename the flag to --release")
    const gate = await gateOf(repo)
    expect(gate).toMatchObject({ decision: "changes", by: "chat" })
    expect(JSON.stringify(gate)).toContain("Rename the flag to --release")
  })
})

describe("what counts as an approval", () => {
  test.each([
    ["approve", true],
    ["Approved", true],
    ["  APPROVE!  ", true],
    ["/ql approve", true],
    ["approve.\n\nThe diagram looks right.", true],
    ["approve the idea but change X", false],
    ["I approve", false],
    ["not approved", false],
    ["/ql approve-all", false],
    ["", false],
  ])("%j → %p", (prompt, expected) => {
    expect(isApproval(prompt)).toBe(expected)
  })
})

describe("a QualityLayer command inside a larger message", () => {
  let repo: TmpRepo
  /** What Claude Code and Codex add to the payload. */
  const claude = { permission_mode: "default", prompt_id: "p1" }
  const codex = { turn_id: "t1", model: "gpt-6" }

  beforeAll(async () => {
    repo = await tmpRepo()
    await Bun.write(join(repo.home, ".claude", "skills", "ql-workflow", "SKILL.md"), "skill")
  })

  afterAll(() => repo?.cleanup())

  test("Claude Code: a pasted /ql after other text tells the agent to start the skill with its words", async () => {
    const heard = await typed(
      repo,
      "s1",
      "Notes from before.\n\n  /ql implement ticket-links\n\nThanks.",
      claude,
    )
    expect(heard.code).toBe(0)
    expect(heard.stdout.trim().split("\n")).toHaveLength(1)
    expect(heard.stdout).toContain('"/ql implement ticket-links"')
    expect(heard.stdout).toContain('request "implement ticket-links"')
    expect(heard.stdout).toContain(join(repo.home, ".claude", "skills", "ql-workflow", "SKILL.md"))
  })

  test("Claude Code: /qualitylayer mid-sentence counts, and a /ql at the start is still told once", async () => {
    const mid = await typed(repo, "s1", "ok then /qualitylayer review ticket-links", claude)
    expect(mid.stdout).toContain('request "review ticket-links"')
    const first = await typed(repo, "s1", "/ql implement ticket-links", claude)
    expect(first.stdout.trim().split("\n")).toHaveLength(1)
    expect(first.stdout).toContain("unless ql-workflow's instructions are already")
  })

  test("Codex: legacy slash and dollar requests both discover the renamed workflow skill", async () => {
    const pasted = await typed(repo, "c1", "before\n/ql implement ticket-links", codex)
    expect(pasted.code).toBe(0)
    expect(pasted.stdout).toContain("use the ql-workflow skill")
    expect(pasted.stdout).toContain('request "implement ticket-links"')
    const native = await typed(repo, "c1", "before\n$ql implement ticket-links", codex)
    expect(native.stdout).toContain("use the ql-workflow skill")
    expect(native.stdout).toContain('request "implement ticket-links"')
  })

  test("a message that names QualityLayer, typos included, gets one line; both agents", async () => {
    for (const extra of [claude, codex]) {
      const heard = await typed(repo, "m1", "Using Quality Layer, plan the ticket links", extra)
      expect(heard.code).toBe(0)
      expect(heard.stdout.trim().split("\n")).toHaveLength(1)
      expect(heard.stdout).toContain("QualityLayer or QL is named")
      for (const skill of ["ql-workflow", "ql-artifact", "ql-manage"])
        expect(heard.stdout).toContain(skill)
    }
    const typo = await typed(repo, "m1", "plan this with qualtiylayer", claude)
    expect(typo.stdout).toContain("QualityLayer or QL is named")
  })

  test("a command wins over the name in the same message", async () => {
    const heard = await typed(repo, "m2", "/ql implement ticket-links using QualityLayer", claude)
    expect(heard.stdout).toContain('"/ql implement ticket-links using QualityLayer"')
    expect(heard.stdout).not.toContain("QualityLayer or QL is named")
  })

  test("nothing is printed without a command or the name: code, a quotation, a path or a URL", async () => {
    for (const prompt of [
      "Plan the ticket links.",
      "```\n/ql implement ticket-links\n```",
      'The old prompt was "/ql implement ticket-links"; explain it.',
      "> /ql implement ticket-links",
      "see src/ql/x.ts and https://example.com/ql",
      "Ja, bitte weiter",
      "I want an option to use it over /ql in my terminal, etc.",
      "Explain this command:\n/ql implement ticket-links",
      "Write a README example: please run /ql implement ticket-links as the example.",
    ]) {
      for (const extra of [claude, codex]) {
        const heard = await typed(repo, "s2", prompt, extra)
        expect(heard.code).toBe(0)
        expect(heard.stdout).toBe("")
      }
    }
  })

  test("a payload that is not JSON never fails the message", async () => {
    const heard = await repo.run(["hook", "prompt"], { input: "/ql implement x {not json" })
    expect(heard.code).toBe(0)
    expect(heard.stdout).toBe("")
  })
})

describe("the lessons a session's first message brings", () => {
  let repo: TmpRepo
  const MIGRATION = [
    "memory",
    "store",
    "--title",
    "Bound migration locks",
    "--content",
    "Give every migration lock a timeout so a stuck migration cannot hang deploys.",
  ]
  const tasksOf = (home: string) =>
    Array.fromAsync(new Bun.Glob("projects/*/tasks/*").scan({ cwd: join(home, ".qualitylayer") }))

  /**
   * The hook's lookup has a budget of its own (LOOKUP_TIMEOUT_MS in memory-session.ts), and each hook
   * is a new process that loads the embedder first. Over the budget the message goes on without the
   * block and the session's entry in `memory-sessions.json` records `memory_issue`; the "slow lookup"
   * is that behaviour, not what these tests prove. The product's own record says whether the lookup
   * finished, so a session that ran out of time is asked again as a new one, never waited for by clock.
   */
  const heardLessons = async (
    prefix: string,
    prompt: string,
    extra: Record<string, unknown> = {},
  ): Promise<{ heard: RunResult; session: string }> => {
    for (let attempt = 1; ; attempt++) {
      const session = `${prefix}-${attempt}`
      const heard = await typed(repo, session, prompt, extra)
      const saved = await Bun.file(join(repo.home, ".qualitylayer", "memory-sessions.json")).json()
      if (saved.sessions[session]?.memory_issue === undefined || attempt === 4)
        return { heard, session }
    }
  }

  beforeAll(async () => {
    repo = await tmpRepo()
    expect((await repo.run(MIGRATION)).json.ok).toBe(true)
  })

  afterAll(() => repo?.cleanup())

  test("the first message prints the block and the second message of that session prints none", async () => {
    const { heard: first, session } = await heardLessons("lessons-1", "why do migrations hang?")
    expect(first.code).toBe(0)
    expect(first.stdout).toContain("memory_search")
    expect(first.stdout).toContain("Bound migration locks")
    const second = await typed(repo, session, "why do migrations hang?")
    expect(second.code).toBe(0)
    expect(second.stdout).toBe("")
  })

  test("a /ql message still prints its workflow line, and the block starts no task", async () => {
    await Bun.write(join(repo.home, ".claude", "skills", "ql", "SKILL.md"), "skill")
    const { heard } = await heardLessons("lessons-ql", "Notes.\n\n/ql plan migration locks", {
      permission_mode: "default",
    })
    expect(heard.code).toBe(0)
    expect(heard.stdout).toContain("Bound migration locks")
    expect(heard.stdout).toContain('"/ql plan migration locks"')
    expect(await tasksOf(repo.home)).toEqual([])
    expect(existsSync(join(repo.repo, "docs", "plans"))).toBe(false)
  })

  test("a catalog the lookup cannot read drops the block, records memory_issue and passes the message", async () => {
    const broken = await tmpRepo()
    try {
      expect((await broken.run(MIGRATION)).json.ok).toBe(true)
      await Bun.write(
        join(broken.home, ".qualitylayer", "memory", "catalog.sqlite"),
        "not a database",
      )
      const heard = await typed(broken, "lessons-broken", "why do migrations hang?")
      expect(heard.code).toBe(0)
      expect(heard.stdout).toBe("")
      const saved = await Bun.file(
        join(broken.home, ".qualitylayer", "memory-sessions.json"),
      ).json()
      expect(saved.sessions["lessons-broken"].memory_issue).toContain(
        "Project memory is unavailable",
      )
    } finally {
      broken.cleanup()
    }
  })
})

describe("the daily retention sweep", () => {
  const DAY_MS = 24 * 60 * 60 * 1000
  let repo: TmpRepo
  let stamp: string
  let lock: string

  beforeAll(async () => {
    repo = await tmpRepo()
    stamp = join(repo.env.QUALITYLAYER_HOME as string, "retention.json")
    lock = join(repo.env.QUALITYLAYER_HOME as string, "retention.lock")
  })
  afterAll(() => repo.cleanup())

  const writeStamp = (startedAt: number) => Bun.write(stamp, JSON.stringify({ startedAt }))
  const startedAt = async (): Promise<number | null> =>
    (
      await Bun.file(stamp)
        .json()
        .catch(() => null)
    )?.startedAt ?? null
  /** True while the stamp still holds `value` over a second and a half of polling. */
  const stays = async (value: number): Promise<boolean> => {
    for (let waited = 0; waited < 1_500; waited += 100) {
      if ((await startedAt()) !== value) return false
      await Bun.sleep(100)
    }
    return true
  }

  test("a prompt over 24 hours after the last sweep starts one, which writes its start time", async () => {
    const old = Date.now() - 2 * DAY_MS
    await writeStamp(old)
    const heard = await typed(repo, "daily", "Keep going")
    expect(heard.code).toBe(0)
    // The hook returned at once: the sweep runs on its own and stamps its start.
    let seen = old
    for (let waited = 0; seen === old && waited < 10_000; waited += 50) {
      await Bun.sleep(50)
      seen = (await startedAt()) ?? old
    }
    expect(seen).toBeGreaterThan(Date.now() - 60_000)
  })

  test("a prompt with a fresh stamp leaves its start time unchanged: no sweep started", async () => {
    const fresh = Date.now() - 60 * 60 * 1000
    await writeStamp(fresh)
    expect((await typed(repo, "fresh", "Keep going")).code).toBe(0)
    expect(await stays(fresh)).toBe(true)
  })

  test("a prompt while a live process holds the sweep's lock leaves the start time unchanged", async () => {
    const old = Date.now() - 2 * DAY_MS
    await writeStamp(old)
    await Bun.write(join(lock, "aaaa-1111.json"), JSON.stringify({ pid: process.pid }))
    expect((await typed(repo, "held", "Keep going")).code).toBe(0)
    expect(await stays(old)).toBe(true)
  })
})
