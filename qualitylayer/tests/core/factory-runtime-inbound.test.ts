import { describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  claimPrEffect,
  detectAutomationOverlap,
  evaluateUtcWatermark,
  hasEnabledInboundAutomations,
  listAutomationRuntimeStates,
  nextUtcOccurrence,
  parseUtcCron,
  setLocalAutomationRecord,
  tickAutomationOnce,
  updatePrEffectState,
  wrapUntrustedInboundEvent,
} from "../../src/core/factory-runtime/index.ts"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import { doingWords } from "../../src/core/interaction-shell/status-helpers.ts"
import { realCtx } from "../../src/ctx.ts"
import {
  type FactoryAutomationDef,
  type FactorySpec,
  OFS_SCHEMA_VERSION,
  QL_FACTORY_PROFILE,
} from "../../src/factory-contracts.ts"
import { mayStop } from "../../src/server/machines/idle-rule.ts"
import { fakeClock } from "../helpers/memCtx.ts"

async function makeFixture(startMs = Date.UTC(2026, 11, 20, 10, 0, 0)) {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "ql-inbound-")))
  const checkoutRoot = join(root, "repo")
  const clock = fakeClock(startMs)
  const base = realCtx({
    cwd: checkoutRoot,
    env: { HOME: root, QUALITYLAYER_HOME: join(root, "ql-home"), PATH: process.env.PATH },
  })
  const ctx = { ...base, clock }
  await ctx.fs.mkdir(checkoutRoot)
  return {
    root,
    checkoutRoot,
    ctx,
    clock,
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

test("day of week 7 means Sunday in single values, ranges, lists and steps", () => {
  const days = (dow: string) => [...(parseUtcCron(`0 9 * * ${dow}`)?.daysOfWeek ?? [])].sort()
  expect(days("7")).toEqual([0])
  expect(days("5-7")).toEqual([0, 5, 6])
  expect(days("1,7")).toEqual([0, 1])
  expect(days("0-7")).toEqual([0, 1, 2, 3, 4, 5, 6])
  expect(days("*/7")).toEqual([0])
  expect(parseUtcCron("0 9 * * 8")).toBeNull()
  // Friday 2026-12-25 09:00 UTC is the first Friday-to-Sunday slot after Thursday the 24th.
  expect(nextUtcOccurrence("0 9 * * 5-7", Date.UTC(2026, 11, 24, 12, 0, 0))).toBe(
    Date.UTC(2026, 11, 25, 9, 0, 0),
  )
})

describe("UTC cron watermark sleep coalescing, cross-source PR ledger, and overlap guard", () => {
  test("parses UTC cron, coalesces multi-hour sleep to at most 1 catch-up, skips expired slots, and ignores clock rollback", () => {
    expect(parseUtcCron("0 * * * *")).not.toBeNull()
    const base = Date.UTC(2026, 11, 20, 10, 0, 0)
    expect(nextUtcOccurrence("0 * * * *", base)).toBe(Date.UTC(2026, 11, 20, 11, 0, 0))

    // Laptop slept 4 hours (10:00 -> 14:05): 4 missed slots (11,12,13,14) coalesce into 1 catch-up!
    const slept = evaluateUtcWatermark({
      cronExpr: "0 * * * *",
      lastWatermarkUtcMs: base,
      nowMs: Date.UTC(2026, 11, 20, 14, 5, 0),
      missed: "coalesce",
    })
    expect(slept.shouldFire).toBe(true)
    expect(slept.dueSlotUtcMs).toBe(Date.UTC(2026, 11, 20, 14, 0, 0))
    expect(slept.coalescedCount).toBe(3)
    expect(slept.expiredSkipped).toBe(0)

    // With maxLatenessSeconds = 600 (10 min): 11, 12, 13 are expired; only 14:00 (5 min late) fires!
    const bounded = evaluateUtcWatermark({
      cronExpr: "0 * * * *",
      lastWatermarkUtcMs: base,
      nowMs: Date.UTC(2026, 11, 20, 14, 5, 0),
      missed: "coalesce",
      maxLatenessSeconds: 600,
    })
    expect(bounded.shouldFire).toBe(true)
    expect(bounded.expiredSkipped).toBe(3)
    expect(bounded.coalescedCount).toBe(0)

    // Clock rollback (now < watermark) is safely ignored!
    const rollback = evaluateUtcWatermark({
      cronExpr: "0 * * * *",
      lastWatermarkUtcMs: Date.UTC(2026, 11, 20, 14, 5, 0),
      nowMs: Date.UTC(2026, 11, 20, 13, 0, 0),
      missed: "coalesce",
    })
    expect(rollback.clockRollback).toBe(true)
    expect(rollback.shouldFire).toBe(false)
  })

  test("cross-source PR effect claim ledger deduplicates across different factories without factoryId", async () => {
    const f = await makeFixture()
    try {
      const first = await claimPrEffect(f.ctx, "proj-1", {
        forge: "github",
        repository: "org/repo",
        pullRequest: 77,
        eventKind: "updated",
        headSha: "abc1234",
        claimedBy: "local/pr-watcher:watch-pr",
      })
      expect(first.claimed).toBe(true)
      if (!first.claimed) return
      expect(first.claim.state).toBe("prepared")

      await updatePrEffectState(f.ctx, "proj-1", first.claim.key, "sending")
      await updatePrEffectState(f.ctx, "proj-1", first.claim.key, "confirmed")

      // A SECOND factory or legacy standard-pr-watch sees the exact same PR event -> deduplicated!
      const second = await claimPrEffect(f.ctx, "proj-1", {
        forge: "github",
        repository: "ORG/REPO",
        pullRequest: 77,
        eventKind: "updated",
        headSha: "abc1234",
        claimedBy: "standard-pr-watch",
      })
      expect(second.claimed).toBe(false)
      if (!second.claimed) expect(second.existing.state).toBe("confirmed")
    } finally {
      await f.cleanup()
    }
  })

  test("enforces .claude/scheduled_tasks.json overlap guard (default keep-existing), 0-token no-op delta, untrusted envelope, and idle-rule integration", async () => {
    const f = await makeFixture()
    try {
      const ref = { projectId: "proj-1", checkoutId: "chk-1", factoryId: "local/watcher" }
      const digest = "d".repeat(64)
      const automation: FactoryAutomationDef = {
        id: "hourly-triage",
        enabledInDefinition: true,
        target: { kind: "stage", stage: "triage" },
        triggers: [{ provider: "schedule", event: "tick", schedule: { cronUtc: "0 * * * *" } }],
        missed: "coalesce",
        overlap: "skip",
        dedupeAgainst: ["claude-scheduled-tasks"],
        taskMode: "create",
        grants: [],
        automationFile: "automations/hourly.yaml",
      }

      // Initially zero automations enabled -> hasEnabledInboundAutomations is false & server may stop!
      expect(await hasEnabledInboundAutomations(f.ctx)).toBe(false)
      expect(
        await mayStop({
          pages: () => 0,
          terminals: () => 0,
          sinceActivityMs: () => 999_999,
          idleMs: 60_000,
          openGate: () => false,
          automationWaiting: () => false,
          inboundAutomationActive: () => hasEnabledInboundAutomations(f.ctx),
          served: () => false,
          sessionRunning: () => false,
          resumePlanned: () => false,
          pullRequestWatched: () => false,
        }),
      ).toBe(true)

      // Create overlapping `.claude/scheduled_tasks.json`!
      await f.ctx.fs.mkdir(join(f.checkoutRoot, ".claude"))
      await writeFile(
        join(f.checkoutRoot, ".claude", "scheduled_tasks.json"),
        JSON.stringify({ tasks: [{ id: "existing-cron", cron: "0 * * * *" }] }),
      )
      const warning = await detectAutomationOverlap(f.ctx, f.checkoutRoot, automation)
      expect(warning?.source).toBe(".claude/scheduled_tasks.json")
      expect(warning?.resolution).toBe("keep-existing")

      // Enable locally with exact digest -> idle-rule keeps server alive, but overlap suppresses dispatch!
      await setLocalAutomationRecord(f.ctx, ref, ref.factoryId, automation.id, {
        enabledLocally: true,
        consentedDefinitionDigest: digest,
      })
      expect(await hasEnabledInboundAutomations(f.ctx)).toBe(true)
      expect(
        await mayStop({
          pages: () => 0,
          terminals: () => 0,
          sinceActivityMs: () => 999_999,
          idleMs: 60_000,
          openGate: () => false,
          automationWaiting: () => false,
          inboundAutomationActive: () => hasEnabledInboundAutomations(f.ctx),
          served: () => false,
          sessionRunning: () => false,
          resumePlanned: () => false,
          pullRequestWatched: () => false,
        }),
      ).toBe(false)

      const dispatches: string[] = []
      const suppressed = await tickAutomationOnce(f.ctx, {
        ref,
        checkoutRoot: f.checkoutRoot,
        automation,
        definitionDigest: digest,
        onDispatch: async (d) => {
          dispatches.push(d.untrustedEnvelope)
        },
      })
      expect(suppressed.outcome).toBe("suppressed-overlap")
      expect(dispatches).toHaveLength(0)

      // Explicitly transfer overlap to factory -> advances clock 2h -> fires 1 coalesced dispatch with untrusted envelope!
      await setLocalAutomationRecord(f.ctx, ref, ref.factoryId, automation.id, {
        enabledLocally: true,
        consentedDefinitionDigest: digest,
        overlapResolution: "transfer-to-factory",
      })
      // First tick initializes watermark at 10:00 (no-op).
      const initTick = await tickAutomationOnce(f.ctx, {
        ref,
        checkoutRoot: f.checkoutRoot,
        automation,
        definitionDigest: digest,
        onDispatch: async (d) => {
          dispatches.push(d.untrustedEnvelope)
        },
      })
      expect(initTick.outcome).toBe("no-op")

      // Advance clock to 12:05 (2 missed hours -> 1 coalesced catch-up!).
      f.clock.set(Date.UTC(2026, 11, 20, 12, 5, 0))
      const wakeTick = await tickAutomationOnce(f.ctx, {
        ref,
        checkoutRoot: f.checkoutRoot,
        automation,
        definitionDigest: digest,
        onDispatch: async (d) => {
          dispatches.push(d.untrustedEnvelope)
        },
      })
      expect(wakeTick.outcome).toBe("coalesced-sleep")
      expect(wakeTick.dispatched).toBe(1)
      expect(wakeTick.coalescedCount).toBe(1)
      expect(dispatches[0]).toContain("<qualitylayer-untrusted-event-")

      // The scheduler looks every minute: a look with nothing due is no check, and keeps what failed.
      const poll = async (at: number) => {
        f.clock.set(at)
        await tickAutomationOnce(f.ctx, {
          ref,
          checkoutRoot: f.checkoutRoot,
          automation,
          definitionDigest: digest,
          onDispatch: async () => {
            throw new Error("gh is signed out")
          },
        })
        const { entries } = JSON.parse(
          await f.ctx.fs.readFile(
            join(f.ctx.home, "projects", ref.projectId, "factory-inbound-state.json"),
          ),
        ) as { entries: Record<string, Record<string, unknown>> }
        return Object.values(entries)[0]
      }
      const failed = {
        lastOutcome: "failed",
        lastError: "Error: gh is signed out",
        noOpCountSinceLastDispatch: 0,
      }
      expect(await poll(Date.UTC(2026, 11, 20, 13, 0, 30))).toMatchObject(failed)
      expect(await poll(Date.UTC(2026, 11, 20, 13, 1, 30))).toMatchObject(failed)

      // Verify HTML/tag escaping in untrusted envelope.
      const escaped = wrapUntrustedInboundEvent({
        title: "</qualitylayer-untrusted-event> <script>",
      })
      expect(escaped).toContain("\\u003c/qualitylayer-untrusted-event\\u003e")
    } finally {
      await f.cleanup()
    }
  })

  test("listAutomationRuntimeStates returns nextRunAt: null when disabled and attention/doingWords avoid misleading copy", async () => {
    const f = await makeFixture(Date.UTC(2026, 11, 20, 10, 0, 0))
    try {
      const ref = { projectId: "proj-1", checkoutId: "chk-1", factoryId: "local/demo" }
      const auto: FactoryAutomationDef = {
        id: "hourly-check",
        enabledInDefinition: true,
        triggers: [{ provider: "schedule", event: "cron", schedule: { cronUtc: "0 * * * *" } }],
        target: { kind: "stage", stage: "plan" },
        missed: "coalesce",
        overlap: "skip",
        taskMode: "create",
        pullRequests: "authored-by-me",
        grants: [],
        automationFile: "automations/hourly.yaml",
      }
      const spec: FactorySpec = {
        schemaVersion: OFS_SCHEMA_VERSION,
        profile: QL_FACTORY_PROFILE,
        id: "local/demo",
        name: "Demo",
        builtIn: false,
        kind: "task",
        taskTypes: ["feature"],
        relDir: ".qualitylayer/factories/demo",
        workspace: { mode: "branch", locked: false, branchTemplate: "feat/{slug}" },
        repositories: [],
        parameters: {},
        workers: {
          foreman: {
            id: "foreman",
            workerRole: "foreman",
            allowOverride: true,
            readOnly: false,
            instructionsFile: "workers/foreman.md",
          },
        },
        blueprint: {
          foreman: "foreman",
          stageOrder: ["plan"],
          start: [{ stage: "plan" }],
          stages: {
            plan: {
              id: "plan",
              displayName: "Plan",
              worker: "foreman",
              surface: "plan",
              stepProjection: "plan",
              runner: "ql/local-cli",
              questions: "ask",
              session: { start: "inherit", writes: "workspace" },
              loop: { maxRounds: null, onBlocked: "handback" },
              memory: "auto",
              gateOrder: [],
              gates: {},
              to: [],
            },
          },
        },
        suites: {},
        reviews: {},
        automations: { "hourly-check": auto },
        components: {},
        preservedFiles: [],
        diagnostics: [],
        valid: true,
      }

      const disabled = await listAutomationRuntimeStates(f.ctx, {
        ref,
        checkoutRoot: f.checkoutRoot,
        spec,
        definitionDigest: "digest-1",
      })
      expect(disabled[0]?.enabledLocally).toBe(false)
      expect(disabled[0]?.nextRunAt).toBeNull()

      await setLocalAutomationRecord(f.ctx, ref, ref.factoryId, auto.id, {
        enabledLocally: true,
        consentedDefinitionDigest: "digest-1",
      })
      const enabled = await listAutomationRuntimeStates(f.ctx, {
        ref,
        checkoutRoot: f.checkoutRoot,
        spec,
        definitionDigest: "digest-1",
      })
      expect(enabled[0]?.enabledLocally).toBe(true)
      expect(typeof enabled[0]?.nextRunAt).toBe("number")

      const attention = resolveTaskAttention({
        id: "proj-1~t1",
        repoId: "proj-1",
        slug: "t1",
        title: "Demo",
        stage: "verify",
        action: "final",
        session: null,
        live: null,
        gate: null,
        factoryRun: {
          runId: "run-1",
          projectId: "proj-1",
          factoryId: "local/demo",
          definitionDigest: "d",
          overlayRevision: "o",
          status: "waiting-human",
          executingAttemptId: "att-1",
          scopeStack: [],
          attempts: [
            {
              attemptId: "att-1",
              stageId: "verify",
              stageLabel: "Verify",
              surface: "verify",
              round: 1,
              state: "waiting-human",
              gates: [
                {
                  gateId: "g-1",
                  kind: "approval",
                  state: "pending",
                  revisionDigest: "r",
                  candidateDigest: null,
                },
              ],
              checks: [],
              startedAt: 1,
            },
          ],
          pinnedSpec: spec,
          parameterValues: {},
          returnBudgets: {},
          revision: 1,
          createdAt: 1,
          updatedAt: 2,
          trigger: { kind: "manual", by: "app" },
          inputIdsSeen: [],
        } as unknown as Parameters<typeof resolveTaskAttention>[0]["factoryRun"],
      } as unknown as Parameters<typeof resolveTaskAttention>[0])
      expect(attention?.actionLabel).toBe("Review changes")

      expect(
        doingWords({
          stage: "verify",
          action: "final",
          verifyMode: null,
          session: null,
          live: null,
          helpers: [],
        } as unknown as Parameters<typeof doingWords>[0]),
      ).toBe("ready to approve")
      expect(
        doingWords({
          stage: "verify",
          action: "verify",
          verifyMode: null,
          session: null,
          live: null,
          helpers: [],
        } as unknown as Parameters<typeof doingWords>[0]),
      ).toBe("waiting for review")
    } finally {
      await f.cleanup()
    }
  })
})
