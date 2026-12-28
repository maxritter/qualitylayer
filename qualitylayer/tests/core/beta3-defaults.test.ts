import { describe, expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { statusCmd } from "../../src/cli/commands/status.ts"
import { verifyCmd } from "../../src/cli/commands/verify.ts"
import { configPath, readConfig, writeConfig } from "../../src/core/config.ts"
import {
  CURRENT_DEFAULTS_VERSION,
  DEFAULT_CONFIG,
  designReviewOf,
  independentReviewModeOf,
  recommendedBuild,
  recommendedPlanning,
  secondOpinionModeOf,
  securityScansModeOf,
} from "../../src/core/config-values.ts"
import { open, readGate, record } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { writeRun } from "../../src/core/review/cross-runs.ts"
import { createTask, loadTask, readmePath } from "../../src/core/task/store.ts"
import { independentReviewDue } from "../../src/core/task-flow.ts"
import { runDeterministicVerify } from "../../src/core/verify-deterministic.ts"
import { realCtx } from "../../src/ctx.ts"
import { postGate } from "../../src/server/api-gates.ts"
import { parseStatusReport } from "../../src/workflow/mod/qualitylayer/hooks/status.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { keepRequest, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

describe("15.0.0-beta.3 defaults and fixes", () => {
  test("unified Off | Auto | Always defaults: Independent review & Security scans Auto, Design & Second opinion Off, effort High/Medium", async () => {
    expect(DEFAULT_CONFIG.defaultsVersion).toBe(CURRENT_DEFAULTS_VERSION)
    expect(DEFAULT_CONFIG.independentReview).toEqual({ enabled: true, mode: "auto" })
    expect(DEFAULT_CONFIG.designReview).toBe("off")
    expect(DEFAULT_CONFIG.secondOpinion.enabled).toBe(false)
    expect(DEFAULT_CONFIG.securityScans).toEqual({
      enabled: true,
      mode: "auto",
      advisories: "online",
    })
    expect(independentReviewModeOf(DEFAULT_CONFIG)).toBe("auto")
    expect(securityScansModeOf(DEFAULT_CONFIG)).toBe("auto")
    expect(designReviewOf(DEFAULT_CONFIG.designReview)).toBe("off")
    expect(designReviewOf("designs")).toBe("always")
    expect(secondOpinionModeOf(DEFAULT_CONFIG)).toBe("off")
    expect(recommendedPlanning("claude-code").effort).toBe("high")
    expect(recommendedBuild("claude-code").effort).toBe("medium")
    expect(recommendedBuild("codex").effort).toBe("medium")

    const { ctx } = memCtx()
    const fresh = await readConfig(ctx)
    expect(fresh.defaultsVersion).toBe(CURRENT_DEFAULTS_VERSION)
    expect(fresh.independentReview).toEqual({ enabled: true, mode: "auto" })
    expect(fresh.designReview).toBe("off")
    expect(fresh.secondOpinion.enabled).toBe(false)
    expect(fresh.securityScans).toEqual({ enabled: true, mode: "auto", advisories: "online" })
  })

  test("Antigravity defaults use Gemini 4 Neon for Plan/Implement/Helpers/Second opinion and Claude Opus 5.5 for reviews", () => {
    expect(recommendedPlanning("antigravity").model).toBe("gemini-4-neon-high")
    expect(recommendedBuild("antigravity").orchestrator).toBe("gemini-4-neon-high")
    expect(recommendedBuild("antigravity").builder).toBe("gemini-4-neon-medium")
    expect(DEFAULT_CONFIG.models.antigravity).toEqual({
      helpers: "gemini-4-neon-medium",
      judge: "claude-opus-5-5-high",
      design: "claude-opus-5-5-high",
    })
    expect(DEFAULT_CONFIG.secondOpinion.models.antigravity).toBe("gemini-4-neon-high")
  })

  test("one-time V15 → V16 migration upgrades deprecated Antigravity defaults while preserving V15 toggles and custom models", async () => {
    const { ctx } = memCtx()
    await ctx.fs.mkdir(ctx.home)
    await ctx.fs.writeFile(
      configPath(ctx),
      JSON.stringify({
        defaultsVersion: 15,
        designReview: "always",
        independentReview: { enabled: false, mode: "off" },
        models: {
          antigravity: {
            helpers: "gemini-3.8-flash-high",
            judge: "claude-opus-4-6-thinking",
            design: "claude-sonnet-4-6",
          },
        },
        secondOpinion: {
          enabled: true,
          models: { antigravity: "gemini-3.8-flash-high" },
          reviewers: {
            "claude-code": { agent: "antigravity", model: "gemini-3.8-flash-high" },
          },
        },
        planning: {
          defaults: {
            antigravity: { model: "claude-opus-4-6-thinking" },
          },
        },
        implement: {
          defaults: {
            "claude-code": { effort: "high" },
            antigravity: {
              orchestrator: "claude-opus-4-6-thinking",
              builder: "claude-sonnet-4-6",
            },
          },
        },
      }),
    )

    const migrated = await readConfig(ctx)
    expect(migrated.defaultsVersion).toBe(CURRENT_DEFAULTS_VERSION)
    // V15 user toggles are preserved (migrateV14ToV15 must NOT re-run for defaultsVersion: 15).
    expect(migrated.designReview).toBe("always")
    expect(migrated.independentReview).toEqual({ enabled: false, mode: "off" })
    expect(migrated.secondOpinion.enabled).toBe(true)
    expect(migrated.implement.defaults["claude-code"].effort).toBe("high")
    // Deprecated Antigravity models are upgraded cleanly.
    expect(migrated.models.antigravity).toEqual({
      helpers: "gemini-4-neon-medium",
      judge: "claude-opus-5-5-high",
      design: "claude-opus-5-5-high",
    })
    expect(migrated.secondOpinion.models.antigravity).toBe("gemini-4-neon-high")
    expect(migrated.secondOpinion.reviewers["claude-code"]).toEqual({
      agent: "antigravity",
      model: "",
    })
    expect(migrated.planning.defaults.antigravity.model).toBe("gemini-4-neon-high")
    expect(migrated.implement.defaults.antigravity.orchestrator).toBe("gemini-4-neon-high")
    expect(migrated.implement.defaults.antigravity.builder).toBe("gemini-4-neon-medium")

    // User-customized current Antigravity model IDs are preserved across migration.
    const { ctx: customCtx } = memCtx()
    await customCtx.fs.mkdir(customCtx.home)
    await customCtx.fs.writeFile(
      configPath(customCtx),
      JSON.stringify({
        defaultsVersion: 15,
        models: {
          antigravity: {
            helpers: "gemini-4-hydrogen-medium",
            judge: "claude-sonnet-5-5-medium",
            design: "claude-opus-4-6-thinking",
          },
        },
        planning: { defaults: { antigravity: { model: "claude-sonnet-5-5-medium" } } },
        implement: {
          defaults: {
            antigravity: {
              orchestrator: "claude-opus-5-5-high",
              builder: "gemini-4-hydrogen-medium",
            },
          },
        },
      }),
    )
    const preserved = await readConfig(customCtx)
    expect(preserved.defaultsVersion).toBe(CURRENT_DEFAULTS_VERSION)
    expect(preserved.models.antigravity).toEqual({
      helpers: "gemini-4-hydrogen-medium",
      judge: "claude-sonnet-5-5-medium",
      design: "claude-opus-5-5-high",
    })
    expect(preserved.planning.defaults.antigravity.model).toBe("claude-sonnet-5-5-medium")
    expect(preserved.implement.defaults.antigravity.orchestrator).toBe("claude-opus-5-5-high")
    expect(preserved.implement.defaults.antigravity.builder).toBe("gemini-4-hydrogen-medium")
  })

  test("one-time V14 → V15 config migration resets V14 defaults once, stamps defaultsVersion: 15, and preserves later user toggles", async () => {
    const { ctx } = memCtx()
    await ctx.fs.mkdir(ctx.home)
    // (a) Legacy V14 config (no defaultsVersion): migrates once to V15 defaults and persists defaultsVersion: 15.
    await ctx.fs.writeFile(
      configPath(ctx),
      JSON.stringify({
        theme: "dark",
        independentReview: { enabled: true },
        securityScans: { enabled: true, advisories: "local" },
        designReview: "designs",
        secondOpinion: { enabled: true, plan: "risky", change: "risky" },
        planning: { defaults: { "claude-code": { effort: "high" } } },
        implement: { defaults: { "claude-code": { effort: "high" }, codex: { effort: "high" } } },
      }),
    )
    const migrated = await readConfig(ctx)
    expect(migrated.defaultsVersion).toBe(CURRENT_DEFAULTS_VERSION)
    expect(migrated.theme).toBe("dark")
    expect(migrated.independentReview).toEqual({ enabled: true, mode: "auto" })
    expect(migrated.securityScans).toEqual({ enabled: true, mode: "auto", advisories: "local" })
    expect(migrated.designReview).toBe("off")
    expect(migrated.secondOpinion.enabled).toBe(false)
    expect(migrated.planning.defaults["claude-code"].effort).toBe("high")
    expect(migrated.implement.defaults["claude-code"].effort).toBe("medium")
    expect(migrated.implement.defaults.codex.effort).toBe("medium")
    // Persisted atomically with CURRENT_DEFAULTS_VERSION.
    const onDisk = JSON.parse(await ctx.fs.readFile(configPath(ctx))) as Record<string, unknown>
    expect(onDisk.defaultsVersion).toBe(CURRENT_DEFAULTS_VERSION)

    // (b) Once defaultsVersion >= CURRENT_DEFAULTS_VERSION, user toggles are preserved 100% on subsequent reads.
    await writeConfig(ctx, {
      designReview: "always",
      implement: { defaults: { "claude-code": { effort: "high" } } },
      independentReview: { enabled: false, mode: "off" },
    })
    const reloaded = await readConfig(ctx)
    expect(reloaded.defaultsVersion).toBe(CURRENT_DEFAULTS_VERSION)
    expect(reloaded.designReview).toBe("always")
    expect(reloaded.implement.defaults["claude-code"].effort).toBe("high")
    expect(reloaded.independentReview).toEqual({ enabled: false, mode: "off" })
  })

  test("Independent review Auto mode uses 0-token deterministic trigger for small vs full/security tasks", () => {
    const autoCfg = { independentReview: { enabled: true, mode: "auto" as const } }
    const alwaysCfg = { independentReview: { enabled: true, mode: "always" as const } }
    const offCfg = { independentReview: { enabled: false, mode: "off" as const } }

    // Small routine task: skipped in Auto, runs in Always, skipped in Off.
    expect(
      independentReviewDue(autoCfg, { profile: "small" }, { changedFiles: ["src/a.ts"] }),
    ).toBe(false)
    expect(
      independentReviewDue(alwaysCfg, { profile: "small" }, { changedFiles: ["src/a.ts"] }),
    ).toBe(true)
    expect(independentReviewDue(offCfg, { profile: "full" }, { security: true })).toBe(false)

    // Full / multi-subsystem task or security/auth/billing diff: runs automatically in Auto!
    expect(independentReviewDue(autoCfg, { profile: "full" }, {})).toBe(true)
    expect(independentReviewDue(autoCfg, { profile: "small" }, { security: true })).toBe(true)
    expect(
      independentReviewDue(autoCfg, { profile: "small" }, { changedFiles: ["src/auth/login.ts"] }),
    ).toBe(true)
    expect(
      independentReviewDue(
        autoCfg,
        { profile: "small" },
        { changedFiles: ["src/billing/stripe.ts"] },
      ),
    ).toBe(true)
  })

  test("deterministic verify runs diff-scoped security scans in Auto by default, skips in Off unless --security is passed", async () => {
    const repo = await tmpRepo()
    try {
      await writeFile(join(repo.repo, "sample.ts"), "export const x = 1\n", "utf8")
      const ctx = realCtx({ cwd: repo.repo, env: { ...process.env, ...repo.env } })

      // Auto (default): runs diff-scoped deterministic security scans (0 LLM tokens).
      const defaultReport = await runDeterministicVerify(ctx, {
        includeQlty: false,
        includeFormal: false,
        includeChecks: false,
      })
      expect(defaultReport.security.length).toBeGreaterThan(0)

      // Off in config: skips security scans by default, honors --security.
      await writeConfig(ctx, { securityScans: { enabled: false, mode: "off" } })
      const offReport = await runDeterministicVerify(ctx, {
        includeQlty: false,
        includeFormal: false,
        includeChecks: false,
      })
      expect(offReport.security).toEqual([])

      const cliOff = await verifyCmd(ctx, ["--no-qlty", "--no-formal", "--no-checks"])
      expect(cliOff.ok).toBe(true)
      if (cliOff.ok && "security" in cliOff.data) {
        expect(cliOff.data.security).toEqual([])
      }

      const cliForced = await verifyCmd(ctx, [
        "--security",
        "--no-qlty",
        "--no-formal",
        "--no-checks",
      ])
      expect(cliForced.ok).toBe(true)
      if (cliForced.ok && "security" in cliForced.data && Array.isArray(cliForced.data.security)) {
        expect(cliForced.data.security.length).toBeGreaterThan(0)
      }

      // Always in config: runs scans, --no-security overrides.
      await writeConfig(ctx, { securityScans: { enabled: true, mode: "always" } })
      const cliDisabled = await verifyCmd(ctx, [
        "--no-security",
        "--no-qlty",
        "--no-formal",
        "--no-checks",
      ])
      expect(cliDisabled.ok).toBe(true)
      if (cliDisabled.ok && "security" in cliDisabled.data) {
        expect(cliDisabled.data.security).toEqual([])
      }
    } finally {
      await repo.cleanup()
    }
  })

  test("mod/qualitylayer parseStatusReport parses real compacted statusCmd --json without Status unavailable", async () => {
    const repo = await tmpRepo()
    try {
      const baseCtx = realCtx({ cwd: repo.repo, env: { ...process.env, ...repo.env } })
      const bound = await resolveRepo(baseCtx)
      if (!bound.ok) throw new Error(bound.error.message)
      const created = await createTask(baseCtx, bound.data, "Dijkstra shortest path", {
        type: "feature",
      })
      const ctx = { ...baseCtx, invocationTask: created.slug }

      const res = await statusCmd(ctx, [])
      expect(res.ok).toBe(true)
      if (!res.ok) throw new Error(res.error.message)

      const payload = JSON.stringify({ ok: true, ...(res.data as Record<string, unknown>) })
      const parsed = parseStatusReport(payload)
      expect(parsed).not.toBeNull()
      expect(parsed?.task.title).toBe("Dijkstra shortest path")
      expect(parsed?.gate).toBeNull()
      expect(parsed?.build).toBeNull()
    } finally {
      await repo.cleanup()
    }
  })

  test("Approve anyway (force: true) settles Plan gate while review is running/unfolded", async () => {
    const repo = await tmpRepo()
    try {
      const ctx = realCtx({ cwd: repo.repo, env: { ...process.env, ...repo.env } })
      const bound = await resolveRepo(ctx)
      if (!bound.ok) throw new Error(bound.error.message)
      const created = await createTask(ctx, bound.data, "Dijkstra shortest path", {
        type: "feature",
      })
      await ctx.fs.writeFile(readmePath(created), TASK_PLAN)
      const agents = join(created.dir, "agents/01-plan.md")
      await ctx.fs.writeFile(agents, keepRequest(await ctx.fs.readFile(agents), TASK_PLAN_AGENTS))
      const task = await loadTask(ctx, bound.data, created.slug)
      if (!task) throw new Error("missing task")

      // Simulate a finished Second opinion Plan review with unanswered findings.
      await ctx.fs.mkdir(join(task.dir, "reviews"))
      await ctx.fs.writeFile(
        join(task.dir, "reviews/plan.md"),
        "# Plan review by Codex\n\nREVISE\n\n1. Check negative weights edge case.\n",
      )
      await writeRun(ctx, task, {
        point: "plan",
        by: "codex",
        name: "Codex",
        model: "gpt-6.3-astra",
        state: "done",
        started: ctx.clock.now() - 5_000,
        ended: ctx.clock.now(),
        findings: 1,
      })

      const opened = await open(ctx, task, "01-plan.md")
      expect(opened.ok).toBe(true)
      const taskId = `${task.repoId}~${task.slug}`

      // Without force, approval is locked by review_pending.
      const blocked = await record(ctx, task, "approved", { by: "cockpit" })
      expect(blocked.ok).toBe(false)

      // With force: true (Approve anyway), human approval settles immediately with zero deadlock!
      const forced = await postGate(ctx, taskId, { decision: "approved", force: true })
      expect(forced.ok).toBe(true)
      const settledGate = await readGate(ctx, task)
      expect(settledGate?.decision).toBe("approved")
      expect(settledGate?.settled).toBe(true)
    } finally {
      await repo.cleanup()
    }
  })
})
