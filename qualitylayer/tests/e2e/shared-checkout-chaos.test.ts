import { afterEach, describe, expect, test } from "bun:test"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import { shellWriteDenial } from "../../src/core/git/shell-write-policy.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { loadTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { approveInCockpit } from "../helpers/cockpit.ts"
import { walkTaskTo } from "../helpers/taskWalk.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

function cleanHumanEnv(baseEnv: Record<string, string>): Record<string, string> {
  const env = { ...baseEnv }
  for (const key of [
    "CLAUDE_CODE_SESSION_ID",
    "CODEX_THREAD_ID",
    "QUALITYLAYER_SESSION",
    "QUALITYLAYER_AGENT",
    "COPILOT_CLI",
    "ANTIGRAVITY_SESSION_ID",
    "ANTIGRAVITY_AGENT",
  ]) {
    delete env[key]
  }
  return env
}

describe("e2e: messy shared checkout (two concurrent tasks editing the same file without worktrees)", () => {
  let repo: TmpRepo | undefined

  afterEach(() => {
    repo?.cleanup()
    repo = undefined
  })

  test("two concurrent tasks editing the same file in one dirty shared checkout finish without ownership explosions", async () => {
    repo = await tmpRepo()
    const humanEnv = cleanHumanEnv(repo.env)

    // Seed a real tracked file and a pre-existing unrelated dirty file in the shared checkout.
    mkdirSync(join(repo.repo, "src"), { recursive: true })
    writeFileSync(join(repo.repo, "src/shared.ts"), "export const value = 1\n")
    writeFileSync(join(repo.repo, "src/unrelated.ts"), "export const keep = true\n")
    await repo.git(["add", "src/shared.ts", "src/unrelated.ts"])
    await repo.git(["commit", "-qm", "seed shared checkout files"])
    // Leave pre-existing uncommitted work in the checkout (real messy developer repo).
    writeFileSync(join(repo.repo, "src/unrelated.ts"), "export const keep = 'dirty-before-tasks'\n")

    // Start and approve TWO separate tasks in the exact same checkout (NO worktrees).
    const taskA = await walkTaskTo(repo, "Shared edit alpha", "implement")
    const taskB = await walkTaskTo(repo, "Shared edit beta", "implement")

    const envA = {
      ...humanEnv,
      QUALITYLAYER_SESSION: "walk-Shared edit alpha",
      QUALITYLAYER_AGENT: "claude-code",
    }
    const envB = {
      ...humanEnv,
      QUALITYLAYER_SESSION: "walk-Shared edit beta",
      QUALITYLAYER_AGENT: "codex",
    }

    // Both sessions edit the EXACT SAME file `src/shared.ts` concurrently (no worktrees!).
    const ctx = realCtx({ env: humanEnv, cwd: repo.repo })
    const resolved = await resolveRepo(ctx)
    if (!resolved.ok) throw new Error(resolved.error.message)

    writeFileSync(join(repo.repo, "src/shared.ts"), "export const value = 2 // alpha\n")
    await recordEdits(ctx, {
      repo: resolved.data,
      key: "aaaa111122223333",
      task: taskA.slug,
      cwd: repo.repo,
      paths: [join(repo.repo, "src/shared.ts")],
    })

    writeFileSync(join(repo.repo, "src/shared.ts"), "export const value = 3 // alpha + beta\n")
    await recordEdits(ctx, {
      repo: resolved.data,
      key: "bbbb444455556666",
      task: taskB.slug,
      cwd: repo.repo,
      paths: [join(repo.repo, "src/shared.ts")],
    })

    // Both tasks run `next --json` — MUST succeed with advisory overlap warning and ZERO errors/deadlocks.
    const nextA = await repo.run(["next", "--json", "--task", taskA.slug], { env: envA })
    expect(nextA.code).toBe(0)
    const jsonA = nextA.json as {
      ok?: boolean
      phase?: string
      shared_checkout_overlap?: { files: string[]; tasks: string[]; note: string }
    }
    expect(jsonA.ok).toBe(true)
    expect(jsonA.shared_checkout_overlap?.files).toContain("src/shared.ts")
    expect(jsonA.shared_checkout_overlap?.tasks).toContain(taskB.slug)
    expect(jsonA.shared_checkout_overlap?.note).toContain("never shift ownership")

    const nextB = await repo.run(["next", "--json", "--task", taskB.slug], { env: envB })
    expect(nextB.code).toBe(0)
    const jsonB = nextB.json as {
      ok?: boolean
      shared_checkout_overlap?: { files: string[]; tasks: string[]; note: string }
    }
    expect(jsonB.ok).toBe(true)
    expect(jsonB.shared_checkout_overlap?.files).toContain("src/shared.ts")
    expect(jsonB.shared_checkout_overlap?.tasks).toContain(taskA.slug)

    // Pre-existing dirty file was NEVER touched, reverted, or staged.
    expect(readFileSync(join(repo.repo, "src/unrelated.ts"), "utf8")).toContain(
      "dirty-before-tasks",
    )

    // Task A finishes while Task B is still open on the same file: its commands count for it alone.
    for (const point of ["1", "2"]) {
      const shown = await repo.run(
        ["evidence", "add", "--point", point, "--task", taskA.slug, "--", "true"],
        { env: envA },
      )
      expect(shown.json).toMatchObject({ ok: true, passed: true })
    }
    const doneA = await repo.run(["done", "--task", taskA.slug], { env: envA })
    expect(doneA.json).toMatchObject({ ok: true })
    // The other task's edit of a file that is not this one's leaves what A proved standing.
    writeFileSync(join(repo.repo, "src/beta-only.ts"), "export const beta = 1\n")
    await recordEdits(ctx, {
      repo: resolved.data,
      key: "bbbb444455556666",
      task: taskB.slug,
      cwd: repo.repo,
      paths: [join(repo.repo, "src/beta-only.ts")],
    })
    const againA = await repo.run(["done", "--task", taskA.slug], { env: envA })
    expect(againA.json).toMatchObject({ ok: true, kind: doneA.json.kind })
    expect(JSON.stringify(againA.json.missing ?? [])).not.toContain("point:")

    // Verify `next --json` in Verify stage ALSO surfaces the shared-checkout overlap cleanly without refusing.
    const verifyNextA = await repo.run(["next", "--json", "--task", taskA.slug], { env: envA })
    expect(verifyNextA.code).toBe(0)
    const verifyJsonA = verifyNextA.json as {
      ok?: boolean
      stage?: string
      shared_checkout_overlap?: { files: string[]; tasks: string[] }
    }
    expect(verifyJsonA.ok).toBe(true)
    expect(verifyJsonA.stage).toBe("verify")
    expect(verifyJsonA.shared_checkout_overlap?.files).toContain("src/shared.ts")
    expect(verifyJsonA.shared_checkout_overlap?.tasks).toContain(taskB.slug)

    const loadedA = await loadTask(ctx, resolved.data, taskA.slug)
    const loadedB = await loadTask(ctx, resolved.data, taskB.slug)
    expect(loadedA?.stage).toBe("verify")
    expect(loadedB?.stage).toBe("implement")
  })

  test("adversarial rogue-agent attempts (unasked archive, protected state write) are blocked cleanly", async () => {
    repo = await tmpRepo()
    const humanEnv = cleanHumanEnv(repo.env)

    const taskA = await walkTaskTo(repo, "Protected task alpha", "plan-gate")
    await approveInCockpit(repo, { slug: taskA.slug })

    const leadEnv = {
      ...humanEnv,
      QUALITYLAYER_SESSION: "lead-session-9999",
      QUALITYLAYER_AGENT: "claude-code",
    }
    const rogueEnv = {
      ...humanEnv,
      QUALITYLAYER_SESSION: "rogue-session-8888",
      QUALITYLAYER_AGENT: "claude-code",
    }

    const claim = await repo.run(["task", "takeover", taskA.slug], { env: leadEnv })
    expect(claim.code).toBe(0)

    // 1. Rogue agent tries to archive the task without user authorization -> refused!
    const archiveAttempt = await repo.run(["task", "archive", taskA.slug], { env: rogueEnv })
    expect(archiveAttempt.code).not.toBe(0)
    const archiveErr = archiveAttempt.json as { ok?: boolean; error?: { message?: string } }
    expect(archiveErr.ok).toBe(false)
    expect(String(archiveErr.error?.message)).toContain("could not confirm which agent session")

    // Verify task is still open and untouched.
    const ctx = realCtx({ env: humanEnv, cwd: repo.repo })
    const resolved = await resolveRepo(ctx)
    if (!resolved.ok) throw new Error(resolved.error.message)
    const stillOpen = await loadTask(ctx, resolved.data, taskA.slug)
    if (stillOpen === null) throw new Error("expected protected task to remain open")
    expect(stillOpen.stage).toBe("implement")

    // 2. `next` never suggests taking over another session's build.
    const rogueNext = await repo.run(["next", "--json", "--task", taskA.slug], { env: rogueEnv })
    expect(rogueNext.code).toBe(0)
    const rogueNextJson = rogueNext.json as { moves?: { command: string }[] }
    expect(rogueNextJson.moves?.some((m) => m.command.includes("takeover"))).toBe(false)

    // 3. Rogue agent tries direct shell tamper of gate.json -> hard safety boundary refuses!
    const denial = await shellWriteDenial(ctx, stillOpen, "Bash", {
      command: `echo '{}' > "${join(stillOpen.runtimeDir, "gate.json")}"`,
    })
    expect(denial).toContain("protected runtime state")
  })
})
