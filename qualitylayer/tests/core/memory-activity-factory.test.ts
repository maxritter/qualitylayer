import { describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { stageMemoryPolicy } from "../../src/core/factory-runtime/memory-policy.ts"
import { factoryLockPath } from "../../src/core/factory-runtime/paths.ts"
import { MEMORY_ACTIVITY_MAX_BYTES } from "../../src/core/home-caps.ts"
import { createMemoryService } from "../../src/core/memory/index.ts"
import {
  activityPlace,
  memoryActivityPath,
  readMemoryActivity,
  recordFactoryMemoryAttempt,
  recordKept,
  recordMemoryActivity,
} from "../../src/core/memory-activity.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, type Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import type { MemoryStagePolicy } from "../../src/factory-contracts.ts"
import { PERSONAL_PROJECT } from "../../src/memory-contracts.ts"
import { sessionBlock } from "../../src/memory-session.ts"
import { runMemoryTool } from "../../src/memory-tools.ts"

const hexId = (n: number) => `${n.toString(16).padStart(4, "0")}`.repeat(16)

async function makeFixture() {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "ql-mem-factory-")))
  const repoDir = join(root, "repo")
  const home = join(root, "ql-home")
  const ctx = realCtx({
    cwd: repoDir,
    env: { HOME: root, QUALITYLAYER_HOME: home, PATH: process.env.PATH },
  })
  await ctx.fs.mkdir(repoDir)
  await ctx.git.run(repoDir, ["init", "-q"])
  const resolved = await resolveRepo(ctx)
  if (!resolved.ok) throw new Error(resolved.error.message)
  return {
    root,
    repoDir,
    home,
    ctx,
    repo: resolved.data,
    cleanup: () => rm(root, { recursive: true, force: true }),
  }
}

describe("byte-bounded attempt Memory ledger, hyphenated & >10 stages, Object.create(null)", () => {
  test("supports >10 hyphenated stages, stage literally named constructor, and stays strictly <= 32,768 bytes", async () => {
    const f = await makeFixture()
    try {
      const task = { repoId: "proj-f", slug: "multi-stage", stage: "plan" } as Task
      const stageNames = [
        "constructor",
        "pre-pr-checks",
        "simplify-code",
        "review-security",
        "review-design",
        "review-second-opinion",
        "stage-07",
        "stage-08",
        "stage-09",
        "stage-10",
        "stage-11",
        "stage-12",
        "release-audit",
      ]

      // Record 50 attempts across 13 stages (including `constructor`!) with many 64-char IDs!
      for (let round = 1; round <= 4; round++) {
        for (const [idx, stageId] of stageNames.entries()) {
          const base = round * 1000 + idx * 30
          const used = Array.from({ length: 12 }, (_, k) => hexId(base + k))
          const saved = Array.from({ length: 8 }, (_, k) => hexId(base + 100 + k))
          await recordFactoryMemoryAttempt(f.ctx, task, {
            attemptId: `att-${stageId}-r${round}`,
            runId: "run-1",
            stageId,
            stageLabel: stageId,
            round,
            canMaintain: stageId === "release-audit",
            used,
            saved,
          })
        }
      }

      // Also test recordKept by capability (`canMaintain: true`) on a custom stage!
      await recordKept(f.ctx, task, "confirmed", hexId(9999), {
        canMaintain: true,
        stageId: "release-audit",
      })
      await recordMemoryActivity(f.ctx, activityPlace(task, "constructor"), "reads", 1, [
        hexId(8888),
      ])

      const path = memoryActivityPath(f.ctx, task.repoId, task.slug)
      const stat = await f.ctx.fs.stat?.(path)
      expect(stat?.size).toBeDefined()
      expect(stat?.size ?? 999999).toBeLessThanOrEqual(MEMORY_ACTIVITY_MAX_BYTES)

      const activity = await readMemoryActivity(f.ctx, task.repoId, task.slug)
      expect(activity.issue).toBeUndefined()
      const constructorStep = Object.getOwnPropertyDescriptor(activity.steps, "constructor")
        ?.value as { used: string[] } | undefined
      expect(constructorStep?.used).toContain(hexId(8888))
      expect(activity.steps?.["pre-pr-checks"]).toBeDefined()
      expect(activity.steps?.["release-audit"]?.confirmed).toContain(hexId(9999))
      expect(Object.keys(activity.steps ?? {}).length).toBeGreaterThan(10)
    } finally {
      await f.cleanup()
    }
  })
})

describe("a stage's memory setting", () => {
  test("auto leaves memory to Settings; the others allow what they name", () => {
    expect(stageMemoryPolicy({ memory: "auto" })).toBeNull()
    expect(stageMemoryPolicy({ memory: "read-only" })).toEqual({
      canReadProject: true,
      canReadPersonal: true,
      canCapture: false,
      canMaintain: false,
    })
    expect(
      stageMemoryPolicy({ memory: { read: false, capture: true, maintain: true } }),
    ).toMatchObject({ canReadProject: false, canReadPersonal: false, canCapture: true })
  })

  test("prevents private Yours leakage when stage declares read: ['project'] and blocks all reads/writes when off", async () => {
    const f = await makeFixture()
    try {
      const task = await createTask(f.ctx, f.repo, "Privacy test task")
      const boundCtx = realCtx({
        cwd: f.repoDir,
        env: {
          HOME: f.root,
          QUALITYLAYER_HOME: f.home,
          PATH: process.env.PATH,
          QUALITYLAYER_TASK: task.slug,
        },
      })
      const makeService = () => createMemoryService(boundCtx)

      // Seed 1 project lesson and 1 personal ("Yours") lesson directly via service.
      const svc = makeService()
      let projectLessonId = ""
      let personalLessonId = ""
      try {
        await svc.registerProject({
          id: f.repo.id,
          name: "repo",
          root: f.repoDir,
        })
        await svc.registerPersonal()
        const proj = await svc.store({
          project: f.repo.id,
          title: "Cache key format",
          content: "Cache keys always include schema version.",
        })
        const pers = await svc.store({
          project: PERSONAL_PROJECT,
          title: "Personal tone preference",
          content: "Always prefer concise direct wording in private replies.",
        })
        await svc.pin(pers.id, true)
        projectLessonId = proj.id
        personalLessonId = pers.id
      } finally {
        await svc.close()
      }

      // The task's run stands on a stage with this memory setting.
      const stageWith = (memory: MemoryStagePolicy) =>
        f.ctx.fs.atomicWrite(
          factoryLockPath(task.runtimeDir),
          JSON.stringify({
            pinFormat: 2,
            reducerVersion: 1,
            appliedInputIds: [],
            run: {
              pinFormat: 2,
              reducerVersion: 1,
              runId: "run-1",
              factoryId: "local/docs",
              definitionDigest: "d",
              scopeStack: [],
              executingAttemptId: "a1",
              attempts: [{ attemptId: "a1", stageId: "public-docs" }],
              pinnedSpec: {
                blueprint: {
                  stages: { "public-docs": { id: "public-docs", surface: "stage", memory } },
                },
              },
            },
          }),
        )
      await stageWith({ read: ["project"], capture: false, maintain: false })

      // 1. memory_search scope:"you" MUST be refused!
      const youSearch = await runMemoryTool(
        boundCtx,
        "memory_search",
        { query: "concise", scope: "you" },
        makeService,
      )
      expect(youSearch.ok).toBe(false)

      // 2. memory_search scope:"all" MUST clamp to project-only and NEVER return personal lesson!
      const allSearch = await runMemoryTool(
        boundCtx,
        "memory_search",
        { query: "concise cache", scope: "all" },
        makeService,
      )
      expect(allSearch.ok).toBe(true)
      if (allSearch.ok) {
        const lessons = (allSearch.data as { lessons: Array<{ id: string; scope: string }> })
          .lessons
        expect(lessons.some((l) => l.id === personalLessonId || l.scope === "you")).toBe(false)
      }

      // 3. memory_read on personalLessonId MUST be refused, while projectLessonId succeeds!
      const readPers = await runMemoryTool(
        boundCtx,
        "memory_read",
        { id: personalLessonId },
        makeService,
      )
      expect(readPers.ok).toBe(false)
      const readProj = await runMemoryTool(
        boundCtx,
        "memory_read",
        { id: projectLessonId },
        makeService,
      )
      expect(readProj.ok).toBe(true)

      // 4. memory_save & memory_keep MUST be refused!
      const saveBlocked = await runMemoryTool(
        boundCtx,
        "memory_save",
        { title: "Nope", content: "Cannot capture in this stage." },
        makeService,
      )
      expect(saveBlocked.ok).toBe(false)

      const keepBlocked = await runMemoryTool(
        boundCtx,
        "memory_keep",
        { id: projectLessonId, action: "confirm", reason: "still holds" },
        makeService,
      )
      expect(keepBlocked.ok).toBe(false)

      // 5. Session prompt hook MUST NOT inject pinned personal ("Yours") lesson!
      const block = await sessionBlock(
        boundCtx,
        {
          cwd: f.repoDir,
          session: "sess-strict-1",
          message: "concise private replies",
          reason: "first",
        },
        { make: makeService },
      )
      expect(block.text ?? "").not.toContain("Personal tone preference")

      // 6. memory: "off" blocks session injection & all reads completely!
      await stageWith("off")
      const offBlock = await sessionBlock(
        boundCtx,
        {
          cwd: f.repoDir,
          session: "sess-off-1",
          message: "cache key format",
          reason: "first",
        },
        { make: makeService },
      )
      expect(offBlock.text).toBeNull()
      const offRead = await runMemoryTool(
        boundCtx,
        "memory_read",
        { id: projectLessonId },
        makeService,
      )
      expect(offRead.ok).toBe(false)
    } finally {
      await f.cleanup()
    }
  })
})
