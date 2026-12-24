// An App launch carries its own copy of the agent's hooks and sets QUALITYLAYER_SESSION_HOOKS. The
// installed hook (no --launch) exits at once and prints nothing then; the launch copy (--launch)
// does its work. Observed with `hook approve`, whose work is a request left for the App to answer.
// Temp home, the real file system, no built binary.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { listPending, markViewing } from "../../src/core/conversation/approvals.ts"
import { realCtx } from "../../src/ctx.ts"

let root: string
let qlHome: string
let env: Record<string, string>

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "ql-hook-guard-"))
  const home = join(root, "home")
  qlHome = join(root, "ql")
  mkdirSync(home)
  mkdirSync(qlHome)
  env = { PATH: process.env.PATH ?? "", HOME: home, USERPROFILE: home, QUALITYLAYER_HOME: qlHome }
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const ctx = () => realCtx({ cwd: root, env })

function start(args: string[], session: string, extra: Record<string, string> = {}) {
  const module = new URL("../../src/cli/commands/hook.ts", import.meta.url).href
  const context = new URL("../../src/ctx.ts", import.meta.url).href
  const code = `import {hookCmd} from ${JSON.stringify(module)}; import {realCtx} from ${JSON.stringify(context)}; process.exitCode=await hookCmd(realCtx(),JSON.parse(process.env.QL_TEST_ARGS));`
  const payload = {
    cwd: root,
    session_id: session,
    hook_event_name: "PermissionRequest",
    permission_mode: "default",
    tool_name: "Bash",
    tool_input: { command: "bun test" },
  }
  const child = Bun.spawn([process.execPath, "-e", code], {
    cwd: root,
    env: { ...env, ...extra, QL_TEST_ARGS: JSON.stringify(args) },
    stdin: new Blob([JSON.stringify(payload)]),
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

/** The App reading the session every half second, until stopped. */
function view(session: string) {
  const mark = () => markViewing(ctx(), "claude-code", session)
  void mark()
  const timer = setInterval(mark, 500)
  return () => clearInterval(timer)
}

async function waitForPending(session: string) {
  const until = Date.now() + 45_000
  while (Date.now() < until) {
    const found = await listPending(ctx(), "claude-code", session)
    if (found.length >= 1) return found
    await Bun.sleep(100)
  }
  return []
}

describe("one report per event when an App launch carries the hooks", () => {
  test("the installed hook of that agent exits at once, silent", async () => {
    const session = "guard-installed-steps-aside"
    const stop = view(session)
    try {
      const run = start(["approve", "--agent", "claude-code"], session, {
        QUALITYLAYER_SESSION_HOOKS: "claude-code",
      })
      expect(await run.done).toEqual({ stdout: "", stderr: "", code: 0 })
      expect(await listPending(ctx(), "claude-code", session)).toEqual([])
    } finally {
      stop()
    }
  })

  test("the launch copy of the same hook records its request", async () => {
    const session = "guard-launch-copy"
    const stop = view(session)
    try {
      const run = start(["approve", "--agent", "claude-code", "--launch"], session, {
        QUALITYLAYER_SESSION_HOOKS: "claude-code",
      })
      expect(await waitForPending(session)).toHaveLength(1)
      run.child.kill("SIGTERM")
      await run.done
    } finally {
      stop()
    }
  })

  test("another agent started inside the session keeps its installed hooks", async () => {
    const session = "guard-nested-agent"
    const stop = view(session)
    try {
      // The variable names Codex; this hook is Claude Code's.
      const run = start(["approve", "--agent", "claude-code"], session, {
        QUALITYLAYER_SESSION_HOOKS: "codex",
      })
      expect(await waitForPending(session)).toHaveLength(1)
      run.child.kill("SIGTERM")
      await run.done
    } finally {
      stop()
    }
  })

  test("without the variable the installed hook still records, so an old launch keeps reporting", async () => {
    const session = "guard-no-variable"
    const stop = view(session)
    try {
      const run = start(["approve", "--agent", "claude-code"], session)
      expect(await waitForPending(session)).toHaveLength(1)
      run.child.kill("SIGTERM")
      await run.done
    } finally {
      stop()
    }
  })

  test("without a --agent word the environment tells which agent calls", async () => {
    const quiet = "guard-env-same-agent"
    const stopQuiet = view(quiet)
    try {
      const same = start(["approve"], quiet, {
        QUALITYLAYER_SESSION_HOOKS: "claude-code",
        CLAUDE_CODE_SESSION_ID: quiet,
      })
      expect(await same.done).toEqual({ stdout: "", stderr: "", code: 0 })
      expect(await listPending(ctx(), "claude-code", quiet)).toEqual([])
    } finally {
      stopQuiet()
    }
    // Codex run inside the Claude Code session is not Claude Code: its installed hook records.
    const nested = "guard-env-other-agent"
    const mark = () => markViewing(ctx(), "claude-code", nested)
    void mark()
    const timer = setInterval(mark, 500)
    try {
      const other = start(["approve"], nested, {
        QUALITYLAYER_SESSION_HOOKS: "claude-code",
        CODEX_THREAD_ID: nested,
      })
      const until = Date.now() + 45_000
      let found = await listPending(ctx(), "claude-code", nested)
      while (found.length === 0 && Date.now() < until) {
        await Bun.sleep(100)
        found = await listPending(ctx(), "claude-code", nested)
      }
      expect(found).toHaveLength(1)
      other.child.kill("SIGTERM")
      await other.done
    } finally {
      clearInterval(timer)
    }
  })
})
