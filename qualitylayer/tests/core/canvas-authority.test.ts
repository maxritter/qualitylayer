// A session of the App keeps to its own run's rules on a canvas, also when it drops its run id.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { canvasAuthority } from "../../src/core/artifact/canvas-authority.ts"
import { createRun, processIdentity, updateRun } from "../../src/core/run/registry.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ql-canvas-authority-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const at = (env: Record<string, string>, pid: number): Ctx => ({
  ...realCtx({
    env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer"), CLAUDECODE: "1", ...env },
    cwd: root,
  }),
  processesAbove: () => [{ pid, agent: "claude-code" }],
})
const canvas = (owner: string) => ({ scope: "task" as const, owner, file: "canvas.json" })

test("a managed session without its run id writes no canvas it was not asked about", async () => {
  const { home } = at({}, 1)
  const run = createRun(home, {
    agent: "claude-code",
    cwd: root,
    purpose: { kind: "task", task: "shop~own" },
    idempotencyKey: "canvas",
  })
  const self = processIdentity(process.pid, "host")
  if (!self) throw new Error("no identity for this process")
  updateRun(home, run.id, run.generation, {
    status: "running",
    lead: { ...self, knownBy: "lead" },
    nativeSession: "lead-session",
  })
  const session = { CLAUDE_CODE_SESSION_ID: "lead-session" }
  for (const env of [{ ...session, QUALITYLAYER_RUN: run.id }, session, {}]) {
    const ctx = at(env, process.pid)
    expect(await canvasAuthority(ctx, canvas("shop~other"), false)).toBe(false)
    expect(await canvasAuthority(ctx, canvas("shop~other"), true)).toBe(false)
    expect(await canvasAuthority(ctx, canvas("shop~own"), true)).toBe(false)
  }
  // An agent in the person's own terminal has no run: their words in that chat are the request.
  const outside = at({ CLAUDE_CODE_SESSION_ID: "own-chat" }, 900_001)
  expect(await canvasAuthority(outside, canvas("shop~own"), true)).toBe(true)
})
