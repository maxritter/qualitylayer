// Parallel sessions through the real binary: two agent sessions in one
// checkout (and one in a worktree) each keep to their own task, in the CLI and
// in `status`. A session is known by the id its agent hands to every
// command: CLAUDE_CODE_SESSION_ID, CODEX_THREAD_ID, or a terminal pane.

import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { basename, join } from "node:path"
import { createRun } from "../../src/core/run/registry.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { BINARY, ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

beforeAll(async () => {
  await ensureBuilt()
})

let repo: TmpRepo
beforeEach(async () => {
  repo = await tmpRepo()
})
afterEach(() => repo.cleanup())

async function run(
  args: string[],
  session: Record<string, string>,
  cwd = repo.repo,
): Promise<Record<string, unknown>> {
  const proc = Bun.spawn([BINARY, ...args, "--json"], {
    cwd,
    env: { ...repo.env, ...session },
    stdout: "pipe",
    stderr: "pipe",
  })
  const out = await new Response(proc.stdout).text()
  await proc.exited
  return JSON.parse(out) as Record<string, unknown>
}

/** The title of the task `status` reports to this session, or null when it shows none. */
async function shown(session: Record<string, string>, cwd = repo.repo): Promise<string | null> {
  const task = (await run(["status"], session, cwd)).task as { title: string } | null
  return task?.title ?? null
}

const claudeA = { CLAUDE_CODE_SESSION_ID: "aaaaaaaa-0000-4000-8000-000000000001" }
const claudeB = { CLAUDE_CODE_SESSION_ID: "bbbbbbbb-0000-4000-8000-000000000002" }
const codexC = { CODEX_THREAD_ID: "cccccccc-0000-4000-8000-000000000003" }

describe("parallel sessions", () => {
  test("two sessions on one branch each keep their own task, in the CLI and in status", async () => {
    const alpha = await run(
      ["task", "start", "--title", "Alpha flag", "add a --alpha flag"],
      claudeA,
    )
    const beta = await run(["task", "start", "--title", "Beta flag", "add a --beta flag"], claudeB)
    const alphaSlug = alpha.task as string
    const betaSlug = beta.task as string
    expect(alphaSlug).not.toBe(betaSlug)

    // Beta is newer, but session A resumes its own task.
    expect((await run(["next"], claudeA)).task).toBe(alphaSlug)
    expect((await run(["next"], claudeB)).task).toBe(betaSlug)

    // `status` shows each session its own task; a fresh session sees none.
    expect(await shown(claudeA)).toBe("Alpha flag")
    expect(await shown(claudeB)).toBe("Beta flag")
    expect(
      await shown({ CLAUDE_CODE_SESSION_ID: "dddddddd-0000-4000-8000-000000000004" }),
    ).toBeNull()

    // A Codex thread is a session too, and a fresh one leaves claimed tasks alone.
    const gamma = await run(
      ["task", "start", "--title", "Gamma flag", "add a --gamma flag"],
      codexC,
    )
    expect((await run(["next"], codexC)).task).toBe(gamma.task)
    expect((await run(["next"], claudeA)).task).toBe(alphaSlug)
  })

  test("a new session picks a task up by naming it, then keeps to it", async () => {
    const alpha = await run(
      ["task", "start", "--title", "Alpha flag", "add a --alpha flag"],
      claudeA,
    )
    await run(["task", "start", "--title", "Beta flag", "add a --beta flag"], claudeB)
    const slug = alpha.task as string
    const which = { id: "q1", question: "Which?", choices: ["A", "B"], points: [1] }
    const ask = JSON.stringify({ id: "b", questions: [which] })
    await run(["question", "ask", "--batch", ask], claudeA)
    // The handoff's goal names the plan folder: a fresh session takes that task, not the newest.
    // `next` only reads; taking that task binds the session to it.
    const fresh = { CLAUDE_CODE_SESSION_ID: "eeeeeeee-0000-4000-8000-000000000005" }
    // A plain terminal opened from the App is no agent: it asks nobody to force anything.
    const home = join(repo.home, ".qualitylayer")
    const [live = ""] = new Bun.Glob(`projects/*/tasks/${slug}/live`).scanSync({
      ...{ cwd: home, onlyFiles: false, absolute: true },
    })
    const id = `${basename(join(live, "../../.."))}~${slug}`
    createRun(home, {
      ...{ agent: "other", cwd: repo.repo, idempotencyKey: "shell" },
      purpose: { kind: "terminal", shell: true, context: { kind: "task", task: id } },
    })
    expect((await run(["task", "takeover", slug], fresh)).task).toBe(slug)
    // The App follows the session that took it, not the one that is gone.
    const { key } = await Bun.file(join(live, "owner.json")).json()
    expect(key).toBe(keyOf(fresh.CLAUDE_CODE_SESSION_ID))
    // The person may answer in the App after all: `next` names the one command for it.
    await run(["task", "set", "answers=terminal"], fresh)
    const { moves } = await run(["next"], fresh)
    expect(JSON.stringify(moves)).toContain("qualitylayer task set answers=app")
    expect((await run(["next"], fresh)).task).toBe(slug)
    expect(await shown(fresh)).toBe("Alpha flag")
  })

  test("a session in a worktree on the task's branch sees that task", async () => {
    const alpha = await run(
      ["task", "start", "--title", "Alpha flag", "add a --alpha flag"],
      claudeA,
    )
    const slug = alpha.task as string
    // The handoff commits the plan, so a worktree has it.
    await repo.git(["add", "docs"])
    await repo.git(["commit", "--quiet", "-m", "plan"])
    const tree = join(repo.root, "tree")
    await repo.git(["worktree", "add", "--quiet", "-b", "alpha-work", tree])
    // Session A moves into the worktree: its own task, from the shared runtime state.
    const resumed = await run(["next"], claudeA, tree)
    expect(resumed.task, JSON.stringify(resumed).slice(0, 400)).toBe(slug)
    expect(await shown(claudeA, tree)).toBe("Alpha flag")
    // Without a session id the branch decides, as before.
    expect(await shown({}, tree)).toBe("Alpha flag")
  })
})
