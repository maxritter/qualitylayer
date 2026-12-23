import { expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { readConfig, writeConfig } from "../../src/core/config.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { patchFrontmatter } from "../../src/core/docs/frontmatter.ts"
import { folderDoc } from "../../src/core/docs/names.ts"
import { approvalCurrent, approvalFields } from "../../src/core/gate/revision.ts"
import { createBranch } from "../../src/core/git/branch.ts"
import {
  planningStartOf,
  readPlanningStart,
  writePlanningStart,
} from "../../src/core/run/planning-start.ts"
import { createRun, readRun, updateRun } from "../../src/core/run/registry.ts"
import { allocatePlanningTask } from "../../src/core/run/start-task.ts"
import { copyApprovedTaskToWorktree, nativeWorktree } from "../../src/core/run/worktree.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { settingsOf } from "../../src/server/runs.ts"
import { world } from "../helpers/lastingWorld.ts"
import { replaceBody } from "../helpers/taskDocs.ts"

for (const planningWorks of ["branch", "worktree"] as const)
  for (const buildingWorks of ["branch", "worktree"] as const)
    test(`planning New ${planningWorks} → build New ${buildingWorks} preserves task identity and merges committed change back`, async () => {
      const w = await world()
      try {
        const repo = await w.repo("workspace-matrix")
        await repo.write({ ".gitignore": "docs/plans/\n" })
        await repo.commit("ignore disposable task documents")
        const base = (await repo.git("rev-parse", "HEAD")).trim()
        let planningCwd = repo.dir
        if (planningWorks === "worktree")
          planningCwd = (
            await nativeWorktree(repo.ctx, repo.dir, "planning", "Plan workspace", {
              branch: "feat/planning",
              worktreePath: join(w.root, "planning-worktree"),
            })
          ).cwd
        else await repo.git("switch", "--quiet", "-c", "feat/planning")
        const ctx = w.ctxAt(planningCwd)
        const purpose = { kind: "new-task" as const, request: "Keep workspace continuity" }
        let run = createRun(w.home, {
          agent: "codex",
          purpose,
          cwd: planningCwd,
          idempotencyKey: "planning",
          settings: {
            perm: "bypass",
            model: "gpt-6.1-sol",
            effort: "low",
            typeFrom: "keyPaired",
            onQuit: "keep",
            windowMode: "fold",
          },
        })
        run = updateRun(w.home, run.id, run.generation, {
          branch: "feat/planning",
          ...(planningWorks === "worktree" ? { worktreePath: planningCwd } : {}),
        })
        const allocated = await allocatePlanningTask(ctx, run, planningCwd)
        const task = { ...allocated, stage: "implement" as const }
        const planPath = join(task.dir, folderDoc("plan"))
        // The Plan file is the task's identity: its frontmatter stays, the words are the test's.
        await ctx.fs.writeFile(
          planPath,
          replaceBody(
            await ctx.fs.readFile(planPath),
            "# Plan\n\nCreate result.txt with the approved result.\n",
          ),
        )
        await ctx.fs.writeFile(
          planPath,
          patchFrontmatter(await ctx.fs.readFile(planPath), {
            approved: true,
            ...(await approvalFields(ctx, task, folderDoc("plan"))),
          }),
        )
        run = updateRun(w.home, run.id, run.generation, { status: "running", startPhase: "ready" })
        const nativeFolder = join(
          w.root,
          "home",
          ".codex",
          "sessions",
          ...run.startedAt.slice(0, 10).split("-"),
        )
        mkdirSync(nativeFolder, { recursive: true })
        writeFileSync(
          join(nativeFolder, `rollout-fixture-${run.id}.jsonl`),
          `${JSON.stringify({ type: "turn_context", payload: { model: "gpt-6.1-sol", effort: "low" } })}\n`,
        )
        run = updateRun(w.home, run.id, run.generation, { nativeSession: run.id })
        const planning = planningStartOf(run, { works: planningWorks })
        expect(planning).not.toBeNull()
        if (!planning) throw new Error("planning setup missing")
        await writePlanningStart(ctx, task, planning)
        await writeConfig(ctx, { planning: { lastStart: planning } })
        expect((await readConfig(ctx)).planning.lastStart?.works).toBe(planningWorks)
        expect(readRun(w.home, run.id)?.task).toBe(`${task.repoId}~${task.slug}`)
        let built = task
        const buildBranch = "ql/build"
        if (buildingWorks === "worktree") {
          const workspace = await nativeWorktree(ctx, planningCwd, "build", "Build workspace", {
            branch: buildBranch,
            worktreePath: join(w.root, "build-worktree"),
          })
          built = {
            ...(await copyApprovedTaskToWorktree(ctx, task, workspace.cwd)),
            stage: "implement",
          }
          expect((await ctx.git.run(planningCwd, ["branch", "--show-current"])).stdout.trim()).toBe(
            "feat/planning",
          )
        } else {
          expect((await createBranch(ctx, task, buildBranch)).ok).toBe(true)
        }
        expect(built.runtimeDir).toBe(task.runtimeDir)
        expect(built.repoId).toBe(task.repoId)
        expect(built.slug).toBe(task.slug)
        expect(await approvalCurrent(ctx, built, folderDoc("plan"))).toBe(true)
        const inherited = await readPlanningStart(ctx, built)
        expect(inherited?.model).toBe("gpt-6.1-sol")
        expect(
          settingsOf(
            DEFAULT_CONFIG,
            {
              agent: "codex",
              purpose: { kind: "task", task: `${built.repoId}~${built.slug}` },
              idempotencyKey: "build",
            },
            inherited,
          ),
        ).toMatchObject({ model: "gpt-6.3-astra", effort: "medium", perm: "bypass" })
        await ctx.fs.writeFile(join(built.repoRoot, "result.txt"), "approved result\n")
        for (const args of [
          ["add", "result.txt"],
          ["commit", "--quiet", "-m", "approved task result"],
        ])
          expect((await ctx.git.run(built.repoRoot, args)).code).toBe(0)
        const commit = (await ctx.git.run(built.repoRoot, ["rev-parse", "HEAD"])).stdout.trim()
        await repo.git("switch", "--quiet", "main")
        expect((await repo.git("rev-parse", "HEAD")).trim()).toBe(base)
        await repo.git("merge", "--ff-only", buildBranch)
        expect((await repo.git("rev-parse", "HEAD")).trim()).toBe(commit)
        expect(await repo.ctx.fs.readFile(join(repo.dir, "result.txt"))).toBe("approved result\n")
        expect((await repo.git("diff", "--name-only", base, "HEAD")).trim()).toBe("result.txt")
        expect((await repo.git("status", "--porcelain")).trim()).toBe("")
        const continued = await loadTask(ctx, { ...repo.ref, root: built.repoRoot }, task.slug)
        expect(continued?.runtimeDir).toBe(task.runtimeDir)
        expect(await readPlanningStart(ctx, built)).toEqual(planning)
      } finally {
        await w.cleanup()
      }
    })
