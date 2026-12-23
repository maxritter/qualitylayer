import { expect, test } from "bun:test"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { validateDoc } from "../../src/core/docs/validate.ts"
import { gateRevision } from "../../src/core/gate/revision.ts"
import type { RunSummary } from "../../src/core/run/contracts.ts"
import { acquireRunLeases } from "../../src/core/run/lease.ts"
import { createRun, listRuns, readLaunch, readRun, updateRun } from "../../src/core/run/registry.ts"
import { readEvents } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { locate } from "../../src/server/api.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

for (const [plannerState, handover] of [
  ["running", "manual"],
  ["stopped", "manual"],
  ["stopped", "fresh"],
] as const)
  test(`an approved Plan starts one fresh builder with a ${plannerState} planner (${handover})`, async () => {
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
    const dir = join(fixture.repo, "docs", "plans", "approved-handoff")
    mkdirSync(join(dir, "agents"), { recursive: true })
    const plan = join(dir, "01-plan.md")
    writeFileSync(
      plan,
      replaceBody(
        "---\nlayout: three\nstage: plan\ntype: feature\ntitle: Approved handoff\niterations: {}\n---\n",
        TASK_PLAN,
      ),
    )
    writeFileSync(join(dir, "agents/01-plan.md"), TASK_PLAN_AGENTS)
    const taskId = "synthetic-project~approved-handoff"
    const ctx = realCtx({ env: fixture.env, cwd: fixture.repo })
    const found = await locate(ctx, taskId)
    if (!found.ok) throw new Error(found.error.message)
    const task = found.data.task
    mkdirSync(task.runtimeDir, { recursive: true })
    const gatePath = join(task.runtimeDir, "gate.json")
    writeFileSync(
      gatePath,
      JSON.stringify({
        id: "immediate-plan",
        target: "01-plan.md",
        opened: Date.now(),
        decision: "pending",
        revision: await gateRevision(ctx, task, "01-plan.md"),
      }),
    )
    const planner = createRun(home, {
      agent: "codex",
      purpose: { kind: "new-task", request: "Plan the synthetic change" },
      cwd: fixture.repo,
      idempotencyKey: `planner-${plannerState}`,
    })
    const bound = updateRun(home, planner.id, planner.generation, {
      task: taskId,
      status: plannerState,
    })
    await acquireRunLeases(ctx, bound, { checkout: fixture.repo, task: taskId })
    const server = await startCockpit(fixture)
    const cookie = (await server.api("/api/session", { method: "POST" })).headers
      .get("set-cookie")
      ?.split(";")[0] as string
    const call = (path: string, value: unknown) =>
      server.api(path, { method: "POST", headers: { cookie }, body: JSON.stringify(value) })
    const request = {
      agent: "codex",
      purpose: { kind: "task", task: taskId },
      cwd: fixture.repo,
      works: "checkout",
      idempotencyKey: `builder-${plannerState}`,
    }
    let builder: Pick<RunSummary, "id" | "generation" | "intent"> | undefined
    let shell: RunSummary | undefined
    try {
      for (const doc of ["01-plan.md", "agents/01-plan.md"])
        expect(
          await validateDoc(ctx, task.dir, doc, { runtimeDir: task.runtimeDir }),
        ).toMatchObject({
          ok: true,
          data: { valid: true },
        })
      expect((await call("/api/agent-runs", request)).status).toBe(409)
      expect(listRuns(home)).toHaveLength(1)
      if (handover === "fresh") {
        const response = await call("/api/agent-runs", {
          agent: "other",
          purpose: { kind: "terminal", shell: true, context: { kind: "task", task: taskId } },
          idempotencyKey: "plain-shell",
        })
        expect(response.status).toBe(200)
        shell = (await response.json()) as RunSummary
      }
      const approval = await call(`/api/tasks/${taskId}/gate`, {
        decision: "approved",
        handover,
      })
      const body = (await approval.json()) as {
        wake?: { mode?: string; status: string; runId?: string }
      }
      expect({ status: approval.status, body }).toMatchObject({
        status: 200,
        body: { decision: "approved" },
      })
      expect(readFileSync(plan, "utf8")).toContain("stage: implement")
      if (shell) {
        expect(body.wake).toMatchObject({ status: "delivered", mode: "fresh" })
        const launched = listRuns(home).find((r) => r.id === body.wake?.runId)
        if (!launched) throw new Error("Approval did not launch the fresh session")
        builder = launched
        expect(readRun(home, shell.id)).toMatchObject({ status: "running", purpose: shell.purpose })
      } else {
        const started = await call("/api/agent-runs", request)
        expect({
          status: started.status,
          error: started.ok ? "" : await started.clone().text(),
        }).toEqual({ status: 200, error: "" })
        builder = (await started.json()) as RunSummary
      }
      expect(readLaunch(home, builder.id).argv.at(-1)).toBe(
        "Using QualityLayer, implement the approved plan for task approved-handoff",
      )
      expect(builder.intent).toMatchObject({ driver: "hook", target: "human-review" })
      expect(readFileSync(plan, "utf8")).toContain("stage: implement")
      expect(JSON.parse(readFileSync(gatePath, "utf8"))).toMatchObject({
        decision: "approved",
        settled: true,
      })
      if (!shell) {
        const repeated = await call("/api/agent-runs", request)
        expect(repeated.status).toBe(200)
        expect(((await repeated.json()) as RunSummary).id).toBe(builder.id)
      }
      const duplicate = await call("/api/agent-runs", {
        ...request,
        idempotencyKey: "another-builder",
      })
      expect(duplicate.status).toBe(409)
      expect(await duplicate.text()).toContain("holds this task")
      expect(
        listRuns(home).filter((run) => run.purpose.kind === "task" && run.status === "running"),
      ).toHaveLength(1)
      expect(readRun(home, planner.id)?.status).toBe(plannerState)
      expect(
        (await readEvents(ctx, task)).filter((event) => event.event === "gate_approved"),
      ).toHaveLength(1)
    } finally {
      if (builder)
        await call(`/api/agent-runs/${builder.id}/control`, {
          action: "stop",
          generation: builder.generation,
        })
      if (shell)
        await call(`/api/agent-runs/${shell.id}/control`, {
          action: "stop",
          generation: shell.generation,
        })
      await server.stop()
      fixture.cleanup()
    }
  })
