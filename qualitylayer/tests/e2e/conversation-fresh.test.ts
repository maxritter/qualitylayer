import { expect, test } from "bun:test"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { writeConfig } from "../../src/core/config.ts"
import { claudeProjectSlug } from "../../src/core/conversation/locate.ts"
import type { RunRecord, RunSummary } from "../../src/core/run/contracts.ts"
import {
  encodeFrame,
  FrameDecoder,
  type HostFrame,
  type ViewerState,
} from "../../src/core/run/protocol.ts"
import {
  connectHost,
  identityState,
  listRuns,
  readLaunch,
  readRun,
  updateRun,
} from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { type Cockpit, startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

async function until(ready: () => boolean, message: string, timeout = 12_000) {
  const deadline = Date.now() + timeout
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error(message)
    await Bun.sleep(10)
  }
}
function attached(server: Cockpit, cookie: string, run: RunSummary, watching = false) {
  const NativeWebSocket = WebSocket as unknown as {
    new (url: string, options: Bun.WebSocketOptions): WebSocket
  }
  const socket = new NativeWebSocket(
    `${server.base.replace("http:", "ws:")}/api/agent-runs/${run.id}/attach`,
    {
      protocols: watching ? ["qualitylayer-watch-v1"] : [],
      headers: { cookie, origin: server.base },
    },
  )
  socket.binaryType = "arraybuffer"
  let viewer: ViewerState | undefined,
    output = ""
  const frames: HostFrame[] = [],
    decoder = new FrameDecoder("host")
  socket.addEventListener("message", (event) => {
    if (typeof event.data === "string") {
      viewer = JSON.parse(event.data)
      return
    }
    for (const value of decoder.push(new Uint8Array(event.data as ArrayBuffer))) {
      const frame = value as HostFrame
      frames.push(frame)
      if (frame.type === "output" || frame.type === "replay-chunk")
        output = (output + new TextDecoder().decode(frame.data)).slice(-16_384)
    }
  })
  return {
    socket,
    frames,
    get viewer() {
      return viewer
    },
    get output() {
      return output
    },
  }
}

test("paired controlling WebSocket starts one verified fresh native binding after real owned Stop; watchers and stale generations cannot", async () => {
  const f = await tmpRepo()
  const ctx = realCtx({ env: f.env, cwd: f.repo })
  await writeConfig(ctx, { perm: "own" })
  const project = join(ctx.home, "projects", "fresh")
  mkdirSync(project, { recursive: true })
  writeFileSync(
    join(project, "project.json"),
    JSON.stringify({ name: "Fresh fixture", paths: [f.repo] }),
  )
  const taskDir = join(f.repo, "docs", "plans", "fresh")
  mkdirSync(taskDir, { recursive: true })
  writeFileSync(
    join(taskDir, "01-plan.md"),
    "---\nlayout: three\nstage: plan\ntype: feature\ntitle: Fresh fixture\n---\n# Fresh fixture\n\n## Summary\n\nA fresh fixture.\n\n## Done means\n\n### 1. Keep this task and its original files.\n\n## Approach\n\nNothing changes.\n",
  )
  f.env.QUALITYLAYER_CLAUDE_BIN = fakePtyAgent(f.root, "claude")
  const server = await startCockpit(f)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0]
  if (!cookie) throw new Error("paired fixture cookie missing")
  let original: RunSummary | undefined
  const sockets: WebSocket[] = []
  let driver: Awaited<ReturnType<typeof connectHost>> | undefined
  try {
    const upload = new FormData()
    const launchBytes = "Original scope and acceptance details."
    upload.append("file", new File([launchBytes], "scope.txt"))
    upload.set(
      "request",
      JSON.stringify({
        agent: "claude-code",
        cwd: f.repo,
        purpose: { kind: "task", task: "fresh~fresh", phase: "planning" },
        idempotencyKey: "fresh-native",
        settings: { model: "sonnet", effort: "high", perm: "bypass", permMode: "bypass" },
        confirmBypass: true,
      }),
    )
    const response = await fetch(`${server.base}/api/agent-runs`, {
      method: "POST",
      headers: { cookie, origin: server.base },
      body: upload,
    })
    expect(response.status, await response.clone().text()).toBe(200)
    original = (await response.json()) as RunSummary
    // A host slower than the reply grace is answered "starting", before its agent process is
    // recorded (a macOS CI runner did that once): the run's record gains the process a moment later.
    const started = original.id
    await until(() => !!readRun(ctx.home, started)?.lead, "fixture run has no agent process")
    const lead = original.lead ?? readRun(ctx.home, started)?.lead,
      nativeSession = original.nativeSession
    if (!nativeSession || !lead) throw new Error("fixture native identity missing")
    const controller = attached(server, cookie, original),
      watcher = attached(server, cookie, original, true)
    sockets.push(controller.socket, watcher.socket)
    await until(
      () => controller.viewer?.canType === true && watcher.viewer?.canType === false,
      "owned viewers not attached",
    )
    driver = await connectHost(ctx.home, original.id)
    driver.send({ type: "input", data: new TextEncoder().encode("yes\r") })
    await until(() => controller.output.includes("READY RUN:"), "fixture trust input not consumed")
    const folder = join(f.home, ".claude", "projects", claudeProjectSlug(f.repo))
    mkdirSync(folder, { recursive: true })
    function nativeRecord(run: RunRecord) {
      if (!run.nativeSession) throw new Error("fixture session missing")
      const text = `${[
        {
          type: "assistant",
          sessionId: run.nativeSession,
          cwd: f.repo,
          effort: "high",
          message: { role: "assistant", model: "claude-sonnet-5-5", content: [] },
        },
        { type: "system", subtype: "turn_duration", sessionId: run.nativeSession, durationMs: 1 },
      ]
        .map((row) => JSON.stringify(row))
        .join("\n")}\n`
      writeFileSync(join(folder, `${run.nativeSession}.jsonl`), text)
      return text
    }
    const history = nativeRecord(original)
    const launchFile = original.launchFiles?.[0]
    if (!launchFile) throw new Error("original launch file missing")
    const sourceReceipt = join(ctx.home, "runs", original.id, "launch-files", "receipt.json")
    const receiptBefore = readFileSync(sourceReceipt, "utf8")
    original = updateRun(ctx.home, original.id, 1, {
      eventSequence: 2,
      lastPrompt: { generation: 1, sequence: 1 },
      runEvents: [
        {
          generation: 1,
          sequence: 2,
          at: new Date().toISOString(),
          nativeSession,
          event: "Stop",
          lead: true,
          accepted: true,
          caller: lead,
        },
      ],
    }) as RunSummary
    const id = original.id,
      frame = { type: "fresh" as const, generation: 1, sequence: 2, request: "1".repeat(32) }
    watcher.socket.send(new Uint8Array(encodeFrame(frame)))
    await until(
      () => watcher.frames.some((row) => row.type === "error" && row.code === "watch_only"),
      "watcher fresh was not refused",
    )
    controller.socket.send(new Uint8Array(encodeFrame({ ...frame, generation: 2 })))
    await until(
      () =>
        controller.frames.some((row) => row.type === "error" && row.code === "stale_generation"),
      "stale fresh was not refused",
    )
    expect(identityState(lead)).toBe("live")
    expect(listRuns(ctx.home)).toHaveLength(1)
    writeFileSync(launchFile.path, "X".repeat(launchBytes.length))
    controller.socket.send(new Uint8Array(encodeFrame(frame)))
    await until(
      () => controller.frames.some((row) => row.type === "fresh-result" && row.status === "failed"),
      "changed original file was not refused",
    )
    const refused = controller.frames.find((row) => row.type === "fresh-result")
    expect(refused).toMatchObject({
      status: "failed",
      message: expect.stringContaining("integrity"),
    })
    expect(identityState(lead)).toBe("live")
    expect(readRun(ctx.home, id)?.status).toBe("running")
    expect(listRuns(ctx.home)).toHaveLength(1)
    writeFileSync(launchFile.path, launchBytes)
    const accepted = { ...frame, request: "2".repeat(32) }
    controller.socket.send(new Uint8Array(encodeFrame(accepted)))
    // The fixture supplies its own native file and SessionStart receipt, without provider calls.
    await until(() => {
      const next = listRuns(ctx.home).find((row) => row.previousRun?.id === id)
      if (!next?.lead || next.status !== "running" || next.startPhase !== "ready") return false
      nativeRecord(next)
      updateRun(ctx.home, next.id, next.generation, {
        eventSequence: 1,
        runEvents: [
          {
            generation: next.generation,
            sequence: 1,
            at: new Date().toISOString(),
            nativeSession: next.nativeSession as string,
            event: "SessionStart",
            lead: true,
            accepted: true,
            caller: next.lead,
          },
        ],
      })
      return true
    }, "new owned fixture failed to reach native binding")
    await until(
      () =>
        controller.frames.some(
          (row) => row.type === "fresh-result" && row.request === accepted.request,
        ),
      "fresh result missing",
    )
    const result = controller.frames.find(
      (row) => row.type === "fresh-result" && row.request === accepted.request,
    )
    expect(result).toMatchObject({
      type: "fresh-result",
      request: accepted.request,
      status: "started",
    })
    if (result?.type !== "fresh-result" || result.status !== "started")
      throw new Error(JSON.stringify(result))
    const next = readRun(ctx.home, result.run)
    expect(next?.nativeSession).not.toBe(nativeSession)
    expect(next?.previousRun).toEqual({ id, generation: 1, nativeSession })
    expect(next?.purpose).toEqual(original.purpose)
    expect(next?.settings).toMatchObject({ perm: "bypass", permMode: "bypass" })
    expect(readLaunch(ctx.home, result.run)?.argv).toContain("bypassPermissions")
    expect(next?.launchFiles?.[0]?.path).not.toBe(launchFile.path)
    expect(readFileSync(next?.launchFiles?.[0]?.path ?? "", "utf8")).toBe(launchBytes)
    expect(readFileSync(launchFile.path, "utf8")).toBe(launchBytes)
    expect(readFileSync(sourceReceipt, "utf8")).toBe(receiptBefore)
    expect(readRun(ctx.home, id)?.cleanup?.complete).toBe(true)
    expect(identityState(lead)).toBe("dead")
    expect(listRuns(ctx.home)).toHaveLength(2)
    expect(readFileSync(join(folder, `${nativeSession}.jsonl`), "utf8")).toBe(history)
  } finally {
    for (const socket of sockets) socket.close()
    driver?.close()
    for (const run of listRuns(ctx.home))
      await server.api(`/api/agent-runs/${run.id}/control`, {
        method: "POST",
        headers: { cookie },
        body: JSON.stringify({ action: "stop", generation: run.generation }),
      })
    await server.stop()
    f.cleanup()
  }
})
