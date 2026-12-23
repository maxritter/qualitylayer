import { expect, test } from "bun:test"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { claudeProjectSlug } from "../../src/core/conversation/locate.ts"
import type { RunSummary } from "../../src/core/run/contracts.ts"
import {
  connectHost,
  identityState,
  readLaunch,
  readRun,
  updateRun,
} from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { NativeSettingsUnknown } from "../../src/ui/native-settings-error.ts"
import { createRunAdapter } from "../../src/ui/runs-api.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

for (const unknown of [false, true])
  test(`paired HTTP native model reconciliation ${unknown ? "requires explicit missing-field confirmation" : "preserves the observed model for an effort-only change"}`, async () => {
    const f = await tmpRepo()
    const ctx = realCtx({ env: f.env, cwd: f.repo })
    const project = join(ctx.home, "projects", "native-model")
    mkdirSync(project, { recursive: true })
    writeFileSync(
      join(project, "project.json"),
      JSON.stringify({ name: "Native model fixture", paths: [f.repo] }),
    )
    f.env.QUALITYLAYER_CLAUDE_BIN = fakePtyAgent(f.root, "claude")
    const server = await startCockpit(f)
    const cookie = (await server.api("/api/session", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0]
    if (!cookie) throw new Error("paired fixture session missing")
    let run: RunSummary | undefined
    let driver: Awaited<ReturnType<typeof connectHost>> | undefined
    try {
      const started = await server.api("/api/agent-runs", {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({
          agent: "claude-code",
          purpose: { kind: "terminal" },
          cwd: f.repo,
          idempotencyKey: `native-settings-${unknown}`,
          settings: { model: "sonnet", effort: "high" },
        }),
      })
      expect(started.status).toBe(200)
      run = (await started.json()) as RunSummary
      if (!run.nativeSession || !run.lead) throw new Error("owned fixture session identity missing")
      const oldLead = run.lead,
        nativeSession = run.nativeSession
      driver = await connectHost(ctx.home, run.id)
      driver.send({ type: "input", data: new TextEncoder().encode("yes\r") })
      await Bun.sleep(50)
      // Fixture-owned native metadata, never a person approval or a provider turn.
      const transcript = join(
        f.home,
        ".claude",
        "projects",
        claudeProjectSlug(f.repo),
        `${nativeSession}.jsonl`,
      )
      mkdirSync(join(f.home, ".claude", "projects", claudeProjectSlug(f.repo)), { recursive: true })
      const rows = [
        {
          type: "assistant",
          sessionId: nativeSession,
          cwd: f.repo,
          timestamp: new Date().toISOString(),
          effort: "high",
          message: {
            role: "assistant",
            model: "claude-opus-5-5",
            content: unknown
              ? []
              : [
                  {
                    type: "tool_use",
                    id: "settings-worker",
                    name: "Agent",
                    input: { description: "fixture helper", run_in_background: true },
                  },
                ],
          },
        },
        ...(unknown
          ? [
              {
                type: "system",
                subtype: "local_command",
                sessionId: nativeSession,
                content:
                  "<command-name>/model</command-name><command-args>dynamic-alias</command-args>",
              },
            ]
          : []),
      ]
      let history = `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`
      writeFileSync(transcript, history)
      await Bun.sleep(50)
      run = updateRun(ctx.home, run.id, run.generation, {
        eventSequence: 10,
        lastPrompt: { generation: 1, sequence: 9, turn: "fixture" },
        runEvents: [
          {
            generation: 1,
            sequence: 10,
            at: new Date().toISOString(),
            nativeSession,
            event: unknown ? "Stop" : "PreToolUse",
            caller: oldLead,
            lead: true,
            accepted: true,
            turn: "fixture",
          },
        ],
      }) as RunSummary
      const refusals: Array<{ status: number; body: unknown }> = []
      const adapter = createRunAdapter(async (path, init) => {
        const response = await server.api(String(path), {
          ...init,
          headers: { ...(init?.headers as Record<string, string>), cookie },
        })
        if (!response.ok)
          refusals.push({ status: response.status, body: await response.clone().json() })
        return response
      })
      if (unknown) {
        await expect(
          adapter.control(run.id, {
            action: "restart",
            generation: 1,
            settings: { effort: "low" },
          }),
        ).rejects.toBeInstanceOf(NativeSettingsUnknown)
        expect(refusals).toHaveLength(1)
        expect(refusals[0]).toMatchObject({
          status: 409,
          body: { code: "native_settings_unknown", fields: ["model"] },
        })
        expect(readRun(ctx.home, run.id)?.generation).toBe(1)
        expect(readRun(ctx.home, run.id)?.status).toBe("running")
        expect(identityState(oldLead)).toBe("live")
      }
      let next: Awaited<ReturnType<typeof adapter.control>>
      if (unknown)
        next = await adapter.control(run.id, {
          action: "restart",
          generation: 1,
          settings: { model: "claude-opus-5-5", effort: "low" },
        })
      else {
        const queued = await adapter.control(run.id, {
          action: "configure",
          generation: 1,
          settings: { effort: "low" },
        })
        expect(queued?.generation).toBe(1)
        expect(readRun(ctx.home, run.id)?.pendingSettings?.settings).toMatchObject({
          effort: "low",
        })
        expect(identityState(oldLead)).toBe("live")
        // Mid-turn the request is kept and says what it waits for, so the App never shows it as ignored.
        expect(queued?.pendingSettings?.waiting).toBe("turn")
        // A session the App can change is not listed as locked.
        expect(
          (await adapter.list()).find((item) => item.id === run?.id)?.settingsLocked,
        ).toBeUndefined()
        updateRun(ctx.home, run.id, 1, (current) => ({
          ...current,
          runEvents: current.runEvents?.map((row) => ({ ...row, event: "Stop", accepted: true })),
        }))
        // The turn ended with the helper still running: a restart would end it, so the request waits for it.
        const waitingBy = Date.now() + 20_000
        while (
          readRun(ctx.home, run.id)?.pendingSettings?.waiting !== "subagents" &&
          Date.now() < waitingBy
        )
          await Bun.sleep(25)
        expect(readRun(ctx.home, run.id)?.pendingSettings?.waiting).toBe("subagents")
        expect(
          (await adapter.list()).find((item) => item.id === run?.id)?.pendingSettings?.waiting,
        ).toBe("subagents")
        expect((await adapter.list()).find((item) => item.id === run?.id)?.generation).toBe(1)
        history += `${JSON.stringify({ type: "user", sessionId: nativeSession, timestamp: new Date().toISOString(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: "settings-worker", content: "fixture done" }] } })}\n`
        writeFileSync(transcript, history)
        updateRun(ctx.home, run.id, 1, (current) => ({
          eventSequence: 11,
          runEvents: current.runEvents?.map((row) => ({
            ...row,
            sequence: 11,
            at: new Date().toISOString(),
          })),
        }))
        const appliedBy = Date.now() + 20_000
        while (readRun(ctx.home, run.id)?.generation === 1 && Date.now() < appliedBy)
          await Bun.sleep(25)
        expect(readRun(ctx.home, run.id)?.generation).toBe(2)
        next = (await adapter.list()).find((item) => item.id === run?.id)
      }
      expect(next?.generation).toBe(2)
      expect(next?.nativeSession).toBe(nativeSession)
      expect(next?.settings).toMatchObject({ model: "claude-opus-5-5", effort: "low" })
      expect(next?.pendingSettings).toBeUndefined()
      expect(identityState(oldLead)).toBe("dead")
      // The new generation is recorded first; its launch record follows when the session restarts.
      const launchedBy = Date.now() + 20_000
      while (!readLaunch(ctx.home, run.id).argv.includes("--resume") && Date.now() < launchedBy)
        await Bun.sleep(25)
      const launch = readLaunch(ctx.home, run.id)
      expect(launch.argv).toContain("--resume")
      expect(launch.argv).toContain(nativeSession)
      expect(launch.argv).toContain("claude-opus-5-5")
      expect(launch.argv).not.toContain("sonnet")
      expect(readFileSync(transcript, "utf8")).toBe(history)
    } finally {
      driver?.close()
      if (run) {
        const current = readRun(ctx.home, run.id)
        if (current)
          await server.api(`/api/agent-runs/${run.id}/control`, {
            method: "POST",
            headers: { cookie },
            body: JSON.stringify({ action: "stop", generation: current.generation }),
          })
      }
      await server.stop()
      f.cleanup()
    }
  }, 30_000)
