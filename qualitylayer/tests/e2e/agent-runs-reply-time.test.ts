// Approve & start answers once the run and its host are recorded, not after the host has answered:
// a host that is slow to answer (an agent that starts slowly on a busy machine) must not hold the
// reply. The run's status carries the rest ("starting", then "running"). The same start also
// takes its permission from Settings when the card names none. Fixture agent, temporary home.

import { expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { validateDoc } from "../../src/core/docs/validate.ts"
import { gateRevision } from "../../src/core/gate/revision.ts"
import type { RunSummary } from "../../src/core/run/contracts.ts"
import { listRuns, readRun } from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"
import { locate } from "../../src/server/api.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { holdProcess, releaseProcess } from "../helpers/holdProcess.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import { budget } from "../helpers/windowsBudget.ts"

test("the start of an approved Plan is answered while its host cannot answer, and follows the Settings permission", async () => {
  const fixture = await tmpRepo()
  const home = fixture.env.QUALITYLAYER_HOME as string
  const project = join(home, "projects", "synthetic-project")
  mkdirSync(project, { recursive: true })
  writeFileSync(
    join(project, "project.json"),
    JSON.stringify({ name: "Synthetic", paths: [fixture.repo] }),
  )
  fixture.env.SHELL = "/bin/sh"
  fixture.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(fixture.root)
  fixture.env.QL_FAKE_EVENTS = join(fixture.root, "events.jsonl")
  const dir = join(fixture.repo, "docs", "plans", "reply-time")
  mkdirSync(join(dir, "agents"), { recursive: true })
  writeFileSync(
    join(dir, "01-plan.md"),
    replaceBody(
      "---\nlayout: three\nstage: plan\ntype: feature\ntitle: Reply time\niterations: {}\n---\n",
      TASK_PLAN,
    ),
  )
  writeFileSync(join(dir, "agents/01-plan.md"), TASK_PLAN_AGENTS)
  const taskId = "synthetic-project~reply-time"
  const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
  const found = await locate(ctx, taskId)
  if (!found.ok) throw new Error(found.error.message)
  const task = found.data.task
  mkdirSync(task.runtimeDir, { recursive: true })
  writeFileSync(
    join(task.runtimeDir, "gate.json"),
    JSON.stringify({
      id: "reply-time-plan",
      target: "01-plan.md",
      opened: Date.now(),
      decision: "pending",
      revision: await gateRevision(ctx, task, "01-plan.md"),
    }),
  )
  const server = await startCockpit(fixture)
  const cookie = (await server.api("/api/session", { method: "POST" })).headers
    .get("set-cookie")
    ?.split(";")[0] as string
  const send = (path: string, value: unknown, method = "POST") =>
    server.api(path, { method, headers: { cookie }, body: JSON.stringify(value) })
  let hostPid: number | undefined
  let builder: RunSummary | undefined
  try {
    for (const doc of ["01-plan.md", "agents/01-plan.md"])
      expect(await validateDoc(ctx, task.dir, doc, { runtimeDir: task.runtimeDir })).toMatchObject({
        ok: true,
        data: { valid: true },
      })
    expect((await send("/api/config", { perm: "fewer" }, "PUT")).status).toBe(200)
    expect((await send(`/api/tasks/${taskId}/gate`, { decision: "approved" })).status).toBe(200)
    const key = "reply-time-builder"
    const began = Date.now()
    const started = send("/api/agent-runs", {
      agent: "codex",
      purpose: { kind: "task", task: taskId },
      cwd: fixture.repo,
      works: "checkout",
      idempotencyKey: key,
    })
    // Hold the host the moment it exists: it cannot answer the server until it is let go.
    for (;;) {
      const run = listRuns(home).find((candidate) => candidate.idempotencyKey === key)
      if (run?.host) {
        hostPid = run.host.pid
        holdProcess(hostPid)
        break
      }
      if (Date.now() - began > 5000) throw new Error("the run's host never appeared")
      await Bun.sleep(1)
    }
    const reply = await started
    // The host is held, so it cannot answer: the reply still arrives, with the run recorded.
    expect(reply.status).toBe(200)
    builder = (await reply.json()) as RunSummary
    expect(["starting", "running"]).toContain(builder.status)
    // Settings' level reached the launch although the card named none.
    expect(builder.settings?.perm).toBe("fewer")
    releaseProcess(hostPid)
    hostPid = undefined
    // The rest of the start finishes after the reply and the run's state says so.
    const deadline = Date.now() + budget(8000)
    while (readRun(home, builder.id)?.startPhase !== "ready" && Date.now() < deadline)
      await Bun.sleep(25)
    expect(readRun(home, builder.id)).toMatchObject({ status: "running", startPhase: "ready" })
  } finally {
    if (hostPid !== undefined) releaseProcess(hostPid)
    if (builder)
      await send(`/api/agent-runs/${builder.id}/control`, {
        action: "stop",
        generation: builder.generation,
      })
    await server.stop()
    fixture.cleanup()
  }
})
