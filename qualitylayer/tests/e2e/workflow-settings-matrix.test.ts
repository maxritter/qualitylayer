// End-to-end verification of QualityLayer workflow settings across real CLI commands and the
// live Cockpit API: approval cadences (two-gates, verify-only, autonomous), question/approval
// surfaces (app, terminal, mixed), second-opinion review locks/auto-approval, and ```artifact
// fence capture + reviewer shot discovery.

import { describe, expect, test } from "bun:test"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { writeRun } from "../../src/core/review/cross-runs.ts"
import { mockupShots } from "../../src/core/review/mockup-shots.ts"
import { resolveTask } from "../../src/core/task/store-resolve.ts"
import { realCtx } from "../../src/ctx.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { writePlanBody } from "../helpers/scriptedAgent.ts"
import { TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

async function writeConfig(
  home: string,
  patch: {
    gateMode?: "two-gates" | "verify-only" | "autonomous"
    answers?: "app" | "terminal"
    approvals?: "app" | "terminal"
    secondOpinion?: boolean
  },
) {
  const dir = join(home, ".qualitylayer")
  await mkdir(dir, { recursive: true })
  const cfg = {
    gateMode: patch.gateMode ?? "two-gates",
    answers: patch.answers ?? "app",
    approvals: patch.approvals ?? "app",
    secondOpinion: { enabled: patch.secondOpinion ?? false },
  }
  await writeFile(join(dir, "config.json"), `${JSON.stringify(cfg, null, 2)}\n`)
}

async function seedPlanTask(
  f: Awaited<ReturnType<typeof tmpRepo>>,
  title: string,
  opts: { withArtifactFence?: boolean } = {},
) {
  const started = await f.run(["task", "start", title, "--json"])
  expect(started.code).toBe(0)
  const data = started.json as { task: string }
  const slug = data.task
  const dir = join(f.repo, "docs", "plans", slug)
  let planBody = TASK_PLAN
  if (opts.withArtifactFence) {
    const artDir = join(dir, "artifacts")
    await mkdir(artDir, { recursive: true })
    await writeFile(
      join(artDir, "demo-preview.html"),
      "<!doctype html><html><head><title>Demo Preview</title></head><body><h1>Demo</h1></body></html>",
    )
    planBody = `${TASK_PLAN}\n\n## Interface\n\n### Demo Preview\n\n\`\`\`artifact\nartifacts/demo-preview.html\n\`\`\`\n`
  }
  await writePlanBody(f.repo, slug, planBody, TASK_PLAN_AGENTS)
  const ctx = realCtx({ env: f.env, cwd: f.repo })
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const loaded = await resolveTask(ctx, repo.data, slug)
  if (!loaded) throw new Error(`task not found: ${slug}`)
  return { task: slug, dir, ctx, record: loaded }
}

describe("Workflow settings real E2E matrix", () => {
  test("autonomous + terminal: honors terminal settings, auto-approves Plan straight to build start with zero contradictory handoff, and exposes effective gateMode in Cockpit API", async () => {
    const f = await tmpRepo()
    try {
      await writeConfig(f.home, {
        gateMode: "autonomous",
        answers: "terminal",
        approvals: "terminal",
        secondOpinion: false,
      })
      const started = await seedPlanTask(f, "Autonomous terminal task", { withArtifactFence: true })

      // 1. Verify ```artifact fence discovery in mockupShots + plan draft.
      const drafted = await f.run(["plan", "draft", "--json"])
      expect(drafted.code).toBe(0)

      const shots = await mockupShots(started.ctx, started.record)
      expect(shots.some((s) => s.artifact === "demo-preview")).toBe(true)

      // 2. gate open plan under autonomous mode: autoApproved:true, then:"qualitylayer build start",
      //    NO presentation.planHandoff, NO chat_review.
      const opened = await f.run(["gate", "open", "plan", "--json"])
      expect(opened.code).toBe(0)
      const payload = opened.json as Record<string, unknown>
      expect(payload.autoApproved).toBe(true)
      expect(payload.gateMode).toBe("autonomous")
      expect(payload.then_do).toBe("qualitylayer build start")
      expect(payload.presentation).toBeUndefined()
      expect(payload.chat_review).toEqual([])
      expect(String(payload.message)).toContain("qualitylayer build start")

      // 3. Cockpit API returns the cadence the task started with: "autonomous".
      const server = await startCockpit(f)
      try {
        const list = (await server.json("/api/tasks")) as {
          tasks: Array<{ slug: string; gateMode?: string; answers?: string; approvals?: string }>
        }
        const item = list.tasks.find((t) => t.slug === started.task)
        expect(item?.gateMode).toBe("autonomous")
        expect(item?.answers).toBe("terminal")
        expect(item?.approvals).toBe("terminal")
      } finally {
        await server.stop()
      }
    } finally {
      await f.cleanup()
    }
  })

  test("verify-only + app: waits without emitting chat_review while review runs, then auto-approves into build start once findings are answered", async () => {
    const f = await tmpRepo()
    try {
      await writeConfig(f.home, {
        gateMode: "verify-only",
        answers: "app",
        approvals: "app",
        secondOpinion: false,
      })
      const started = await seedPlanTask(f, "Verify-only review gating")

      // Simulate a running background second-opinion review record.
      await writeRun(started.ctx, started.record, {
        point: "plan",
        by: "claude-code",
        name: "Claude Code",
        model: "opus",
        state: "running",
        started: Date.now(),
        pid: process.pid,
      })

      // While review is running: no auto-approve, no chat_review, no presentation.planHandoff!
      const whileRunning = await f.run(["gate", "open", "plan", "--json"])
      expect(whileRunning.code).toBe(0)
      const p1 = whileRunning.json as Record<string, unknown>
      expect(p1.autoApproved).toBeUndefined()
      expect(p1.chat_review).toEqual([])
      expect(p1.presentation).toBeUndefined()

      // Now finish the review cleanly with an answered finding.
      const reviewsDir = join(started.dir, "reviews")
      await mkdir(reviewsDir, { recursive: true })
      await writeFile(
        join(reviewsDir, "plan.md"),
        "# Plan review by Claude Code (opus)\n\n## Findings\n\n1. Check timeout handling.\n\nAnswer: Taken · Added 5s timeout.\n",
      )
      await writeRun(started.ctx, started.record, {
        point: "plan",
        by: "claude-code",
        name: "Claude Code",
        model: "opus",
        state: "done",
        started: Date.now() - 5000,
        ended: Date.now(),
        findings: 1,
      })

      // Re-open: auto-approves directly into Implement!
      const afterFold = await f.run(["gate", "open", "plan", "--json"])
      expect(afterFold.code).toBe(0)
      const p2 = afterFold.json as Record<string, unknown>
      expect(p2.autoApproved).toBe(true)
      expect(p2.gateMode).toBe("verify-only")
      expect(p2.then_do).toBe("qualitylayer build start")
      expect(p2.presentation).toBeUndefined()
    } finally {
      await f.cleanup()
    }
  })

  test("two-gates + terminal: blocks chat_review while review has unanswered findings, then emits chat_review once answered", async () => {
    const f = await tmpRepo()
    try {
      await writeConfig(f.home, {
        gateMode: "two-gates",
        answers: "terminal",
        approvals: "terminal",
        secondOpinion: false,
      })
      const started = await seedPlanTask(f, "Two-gates terminal review")

      const reviewsDir = join(started.dir, "reviews")
      await mkdir(reviewsDir, { recursive: true })
      await writeFile(
        join(reviewsDir, "plan.md"),
        "# Plan review by Claude Code (opus)\n\n## Findings\n\n1. Clarify fallback behavior.\n",
      )
      await writeRun(started.ctx, started.record, {
        point: "plan",
        by: "claude-code",
        name: "Claude Code",
        model: "opus",
        state: "done",
        started: Date.now() - 5000,
        ended: Date.now(),
        findings: 1,
      })

      // With unanswered finding: NO chat_review asking the person to approve!
      const pendingRes = await f.run(["gate", "open", "plan", "--json"])
      expect(pendingRes.code).toBe(0)
      const pPending = pendingRes.json as Record<string, unknown>
      expect(pPending.autoApproved).toBeUndefined()
      expect(pPending.chat_review).toEqual([])
      expect(pPending.your_turn).toBeUndefined()
      expect(String(pPending.message)).toContain("reviews/plan.md")

      // Answer the finding -> now chat_review opens cleanly for human approval!
      await writeFile(
        join(reviewsDir, "plan.md"),
        "# Plan review by Claude Code (opus)\n\n## Findings\n\n1. Clarify fallback behavior.\n\nAnswer: Taken · Documented fallback.\n",
      )
      const readyRes = await f.run(["gate", "open", "plan", "--json"])
      expect(readyRes.code).toBe(0)
      const pReady = readyRes.json as Record<string, unknown>
      expect(pReady.autoApproved).toBeUndefined()
      expect(Array.isArray(pReady.chat_review)).toBe(true)
      expect((pReady.chat_review as unknown[]).length).toBeGreaterThan(0)
      expect(typeof pReady.your_turn).toBe("string")
    } finally {
      await f.cleanup()
    }
  })

  test("mixed surfaces (answers=terminal, approvals=app): task start preserves both sides independently", async () => {
    const f = await tmpRepo()
    try {
      await writeConfig(f.home, {
        gateMode: "two-gates",
        answers: "terminal",
        approvals: "app",
        secondOpinion: false,
      })
      const started = await seedPlanTask(f, "Mixed surface task")
      const server = await startCockpit(f)
      try {
        const list = (await server.json("/api/tasks")) as {
          tasks: Array<{ slug: string; gateMode?: string; answers?: string; approvals?: string }>
        }
        const item = list.tasks.find((t) => t.slug === started.task)
        expect(item?.gateMode).toBe("two-gates")
        expect(item?.answers).toBe("terminal")
        expect(item?.approvals).toBe("app")
      } finally {
        await server.stop()
      }
    } finally {
      await f.cleanup()
    }
  })

  test("PUT /api/config live settings transitions: switching cadence & surfaces propagates to new tasks and task summary immediately", async () => {
    const f = await tmpRepo()
    try {
      await writeConfig(f.home, {
        gateMode: "two-gates",
        answers: "app",
        approvals: "app",
        secondOpinion: false,
      })
      const server = await startCockpit(f)
      try {
        // Flip Settings via live PUT /api/config to verify-only + terminal answers + app approvals
        const res1 = await server.api("/api/config", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            gateMode: "verify-only",
            answers: "terminal",
            approvals: "app",
          }),
        })
        expect(res1.status).toBe(200)
        const saved1 = (await res1.json()) as {
          config: { gateMode: string; answers: string; approvals: string }
        }
        expect(saved1.config.gateMode).toBe("verify-only")
        expect(saved1.config.answers).toBe("terminal")
        expect(saved1.config.approvals).toBe("app")

        // Start a task and verify it inherits every live setting cleanly
        const t1 = await seedPlanTask(f, "Live settings task 1")
        const list1 = (await server.json("/api/tasks")) as {
          tasks: Array<{ slug: string; gateMode?: string; answers?: string; approvals?: string }>
        }
        const row1 = list1.tasks.find((t) => t.slug === t1.task)
        expect(row1?.gateMode).toBe("verify-only")
        expect(row1?.answers).toBe("terminal")
        expect(row1?.approvals).toBe("app")

        // Flip Settings to autonomous + terminal approvals; the open task keeps the cadence it started with
        const res2 = await server.api("/api/config", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ gateMode: "autonomous", approvals: "terminal" }),
        })
        expect(res2.status).toBe(200)

        const list2 = (await server.json("/api/tasks")) as {
          tasks: Array<{ slug: string; gateMode?: string }>
        }
        expect(list2.tasks.find((t) => t.slug === t1.task)?.gateMode).toBe("verify-only")

        // Auto-approving t1 succeeds cleanly under its own verify-only cadence
        const opened = await f.run(["gate", "open", "plan", "--json"])
        expect(opened.code).toBe(0)
        const payload = opened.json as Record<string, unknown>
        expect(payload.autoApproved).toBe(true)
        expect(payload.gateMode).toBe("verify-only")
        expect(payload.then_do).toBe("qualitylayer build start")
        expect(payload.presentation).toBeUndefined()
      } finally {
        await server.stop()
      }
    } finally {
      await f.cleanup()
    }
  })

  test("task start --gates: the reply's Plan template carries the task's own gate mode, as the written Plan does", async () => {
    const f = await tmpRepo()
    try {
      await writeConfig(f.home, {
        gateMode: "autonomous",
        answers: "terminal",
        approvals: "terminal",
      })
      // A script start and an agent session's start take different paths to the same Plan file.
      for (const [title, env] of [
        ["Script start keeps two gates", {}],
        [
          "Agent start keeps two gates",
          { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "gate-template" },
        ],
      ] as const) {
        const started = await f.run(["task", "start", title, "--gates", "two-gates", "--json"], {
          env,
        })
        expect(started.code).toBe(0)
        const reply = started.json as { task: string; template?: string }
        const written = await Bun.file(
          join(f.repo, "docs", "plans", reply.task, "01-plan.md"),
        ).text()
        expect(written).toContain("gate_mode: two-gates")
        expect(reply.template).toContain("gate_mode: two-gates")
        expect(reply.template).not.toContain("gate_mode: autonomous")
      }
    } finally {
      await f.cleanup()
    }
  })

  test("per-task --gates override takes precedence over global Settings gateMode", async () => {
    const f = await tmpRepo()
    try {
      await writeConfig(f.home, {
        gateMode: "two-gates",
        answers: "terminal",
        approvals: "terminal",
        secondOpinion: false,
      })
      const started = await f.run([
        "task",
        "start",
        "Override autonomous task",
        "--gates",
        "autonomous",
        "--json",
      ])
      expect(started.code).toBe(0)
      const slug = (started.json as { task: string }).task
      await writePlanBody(f.repo, slug, TASK_PLAN, TASK_PLAN_AGENTS)

      const opened = await f.run(["gate", "open", "plan", "--json"])
      expect(opened.code).toBe(0)
      const payload = opened.json as Record<string, unknown>
      expect(payload.autoApproved).toBe(true)
      expect(payload.gateMode).toBe("autonomous")
      expect(payload.then_do).toBe("qualitylayer build start")
      expect(payload.presentation).toBeUndefined()
    } finally {
      await f.cleanup()
    }
  })
})
