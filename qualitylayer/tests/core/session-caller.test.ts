// Who runs a command, by the processes above it: a copied run id or session id, a helper and an
// environment without its agent's variables all prove nothing.

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ParentProcess } from "../../src/core/agents/detect-process.ts"
import { createRun, processIdentity, updateRun } from "../../src/core/run/registry.ts"
import { sessionCaller } from "../../src/core/run/session-caller.ts"
import { realCtx } from "../../src/ctx.ts"

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ql-session-caller-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const at = (env: Record<string, string>) =>
  realCtx({
    env: { HOME: root, QUALITYLAYER_HOME: join(root, ".qualitylayer"), ...env },
    cwd: root,
  })

const CLAUDE = { CLAUDECODE: "1" }
const session = (id: string) => ({ ...CLAUDE, CLAUDE_CODE_SESSION_ID: id })
const shell: ParentProcess = { pid: 900_001, agent: null }
const claude = (pid: number): ParentProcess => ({ pid, agent: "claude-code" })

/** A managed run whose lead is this very process, so its identity is alive. */
function managedRun(native: string, extra: { agent?: "claude-code" | "codex"; shell?: true } = {}) {
  const { home } = at({})
  const run = createRun(home, {
    agent: extra.shell ? "other" : (extra.agent ?? "claude-code"),
    cwd: root,
    purpose: { kind: "terminal", ...(extra.shell ? { shell: true as const } : {}) },
    idempotencyKey: native,
  })
  const self = processIdentity(process.pid, "host")
  if (!self) throw new Error("no identity for this process")
  const lead = { ...self, knownBy: "lead" as const }
  return updateRun(home, run.id, run.generation, {
    status: "running",
    lead,
    ...(extra.shell ? {} : { nativeSession: native }),
  })
}

const said = (result: ReturnType<typeof sessionCaller>) =>
  result.ok ? result.data : `${result.error.code}: ${result.error.message}`

describe("which session runs the command", () => {
  test("a terminal without an agent is a person's", () => {
    expect(said(sessionCaller(at({}), [shell]))).toBeNull()
  })

  test("one agent outside the App is its own session", () => {
    expect(said(sessionCaller(at(session("s-1")), [shell, claude(900_002)]))).toMatchObject({
      agent: "claude-code",
      session: "s-1",
      run: null,
    })
  })

  test("an agent above without its session, or a session without its agent, is not believed", () => {
    for (const [env, above] of [
      [{}, [shell, claude(900_002)]],
      [session("s-1"), [shell]],
      [session("s-1"), [shell, { pid: 900_002, agent: "codex" as const }]],
      [session("s-1"), null],
      [{}, null],
    ] as const)
      expect(said(sessionCaller(at(env), above))).toContain("could not confirm")
  })

  test("a helper an agent started is refused, outside the App and inside a managed run", () => {
    expect(
      said(sessionCaller(at(session("helper")), [shell, claude(900_002), shell, claude(900_003)])),
    ).toContain("A helper cannot decide")
    const run = managedRun("lead-session")
    const inside = [shell, claude(900_004), shell, claude(process.pid)]
    // The helper cannot pass as its lead either: the process between them is what gives it away.
    for (const id of ["helper", "lead-session"])
      expect(
        said(sessionCaller(at({ ...session(id), QUALITYLAYER_RUN: run.id }), inside)),
      ).toContain("A helper cannot decide")
  })

  test("the lead of a managed run is that run's session, with or without its marker", () => {
    const run = managedRun("lead-session")
    const above = [shell, claude(process.pid)]
    const own = { agent: "claude-code", session: "lead-session", run: run.id }
    expect(
      said(sessionCaller(at({ ...session("lead-session"), QUALITYLAYER_RUN: run.id }), above)),
    ).toMatchObject(own)
    expect(said(sessionCaller(at(session("lead-session")), above))).toMatchObject(own)
    // A subagent with a session of its own is no lead.
    expect(said(sessionCaller(at(session("child")), above))).toContain("A helper cannot decide")
  })

  test("a copied run id or session id names nobody", () => {
    const run = managedRun("lead-session")
    const outside = [shell, claude(900_002)]
    for (const env of [
      { ...session("s-1"), QUALITYLAYER_RUN: run.id },
      { QUALITYLAYER_RUN: run.id },
      session("lead-session"),
    ])
      expect(said(sessionCaller(at(env), outside))).toContain("names another session")
    // From inside one run, the id of another.
    expect(
      said(
        sessionCaller(at({ ...session("lead-session"), QUALITYLAYER_RUN: "another-run" }), [
          shell,
          claude(process.pid),
        ]),
      ),
    ).toContain("names another session")
  })

  test("a shell tab of the App is the person's terminal, and an agent started in it is its own", () => {
    const run = managedRun("tab", { shell: true })
    const tab: ParentProcess = { pid: process.pid, agent: null }
    expect(said(sessionCaller(at({ QUALITYLAYER_RUN: run.id }), [shell, tab]))).toBeNull()
    expect(
      said(
        sessionCaller(at({ ...session("s-9"), QUALITYLAYER_RUN: run.id }), [
          shell,
          claude(900_002),
          tab,
        ]),
      ),
    ).toMatchObject({ session: "s-9", run: null })
  })
})
