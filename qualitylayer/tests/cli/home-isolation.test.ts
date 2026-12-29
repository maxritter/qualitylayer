import { afterEach, beforeAll, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { boundSlug, keyOf } from "../../src/core/task/binding.ts"
import { loadTask, readSession } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { entitle } from "../helpers/entitled.ts"
import { walkTaskTo } from "../helpers/taskWalk.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
beforeAll(ensureBuilt)
afterEach(() => repo?.cleanup())

test("a separate hook home follows its explicitly joined task in a shared checkout", async () => {
  repo = await tmpRepo()
  const started = await repo.run(["task", "start", "Follow the planning task from another home"])
  expect(started.json.ok).toBe(true)
  const slug = String(started.json.task)
  const hookHome = join(repo.root, "ql-verify-hook-home")
  await mkdir(hookHome)
  entitle(hookHome)
  const env = {
    ...repo.env,
    HOME: hookHome,
    QUALITYLAYER_HOME: join(hookHome, ".qualitylayer"),
    CLAUDE_CODE_SESSION_ID: "ql-verify-hook-session",
  }
  // Taking the planning task over continues it: its text, no build before approval.
  const joined = await repo.run(["task", "takeover", slug], { env })
  expect(joined.json).toMatchObject({ ok: true, phase: "task" })
  const hook = await repo.run(["hook", "activity"], {
    env,
    input: JSON.stringify({
      cwd: repo.repo,
      session_id: "ql-verify-hook-session",
      tool_name: "Read",
    }),
  })
  expect(hook.code).toBe(0)
  const ctx = realCtx({ env, cwd: realpathSync(repo.repo) })
  const resolved = await resolveRepo(ctx)
  if (!resolved.ok) throw new Error("missing fixture repo")
  const task = await loadTask(ctx, resolved.data, slug)
  if (task === null) throw new Error("missing fixture task")
  const session = await readSession(ctx, task)
  expect(session).toMatchObject({ agent: "claude-code", checkout: realpathSync(repo.repo) })
  expect(task.runtimeDir.startsWith(env.QUALITYLAYER_HOME)).toBe(true)
})

test("joining from another home cannot borrow the original home's build admission", async () => {
  repo = await tmpRepo()
  const { slug } = await walkTaskTo(repo, "ql-verify-home-replay", "implement")
  const hookHome = join(repo.root, "ql-verify-hook-home")
  await mkdir(hookHome)
  entitle(hookHome)
  const env = {
    ...repo.env,
    HOME: hookHome,
    QUALITYLAYER_HOME: join(hookHome, ".qualitylayer"),
    CLAUDE_CODE_SESSION_ID: "ql-verify-hook-session",
  }
  await repo.run(["task", "takeover", slug], { env })
  const joined = await repo.run(["done", "--task", slug], { env })
  expect(joined.json).toMatchObject({ ok: false, error: { code: "state_mismatch" } })
  const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  const resolved = await resolveRepo(ctx)
  if (!resolved.ok) throw new Error("missing original fixture repo")
  const original = await loadTask(ctx, resolved.data, slug)
  expect(original?.stage).toBe("implement")
  expect(original?.runtimeDir.startsWith(join(repo.home, ".qualitylayer"))).toBe(true)
})

test("a session that only asks about or waits on a named task is not bound to it", async () => {
  repo = await tmpRepo()
  const started = await repo.run(["task", "start", "A task a coordinator asks about"])
  expect(started.json.ok).toBe(true)
  const slug = String(started.json.task)
  const env = { ...repo.env, CLAUDE_CODE_SESSION_ID: "ql-coordinator-session" }
  const ctx = realCtx({ env, cwd: realpathSync(repo.repo) })
  const resolved = await resolveRepo(ctx)
  if (!resolved.ok) throw new Error("missing fixture repo")
  const bound = () => boundSlug(ctx, resolved.data.id, keyOf("ql-coordinator-session"))
  const batch = join(repo.root, "coordinator-batch.json")
  await writeFile(
    batch,
    JSON.stringify({
      id: "c1",
      questions: [
        {
          id: "q1",
          question: "Which?",
          choices: [{ label: "A" }, { label: "B" }],
          points: [],
        },
      ],
    }),
  )
  const asked = await repo.run(["question", "ask", "--batch", "--file", batch, "--task", slug], {
    env,
  })
  expect(asked.json.ok).toBe(true)
  const polled = await repo.run(["question", "poll", "--task", slug], { env })
  expect(polled.code).toBe(0)
  expect(bound()).toBeNull()
  // A command that takes the task's work still joins it (4276623a9).
  const joined = await repo.run(["task", "takeover", slug], { env })
  expect(joined.json.ok).toBe(true)
  expect(bound()).toBe(slug)
})
