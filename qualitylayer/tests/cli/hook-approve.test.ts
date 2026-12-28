// `qualitylayer hook approve`, run as the agents run it: the payload on stdin, the answer on stdout.
// A session nobody views in the Conversation view gets no output and no delay; a viewed one waits for
// the App's answer and prints it exactly as Claude Code and Codex read it; a call that goes on, a turn
// that ends or a stopped hook removes the card. Temp home, the real file system, no built binary.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  approvalRequest,
  clearSession,
  decide,
  HOOK_BEAT_MS,
  listPending,
  markViewing,
  VIEW_CONFIRM_MS,
} from "../../src/core/conversation/approvals.ts"
import { awaitApproval } from "../../src/core/conversation/approvals-wait.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { realCtx } from "../../src/ctx.ts"
import { memCtx } from "../helpers/memCtx.ts"

const WINDOWS = process.platform === "win32"
const SESSION = "approve-session-1"
const SUGGESTION = {
  type: "addRules",
  rules: [{ toolName: "Bash", ruleContent: "bun test:*" }],
  behavior: "allow",
  destination: "localSettings",
}

let root: string
let home: string
let qlHome: string
let env: Record<string, string>

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "ql-hook-approve-"))
  home = join(root, "home")
  qlHome = join(root, "ql")
  mkdirSync(home)
  mkdirSync(qlHome)
  env = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    USERPROFILE: home,
    QUALITYLAYER_HOME: qlHome,
  }
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const ctx = () => realCtx({ cwd: root, env })

type Running = {
  child: ReturnType<typeof Bun.spawn>
  done: Promise<{ stdout: string; stderr: string; code: number }>
}

function start(args: string[], payload: Record<string, unknown>): Running {
  const module = new URL("../../src/cli/commands/hook.ts", import.meta.url).href
  const context = new URL("../../src/ctx.ts", import.meta.url).href
  const code = `import {hookCmd} from ${JSON.stringify(module)}; import {realCtx} from ${JSON.stringify(context)}; process.exitCode=await hookCmd(realCtx(),JSON.parse(process.env.QL_TEST_ARGS));`
  const child = Bun.spawn([process.execPath, "-e", code], {
    cwd: root,
    env: { ...env, QL_TEST_ARGS: JSON.stringify(args) },
    stdin: new Blob([JSON.stringify({ cwd: root, ...payload })]),
    stdout: "pipe",
    stderr: "pipe",
  })
  const done = Promise.all([
    new Response(child.stdout as ReadableStream).text(),
    new Response(child.stderr as ReadableStream).text(),
    child.exited,
  ]).then(([stdout, stderr, code]) => ({ stdout, stderr, code }))
  return { child, done }
}

const permission = (extra: Record<string, unknown> = {}) => ({
  session_id: SESSION,
  hook_event_name: "PermissionRequest",
  permission_mode: "default",
  tool_name: "Bash",
  tool_input: { command: "bun test" },
  permission_suggestions: [SUGGESTION],
  ...extra,
})

/** The App reading the session every half second, until stopped. */
function view(session = SESSION) {
  const mark = () => markViewing(ctx(), "claude-code", session)
  void mark()
  const timer = setInterval(mark, 500)
  return () => clearInterval(timer)
}

async function waitForPending(session = SESSION, count = 1) {
  const until = Date.now() + 45_000
  while (Date.now() < until) {
    const found = await listPending(ctx(), "claude-code", session)
    if (found.length >= count) return found
    await Bun.sleep(100)
  }
  throw new Error("The hook left no request")
}

describe("hook approve", () => {
  test("a session nobody views prints nothing at once and leaves no file", async () => {
    const run = start(["approve", "--agent", "claude-code"], permission({ session_id: "unseen" }))
    const result = await run.done
    expect(result).toMatchObject({ stdout: "", stderr: "", code: 0 })
    expect(existsSync(join(qlHome, "approvals"))).toBe(false)
  })

  // The two waits below are timed by the hook's own clock (`awaitApproval`, which the hook calls): they
  // run in memory against a fake clock that jumps over each sleep, so the confirm window and the beat
  // interval are read exactly, in no time. The spawned tests prove the hook's stdin and stdout.
  test("an open view that reads nothing (hidden, suspended, crashed) hands the prompt back after the confirm window", async () => {
    const mem = memCtx()
    mem.ctx.home = "/fake-home/ql"
    const session = "hidden-session"
    // Read once, then never again: the marker says open, no browser is alive behind it.
    await markViewing(mem.ctx, "claude-code", session)
    const request = approvalRequest("claude-code", permission({ session_id: session }))
    if (request === null) throw new Error("the payload names a session and a tool")
    // As the hook finds it for Claude Code, whose own dialog asks the person.
    request.approval.unanswered = "asks"
    const began = mem.clock.now()
    expect(await awaitApproval(mem.ctx, request)).toBeNull()
    // It did wait for the confirm window, and not much longer than it plus one poll.
    const waited = mem.clock.now() - began
    expect(waited).toBeGreaterThanOrEqual(VIEW_CONFIRM_MS)
    expect(waited).toBeLessThan(VIEW_CONFIRM_MS + 1_000)
    expect(await listPending(mem.ctx, "claude-code", session)).toEqual([])
  })

  test("a waiting hook writes its request again, so an idle live view is woken to read", async () => {
    const mem = memCtx()
    mem.ctx.home = "/fake-home/ql"
    const ctx = mem.ctx
    const folder = join("/fake-home/ql", "approvals", `claude-code-${keyOf(SESSION)}`)
    // The App reads the session every half second for as long as the hook waits.
    await markViewing(ctx, "claude-code", SESSION)
    const began = mem.clock.now()
    for (let ms = 500; ms <= HOOK_BEAT_MS + 2_000; ms += 500)
      mem.clock.at(began + ms, () => void markViewing(ctx, "claude-code", SESSION))
    const request = approvalRequest("claude-code", permission())
    if (request === null) throw new Error("the payload names a session and a tool")
    const file = join(folder, "pending", `${request.approval.id}.json`)
    const beatFile = join(folder, "beats", `${request.approval.id}.json`)
    let first = ""
    let at = 0
    // Just after the request is filed: no beat yet.
    mem.clock.at(began + 100, async () => {
      first = await mem.fs.readFile(file)
      at = (JSON.parse(first) as { at: number }).at
      expect(await mem.fs.exists(beatFile)).toBe(false)
    })
    // After the beat interval: the beat file is written, the request itself untouched.
    mem.clock.at(began + HOOK_BEAT_MS + 300, async () => {
      const beat = JSON.parse(await mem.fs.readFile(beatFile)) as { at: number }
      expect(beat.at).toBeGreaterThanOrEqual(at + HOOK_BEAT_MS)
      expect(await mem.fs.readFile(file)).toBe(first)
      expect(await listPending(ctx, "claude-code", SESSION)).toHaveLength(1)
      await decide(ctx, "claude-code", SESSION, request.approval.id, { behavior: "allow" })
    })
    expect(await awaitApproval(ctx, request)).toMatchObject({ behavior: "allow" })
    expect(first).not.toBe("")
  })

  test("a viewed session waits and prints an allow for the session as the agent reads it", async () => {
    const stop = view()
    try {
      const run = start(["approve", "--agent", "claude-code"], permission())
      const [row] = await waitForPending()
      expect(row).toMatchObject({
        agent: "claude-code",
        name: "Bash",
        tool: "shell",
        target: "bun test",
        canAllowSession: true,
      })
      if (!WINDOWS) {
        const folder = join(qlHome, "approvals", `claude-code-${keyOf(SESSION)}`)
        expect(statSync(folder).mode & 0o777).toBe(0o700)
        expect(statSync(join(folder, "pending", `${row?.id}.json`)).mode & 0o777).toBe(0o600)
      }
      // Nothing was printed while the person decides.
      await Bun.sleep(300)
      expect(run.child.exitCode).toBeNull()
      expect(
        await decide(ctx(), "claude-code", SESSION, row?.id as string, {
          behavior: "allow",
          scope: "session",
        }),
      ).toBe(true)
      const result = await run.done
      expect(result.code).toBe(0)
      expect(result.stdout).toBe(
        `${JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PermissionRequest",
            decision: {
              behavior: "allow",
              updatedPermissions: [{ ...SUGGESTION, destination: "session" }],
            },
          },
        })}\n`,
      )
      expect(await listPending(ctx(), "claude-code", SESSION)).toEqual([])
    } finally {
      stop()
    }
  })

  test("a deny prints the person's reason; a single allow prints a plain allow", async () => {
    const stop = view()
    try {
      const denied = start(["approve", "--agent", "claude-code"], permission())
      const [row] = await waitForPending()
      await decide(ctx(), "claude-code", SESSION, row?.id as string, {
        behavior: "deny",
        message: "Run the suite through the test script",
      })
      expect((await denied.done).stdout).toBe(
        `${JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PermissionRequest",
            decision: { behavior: "deny", message: "Run the suite through the test script" },
          },
        })}\n`,
      )
      const allowed = start(["approve", "--agent", "claude-code"], permission())
      const [next] = await waitForPending()
      await decide(ctx(), "claude-code", SESSION, next?.id as string, {
        behavior: "allow",
        scope: "once",
      })
      expect((await allowed.done).stdout).toBe(
        '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}\n',
      )
    } finally {
      stop()
    }
  })

  test("a command that was cut is handed to the terminal: the hook prints nothing and the agent asks", async () => {
    const stop = view()
    try {
      const command = `echo ${"x".repeat(30_000)}`
      const asked = start(
        ["approve", "--agent", "claude-code"],
        permission({ tool_input: { command } }),
      )
      const [row] = await waitForPending()
      expect(row).toMatchObject({ cut: true, target: command.slice(0, 20_000) })
      const answer = (behavior: "allow" | "terminal") =>
        decide(ctx(), "claude-code", SESSION, row?.id as string, { behavior })
      expect(await answer("allow")).toBe(false)
      expect(await answer("terminal")).toBe(true)
      expect((await asked.done).stdout).toBe("")
    } finally {
      stop()
    }
  })

  test("Codex files its request under codex, and OpenCode gets the plain decision", async () => {
    const markCodex = () => markViewing(ctx(), "codex", SESSION)
    const timer = setInterval(markCodex, 500)
    await markCodex()
    try {
      const run = start(
        ["approve", "--agent", "codex"],
        permission({
          permission_mode: undefined,
          turn_id: "t1",
          permission_suggestions: undefined,
        }),
      )
      const until = Date.now() + 45_000
      let found = await listPending(ctx(), "codex", SESSION)
      while (found.length === 0 && Date.now() < until) {
        await Bun.sleep(100)
        found = await listPending(ctx(), "codex", SESSION)
      }
      expect(found[0]).toMatchObject({ agent: "codex", canAllowSession: false })
      await decide(ctx(), "codex", SESSION, found[0]?.id as string, {
        behavior: "allow",
        scope: "session",
      })
      // Codex offered nothing to remember: a plain allow.
      expect((await run.done).stdout).toBe(
        '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}\n',
      )
    } finally {
      clearInterval(timer)
    }
    const markPlugin = () => markViewing(ctx(), "opencode", "ses_abc")
    const plugin = setInterval(markPlugin, 500)
    await markPlugin()
    try {
      const run = start(["approve", "--agent", "opencode"], {
        session_id: "ses_abc",
        hook_event_name: "PermissionRequest",
        tool_name: "bash",
        tool_input: { resources: ["git push *"] },
        save: ["git push *"],
      })
      const until = Date.now() + 45_000
      let found = await listPending(ctx(), "opencode", "ses_abc")
      while (found.length === 0 && Date.now() < until) {
        await Bun.sleep(100)
        found = await listPending(ctx(), "opencode", "ses_abc")
      }
      expect(found[0]).toMatchObject({ tool: "shell", target: "git push *", canAllowSession: true })
      await decide(ctx(), "opencode", "ses_abc", found[0]?.id as string, {
        behavior: "allow",
        scope: "session",
      })
      expect((await run.done).stdout).toBe('{"behavior":"allow","scope":"session"}\n')
    } finally {
      clearInterval(plugin)
    }
  })

  test("Codex with its own reviewer: the request is not handed over, and a closed App refuses it", async () => {
    const session = "codex-reviewer-1"
    const record = join(root, "codex-reviewer.jsonl")
    const settings = { turn_id: "t1", approvals_reviewer: "auto_review" }
    writeFileSync(record, `${JSON.stringify({ type: "turn_context", payload: settings })}\n`)
    const mark = () => markViewing(ctx(), "codex", session)
    const timer = setInterval(mark, 500)
    await mark()
    const run = start(
      ["approve", "--agent", "codex"],
      permission({ session_id: session, turn_id: "t1", transcript_path: record }),
    )
    const until = Date.now() + 45_000
    let found = await listPending(ctx(), "codex", session)
    while (found.length === 0 && Date.now() < until) {
      await Bun.sleep(100)
      found = await listPending(ctx(), "codex", session)
    }
    expect(found[0]).toMatchObject({ unanswered: "denied" })
    await Bun.sleep(1_000)
    const id = found[0]?.id as string
    expect(await decide(ctx(), "codex", session, id, { behavior: "terminal" })).toBe(false)
    // The record of the request goes while nobody has allowed it.
    clearInterval(timer)
    await clearSession(ctx(), "codex", session)
    const { hookSpecificOutput } = JSON.parse((await run.done).stdout)
    expect(hookSpecificOutput.decision).toEqual({
      behavior: "deny",
      message: expect.stringContaining("nobody allowed it in QualityLayer"),
    })
  })

  test("a tool call that went on removes its card and ends the wait without output", async () => {
    const stop = view()
    try {
      const run = start(
        ["approve", "--agent", "claude-code"],
        permission({ tool_use_id: "toolu_terminal" }),
      )
      await waitForPending()
      // The person answered in the agent's window: its PostToolUse hook follows.
      const after = start(["activity"], {
        session_id: SESSION,
        hook_event_name: "PostToolUse",
        permission_mode: "default",
        tool_name: "Bash",
        tool_use_id: "toolu_terminal",
        tool_input: { command: "bun test" },
        tool_response: { stdout: "" },
      })
      expect((await after.done).code).toBe(0)
      expect(await listPending(ctx(), "claude-code", SESSION)).toEqual([])
      const result = await run.done
      expect(result).toMatchObject({ stdout: "", code: 0 })
    } finally {
      stop()
    }
  })

  test("another tool call finishing leaves the card; the end of the turn removes it", async () => {
    const stop = view()
    try {
      const run = start(
        ["approve", "--agent", "claude-code"],
        permission({ tool_use_id: "toolu_waiting" }),
      )
      await waitForPending()
      const parallel = start(["activity"], {
        session_id: SESSION,
        hook_event_name: "PostToolUse",
        permission_mode: "default",
        tool_name: "Read",
        tool_use_id: "toolu_other",
        tool_input: { file_path: "/tmp/x" },
        tool_response: {},
      })
      await parallel.done
      expect(await listPending(ctx(), "claude-code", SESSION)).toHaveLength(1)
      const ended = start(["live"], {
        session_id: SESSION,
        hook_event_name: "Stop",
        permission_mode: "default",
      })
      await ended.done
      expect(await listPending(ctx(), "claude-code", SESSION)).toEqual([])
      expect(await run.done).toMatchObject({ stdout: "", code: 0 })
    } finally {
      stop()
    }
  })

  test("a hook stopped by the agent removes its own card", async () => {
    if (WINDOWS) return
    const stop = view()
    try {
      const run = start(["approve", "--agent", "claude-code"], permission())
      await waitForPending()
      run.child.kill("SIGTERM")
      await run.done
      expect(await listPending(ctx(), "claude-code", SESSION)).toEqual([])
    } finally {
      stop()
    }
  })

  test("the card carries the hook's own process id; a killed hook's card is neither shown nor answerable", async () => {
    if (WINDOWS) return
    const stop = view()
    try {
      const run = start(["approve", "--agent", "claude-code"], permission())
      const [row] = await waitForPending()
      const file = join(
        qlHome,
        "approvals",
        `claude-code-${keyOf(SESSION)}`,
        "pending",
        `${row?.id}.json`,
      )
      const stored = JSON.parse(readFileSync(file, "utf8")) as { pid?: number }
      expect(stored.pid).toBe(run.child.pid)
      // Killed without a chance to clean up: its file stays, but nobody waits for the answer.
      run.child.kill("SIGKILL")
      await run.done
      expect(await listPending(ctx(), "claude-code", SESSION)).toEqual([])
      expect(
        await decide(ctx(), "claude-code", SESSION, row?.id as string, { behavior: "allow" }),
      ).toBe(false)
    } finally {
      stop()
    }
  })

  test("Codex and Claude Code get only the allow rule, never a mode or directory, for the session", async () => {
    const mode = { type: "setMode", mode: "bypassPermissions", destination: "session" }
    const directories = { type: "addDirectories", directories: ["/"], destination: "session" }
    const markCodex = () => markViewing(ctx(), "codex", SESSION)
    const timer = setInterval(markCodex, 500)
    await markCodex()
    try {
      const run = start(
        ["approve", "--agent", "codex"],
        permission({ permission_suggestions: [mode, SUGGESTION, directories] }),
      )
      const until = Date.now() + 45_000
      let found = await listPending(ctx(), "codex", SESSION)
      while (found.length === 0 && Date.now() < until) {
        await Bun.sleep(100)
        found = await listPending(ctx(), "codex", SESSION)
      }
      expect(found[0]).toMatchObject({ agent: "codex", canAllowSession: true })
      await decide(ctx(), "codex", SESSION, found[0]?.id as string, {
        behavior: "allow",
        scope: "session",
      })
      expect((await run.done).stdout).toBe(
        `${JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PermissionRequest",
            decision: {
              behavior: "allow",
              updatedPermissions: [{ ...SUGGESTION, destination: "session" }],
            },
          },
        })}\n`,
      )
    } finally {
      clearInterval(timer)
    }
  })

  test("a payload without a session or tool prints nothing", async () => {
    const stop = view()
    try {
      for (const payload of [{}, { session_id: SESSION }, { tool_name: "Bash" }]) {
        const result = await start(["approve", "--agent", "claude-code"], payload).done
        expect(result).toMatchObject({ stdout: "", code: 0 })
      }
    } finally {
      stop()
    }
  })
})
