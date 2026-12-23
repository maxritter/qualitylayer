// Settings › Sessions against real agent hosts: the list with memory, Stop idle now through the
// route (who may ask, which sessions it stops, what it keeps) and Continue resuming a stopped one.

import { expect, test as nativeTest } from "bun:test"
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { controlRun } from "../../src/core/run/control.ts"
import {
  createRun,
  identityState,
  readHost,
  readLaunch,
  readRun,
  startHost,
  updateRun,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { Sessions, sessionCookieName } from "../../src/server/sessions.ts"
import { admitted } from "../helpers/admission.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"
import { stopWakeSession } from "../helpers/wakeSession.ts"
import { budget } from "../helpers/windowsBudget.ts"

const test = nativeTest
const TOKEN = "test-token-test-token-test-token"
const PORT = 41998
const BASE = `http://127.0.0.1:${PORT}`

async function until(check: () => boolean) {
  const end = Date.now() + budget(45_000) // only a hang reaches it
  while (!check()) {
    if (Date.now() > end) throw new Error("Timed out waiting for the host")
    await Bun.sleep(10)
  }
}

test("Stop idle now stops only idle sessions and keeps their transcript, Continue resumes, and the setting stops one by itself", async () => {
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  const home = ctx.home
  const agent = fakeExecutable(
    repo.root,
    "sessions-native",
    `process.stdin.setRawMode(true);process.stdin.resume();
process.stdin.on("data",b=>{if(b.includes(3))process.exit(0)});
process.stdout.write("Ready\\r\\n");`,
  )
  const dir = join(repo.home, ".codex", "sessions", "2026", "10", "21")
  mkdirSync(dir, { recursive: true })
  const transcripts: Record<string, string> = {}
  const runs: Record<string, RunRecord> = {}
  const launch = {
    argv: [agent],
    cwd: repo.repo,
    env: repo.env,
    cols: 40,
    rows: 10,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  }
  const start = async (name: string) => {
    const made = createRun(home, {
      agent: "codex",
      cwd: repo.repo,
      purpose: { kind: "terminal" },
      idempotencyKey: `sessions-${name}`,
    })
    writeLaunch(home, made.id, launch)
    await startHost(home, made.id, [BINARY, "agent-host", "--run", made.id])
    await until(() => readRun(home, made.id)?.status === "running")
    const lead = readHost(home, made.id)?.lead
    if (!lead) throw new Error("no owned lead")
    const session = `native-${name}`
    transcripts[name] = join(dir, `rollout-fixture-${session}.jsonl`)
    writeFileSync(transcripts[name], `{"kept":"${name}"}\n`)
    const event = (kind: string, accepted = true) => ({
      generation: made.generation,
      sequence: 2,
      at: new Date(Date.now() - 5 * 3_600_000).toISOString(),
      nativeSession: session,
      event: kind,
      caller: lead,
      lead: true,
      accepted,
    })
    runs[name] = updateRun(home, made.id, made.generation, {
      nativeSession: session,
      lastPrompt: { generation: made.generation, sequence: 1 },
      runEvents: [name === "working" ? event("UserPromptSubmit", false) : event("Stop")],
      eventSequence: 2,
    })
  }
  const sessions = new Sessions(ctx)
  const keyPaired = `${sessionCookieName(TOKEN)}=${await sessions.start(true)}`
  const other = `${sessionCookieName(TOKEN)}=${await sessions.start(false)}`
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  const handler = createHandler(admitted(ctx), { port: PORT, token: TOKEN, sessions }, new Hub())
  const call = async (path: string, init: RequestInit = {}, cookie?: string) => {
    const response = await handler(
      new Request(`${BASE}${path}`, {
        ...init,
        headers: {
          host: `127.0.0.1:${PORT}`,
          origin: BASE,
          "x-qualitylayer-token": TOKEN,
          ...(cookie ? { cookie } : {}),
        },
      }),
    )
    const text = await response.text()
    let body: Record<string, unknown> = {}
    try {
      body = JSON.parse(text) as Record<string, unknown>
    } catch {
      // a refusal is plain text
    }
    return { status: response.status, body, text }
  }
  try {
    await start("idle")
    await start("working")
    await start("asking")
    const runtime = join(home, "asking-runtime")
    mkdirSync(runtime)
    writeFileSync(
      join(runtime, "question.json"),
      JSON.stringify({ id: "q1", question: "Choose", asked: Date.now(), choices: [] }),
    )
    const asking = runs.asking as RunRecord
    updateRun(home, asking.id, asking.generation, { taskRuntimeDir: runtime })

    const listed = await call("/api/agent-sessions", {}, keyPaired)
    expect(listed.status).toBe(200)
    const view = listed.body as unknown as {
      sessions: { run: string; state: string; idle: boolean; memoryBytes: number | null }[]
      totalBytes: number
      idleCount: number
    }
    const row = (name: string) => view.sessions.find((r) => r.run === runs[name]?.id)
    expect(view.sessions).toHaveLength(3)
    expect(row("idle")).toMatchObject({ state: "idle", idle: true })
    expect(row("working")).toMatchObject({ state: "working", idle: false })
    expect(row("asking")).toMatchObject({ state: "needs-you", idle: false })
    for (const name of ["idle", "working", "asking"])
      expect(row(name)?.memoryBytes).toBeGreaterThan(0)
    expect(view.totalBytes).toBeGreaterThan(0)
    expect(view.idleCount).toBe(1)

    // Only the App and the browsers it opened may stop agents.
    for (const cookie of [undefined, other]) {
      const refused = await call("/api/agent-sessions/stop-idle", { method: "POST" }, cookie)
      expect(refused.status).toBe(403)
    }
    expect(readRun(home, (runs.idle as RunRecord).id)?.status).toBe("running")

    const stopped = await call("/api/agent-sessions/stop-idle", { method: "POST" }, keyPaired)
    expect(stopped.status).toBe(200)
    // Only the idle session is asked to stop. On a slow machine the reply may still say it is
    // cleaning up (`stopped: false`); the host finishes on its own, checked below.
    expect(stopped.body.stopped).toEqual([
      expect.objectContaining({ run: (runs.idle as RunRecord).id, generation: 1 }),
    ])
    await until(() => readRun(home, (runs.idle as RunRecord).id)?.status === "stopped")

    const idle = runs.idle as RunRecord
    const host = readRun(home, idle.id)?.host
    if (!host) throw new Error("no recorded host")
    await until(() => identityState(host) === "dead")
    const saved = readRun(home, idle.id)
    expect(saved?.status).toBe("stopped")
    expect(saved?.cleanup?.complete).toBe(true)
    expect(saved?.nativeSession).toBe("native-idle")
    expect(identityState(readHost(home, idle.id)?.lead ?? idle.lead ?? ({} as never))).toBe("dead")
    // Neither the stopped session's transcript nor any other session was touched.
    expect(readFileSync(transcripts.idle as string, "utf8")).toBe('{"kept":"idle"}\n')
    for (const name of ["working", "asking"]) {
      expect(readRun(home, (runs[name] as RunRecord).id)?.status).toBe("running")
      expect(readFileSync(transcripts[name] as string, "utf8")).toBe(`{"kept":"${name}"}\n`)
    }
    expect((await call("/api/agent-sessions", {}, keyPaired)).body.idleCount).toBe(0)

    // Continue resumes the stopped session: the same native session, a new generation, a live host.
    writeLaunch(home, idle.id, launch)
    const resumed = await controlRun(
      ctx,
      saved as RunRecord,
      { action: "resume", generation: 1, mode: "continue" },
      {
        prepareResume: async () => ({
          binary: { path: agent, version: "synthetic" },
          launch: readLaunch(home, idle.id),
        }),
        hostCommand: (id) => [BINARY, "agent-host", "--run", id],
      },
    )
    expect(resumed.generation).toBe(2)
    expect(resumed.status).toBe("running")
    expect(resumed.nativeSession).toBe("native-idle")
    expect(existsSync(transcripts.idle as string)).toBe(true)

    // The deadline: the resumed agent finished a turn five hours ago, and a window may still be open.
    // Choosing 2 hours in Settings stops it by itself, with no other call; Never does not.
    const lead = readHost(home, idle.id)?.lead
    if (!lead) throw new Error("no owned lead after Continue")
    updateRun(home, idle.id, 2, {
      lastPrompt: { generation: 2, sequence: 1 },
      runEvents: [
        {
          generation: 2,
          sequence: 2,
          at: new Date(Date.now() - 5 * 3_600_000).toISOString(),
          nativeSession: "native-idle",
          event: "Stop",
          caller: lead,
          lead: true,
          accepted: true,
        },
      ],
      eventSequence: 2,
    })
    const put = (idleStop: string) =>
      call(
        "/api/config",
        { method: "PUT", body: JSON.stringify({ sessions: { idleStop } }) },
        keyPaired,
      )
    expect((await put("never")).status).toBe(200)
    await Bun.sleep(3000)
    expect(readRun(home, idle.id)?.status).toBe("running")
    expect((await put("2h")).status).toBe(200)
    await until(() => readRun(home, idle.id)?.status === "stopped")
    expect(readRun(home, idle.id)?.cleanup?.complete).toBe(true)
    expect(readFileSync(transcripts.idle as string, "utf8")).toBe('{"kept":"idle"}\n')
  } finally {
    await handler.close()
    for (const run of Object.values(runs)) {
      await stopWakeSession(ctx, run.id)
    }
    repo.cleanup()
  }
})
