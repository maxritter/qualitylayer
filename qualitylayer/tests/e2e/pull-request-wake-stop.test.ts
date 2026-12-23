// A session resumed for a wake-up and not told is stopped again, but only if nobody has taken it
// over: the host itself checks that, at the moment it receives the stop, so input that is already on
// its way to the host (an attached person typing) keeps the session running. Real agent hosts, an
// agent script that records what it is typed.

import { expect, test as nativeTest } from "bun:test"
import { mkdirSync, realpathSync } from "node:fs"
import { join } from "node:path"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import type { HostFrame } from "../../src/core/run/protocol.ts"
import {
  connectHost,
  identityState,
  readHost,
  readRun,
  updateRun,
  writeHost,
} from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { wakeDeps } from "../../src/server/pull-request-wake.ts"
import { admitted } from "../helpers/admission.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import {
  recordingAgent,
  startWakeSession,
  stopWakeSession,
  typedText,
  until,
} from "../helpers/wakeSession.ts"

const test = nativeTest
const TASK_ID = "project~2026-10-21-the-task"

/** A session as a wake-up leaves it after the resume: up, nobody has prompted or typed into it. */
async function resumedSession() {
  const repo = await tmpRepo()
  const ctx = admitted(realCtx({ env: repo.env, cwd: realpathSync(repo.repo) }))
  const typed = join(repo.root, "typed.txt")
  const runtime = join(ctx.home, "task-runtime")
  mkdirSync(runtime, { recursive: true })
  const session = await startWakeSession(repo, ctx, recordingAgent(repo.root, typed), {
    id: TASK_ID,
    runtimeDir: runtime,
  })
  updateRun(ctx.home, session.id, 1, { lastPrompt: undefined, runEvents: [] })
  const never = async (): Promise<RunRecord> => {
    throw new Error("not resumed")
  }
  return { repo, ctx, home: ctx.home, typed, ...session, deps: wakeDeps(ctx, never, 400) }
}

type Session = Awaited<ReturnType<typeof resumedSession>>

const current = (s: Session) => readRun(s.home, s.id) as RunRecord

test("input that reaches the host before the stop keeps the session running, and the record is not left stopping", async () => {
  const s = await resumedSession()
  try {
    const connection = await connectHost(s.home, s.id)
    const answer = new Promise<HostFrame>((resolve) => {
      connection.onFrame((frame) => {
        if (frame.type === "error") resolve(frame)
      })
    })
    // The person's keystroke and the server's stop, in the order the host receives them.
    connection.send({ type: "input", data: Buffer.from("x") })
    connection.send({ type: "guarded-stop", generation: 1, sequence: 0 })
    expect(await answer).toMatchObject({ type: "error", code: "stop_refused" })
    connection.close()

    expect(current(s).status).toBe("running")
    expect(current(s).guardedRestart).toBeUndefined()
    expect(readHost(s.home, s.id)?.status).toBe("running")
    const lead = current(s).lead
    expect(lead && identityState(lead)).toBe("live")
    await until(() => typedText(s.typed).includes("x"))
  } finally {
    await stopWakeSession(s.ctx, s.id)
    s.repo.cleanup()
  }
})

test("a session nobody touched is stopped by the same frame, its restart kept valid", async () => {
  const s = await resumedSession()
  try {
    expect(await s.deps.stop(current(s))).toBe("stopped")
    const ended = current(s)
    expect(ended.status).toBe("stopped")
    expect(ended.guardedRestart?.valid).toBe(true)
    for (const identity of [ended.lead, ended.host])
      if (identity) await until(() => identityState(identity) === "dead")
  } finally {
    await stopWakeSession(s.ctx, s.id)
    s.repo.cleanup()
  }
})

test("a session someone typed into is left alone: seen from the record, or only by the host itself", async () => {
  const s = await resumedSession()
  try {
    const connection = await connectHost(s.home, s.id)
    try {
      // close() destroys the socket, including any input still queued for the host.
      connection.send({ type: "input", data: Buffer.from("y") })
      await until(() => (current(s).runEvents ?? []).some((e) => e.event === "TerminalInput"))
      await until(() => typedText(s.typed).includes("y"))
    } finally {
      connection.close()
    }
    // The record shows it: the server does not even ask the host.
    expect(await s.deps.stop(current(s))).toBe("taken-over")
    expect(current(s).status).toBe("running")

    // Wiped from the record and from the host's file (as if the server had read them before the
    // keystroke landed): the host still knows it was typed into, and refuses.
    updateRun(s.home, s.id, 1, { runEvents: [] })
    const host = readHost(s.home, s.id)
    if (!host) throw new Error("no host record")
    writeHost(s.home, s.id, { ...host, lastInputAt: undefined })
    expect(await s.deps.stop(current(s))).toBe("taken-over")
    expect(current(s).status).toBe("running")
    expect(current(s).guardedRestart).toBeUndefined()
    const lead = current(s).lead
    expect(lead && identityState(lead)).toBe("live")
  } finally {
    await stopWakeSession(s.ctx, s.id)
    s.repo.cleanup()
  }
})
