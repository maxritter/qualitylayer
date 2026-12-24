import { expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { RunSummary } from "../../src/core/run/contracts.ts"
import { connectHost, readLaunch, readRun } from "../../src/core/run/registry.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"

for (const agent of ["pi", "opencode"] as const)
  test(`${agent}: App start, native turn, Stop and Resume retain the exact conversation`, async () => {
    const fixture = await tmpRepo()
    const home = fixture.env.QUALITYLAYER_HOME as string
    const project = join(home, "projects", "native-project")
    mkdirSync(project, { recursive: true })
    writeFileSync(
      join(project, "project.json"),
      JSON.stringify({ name: "Native fixture", paths: [fixture.repo], lastSeen: Date.now() }),
    )
    fixture.env[agent === "pi" ? "QUALITYLAYER_PI_BIN" : "QUALITYLAYER_OPENCODE_BIN"] =
      fakePtyAgent(fixture.root, agent)
    fixture.env.QL_FAKE_HOOK_BIN = BINARY
    fixture.env.QL_FAKE_EVENTS = join(fixture.root, "events.jsonl")
    writeFileSync(
      join(home, "config.json"),
      JSON.stringify({ agents: { [agent]: { args: ["--trusted"] } } }),
    )
    fixture.env.SHELL = "/bin/sh"
    const server = await startCockpit(fixture)
    const cookie = (await server.api("/api/session", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0] as string
    const call = (path: string, input: unknown) =>
      server.api(path, { method: "POST", headers: { cookie }, body: JSON.stringify(input) })
    let run: RunSummary | undefined
    const state = async () => {
      const response = await server.api("/api/agent-runs", { headers: { cookie } })
      const body = (await response.json()) as { runs: RunSummary[] }
      return body.runs.find((item) => item.id === run?.id) as RunSummary
    }
    async function until(check: (value: RunSummary) => boolean, deadline = Date.now() + 20000) {
      do {
        const value = await state()
        if (value && check(value)) return value
        await Bun.sleep(20)
      } while (Date.now() < deadline)
      const events = fixture.env.QL_FAKE_EVENTS
      throw new Error(
        `Native run did not reach its expected state: ${JSON.stringify(await state())}; events=${events && existsSync(events) ? readFileSync(events, "utf8") : "none"}; argv=${JSON.stringify(run ? readLaunch(home, run.id).argv : null)}`,
      )
    }
    try {
      const response = await call("/api/agent-runs", {
        agent,
        purpose: { kind: "terminal" },
        cwd: fixture.repo,
        idempotencyKey: `native-${agent}`,
      })
      run = (await response.json()) as RunSummary
      expect(response.status, JSON.stringify(run)).toBe(200)
      expect(run.agent).toBe(agent)
      expect(run.nativeSession).toBeTruthy()
      const session = run.nativeSession
      expect(readLaunch(home, run.id).env.PWD).toBe(fixture.repo)
      const readyBy = Date.now() + 45_000
      while (
        !existsSync(fixture.env.QL_FAKE_EVENTS) ||
        !readFileSync(fixture.env.QL_FAKE_EVENTS, "utf8").includes("synthetic-ready")
      ) {
        if (Date.now() > readyBy) throw new Error("Native fixture did not initialize its terminal")
        await Bun.sleep(20)
      }
      const host = await connectHost(home, run.id)
      const turnDeadline = Date.now() + 25000
      const generation = run.generation
      const id = run.id
      host.send({ type: "input", data: Buffer.from("\r!turn-now\r") })
      try {
        const acceptedReceipt = () =>
          readRun(home, id)?.runEvents?.some(
            (event) =>
              event.event === "Stop" &&
              event.accepted === true &&
              event.lead &&
              event.generation === generation &&
              event.nativeSession === session &&
              event.turn === "turn-1",
          )
        let observed = false
        while (Date.now() < turnDeadline) {
          if (acceptedReceipt()) {
            observed = true
            break
          }
          await Bun.sleep(20)
        }
        if (!observed)
          throw new Error("No accepted fixture Stop receipt before the restart deadline")
        run = await until((item) => item.canRestart, turnDeadline)
      } finally {
        host.close()
      }
      expect(run.firstPromptAt).toBeTruthy()
      expect(run.nativeSession).toBe(session)
      const stopped = await call(`/api/agent-runs/${run.id}/control`, {
        action: "stop",
        generation: run.generation,
      })
      expect(stopped.status).toBe(200)
      run = await until((item) => item.status === "stopped" && item.canResume)
      expect(run.cleanup?.complete).toBe(true)
      const resumed = await call(`/api/agent-runs/${run.id}/control`, {
        action: "resume",
        generation: run.generation,
        mode: "open",
      })
      run = (await resumed.json()) as RunSummary
      expect(resumed.status, JSON.stringify(run)).toBe(200)
      expect(run.generation).toBe(2)
      expect(run.nativeSession).toBe(session)
      expect(readLaunch(home, run.id).argv).toContain("--session")
    } finally {
      if (run?.status === "running")
        await call(`/api/agent-runs/${run.id}/control`, {
          action: "stop",
          generation: run.generation,
        })
      await server.stop()
      fixture.cleanup()
    }
  })
