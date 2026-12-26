import { expect, test } from "bun:test"
import { symlink, unlink } from "node:fs/promises"
import { join } from "node:path"
import { NATIVE_AGENTS } from "../../src/core/agents/ids.ts"
import { NATIVE_PEERS_MAX } from "../../src/core/home-caps.ts"
import { repoIdFrom } from "../../src/core/paths.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import {
  adoptPaneBinding,
  bindSession,
  CLAIM_MS,
  claimedByOthers,
  clearTaskBindings,
  keyOf,
  sessionKey,
} from "../../src/core/task/binding.ts"
import {
  bindingIndexDir,
  bindingIndexPath,
  touchBindingIndex,
  workflowBindingPath,
} from "../../src/core/task/binding-index.ts"
import { observedTarget } from "../../src/core/task/bound-target.ts"
import {
  createTask,
  keepAlive,
  resolveBoundTask,
  resolveTask,
  type Task,
  touchSession,
} from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { answerUpgradeWorld } from "../helpers/answer-upgrade.ts"
import { world as realWorld } from "../helpers/lastingWorld.ts"
import { memCtx } from "../helpers/memCtx.ts"

const START = 1_794_916_800_000
const SESSION = "outside-bound-session"
const KEY = keyOf(SESSION)

async function world(env: Record<string, string> = { CLAUDE_CODE_SESSION_ID: SESSION }) {
  const made = memCtx({ repoRoot: "/launch-a", cwd: "/launch-a", env, clockStart: START })
  const repos = ["/launch-a", "/target-b"].map((root) => ({
    root,
    id: repoIdFrom(`${root}/.git`),
    commonDir: `${root}/.git`,
  }))
  for (const repo of repos) {
    await made.ctx.fs.mkdir(repo.root)
    await made.ctx.fs.writeFile(
      join(made.ctx.home, "projects", repo.id, "project.json"),
      JSON.stringify({ ...repo, paths: [repo.root] }),
    )
  }
  made.ctx.git.topLevel = async (where) => repos.find((repo) => repo.root === where)?.root ?? null
  made.ctx.git.commonDir = async (where) =>
    repos.find((repo) => repo.root === where)?.commonDir ?? null
  const [a, b] = repos
  if (!a || !b) throw new Error("Missing target fixture repositories")
  return { ...made, a, b }
}

/** The same context, asked from inside the agent session `SESSION`. */
const inSession = (ctx: Ctx): Ctx => ({
  ...ctx,
  env: {
    ...ctx.env,
    get: (name) =>
      name === "CLAUDE_CODE_SESSION_ID"
        ? SESSION
        : name === "QUALITYLAYER_AGENT"
          ? "claude-code"
          : ctx.env.get(name),
  },
})

test("explicit target validates only its selected checkout without native cwd or project discovery", async () => {
  const w = await world()
  await bindSession(w.ctx, { repoId: w.b.id, slug: "target" })
  const checkout = "/target-b-worktree"
  await w.ctx.fs.mkdir(checkout)
  await w.ctx.fs.writeFile(
    join(w.ctx.home, "projects", w.b.id, "tasks/target/session.json"),
    JSON.stringify({ checkout }),
  )
  w.clock.set(START + 2 * CLAIM_MS)
  const read = w.ctx.fs.readdir
  w.ctx.fs.readdir = async () => {
    throw new Error("Observation must not inventory directories")
  }
  const checked: string[] = []
  w.ctx.git.topLevel = async (where) => {
    checked.push(where)
    return where === checkout ? checkout : null
  }
  w.ctx.git.commonDir = async (where) => {
    checked.push(where)
    return where === checkout ? w.b.commonDir : null
  }
  const target = await observedTarget(w.ctx, KEY)
  expect(target).toMatchObject({
    kind: "bound",
    repo: { id: w.b.id, root: checkout },
    slug: "target",
    generation: START,
  })
  expect(w.ctx.env.cwd()).toBe("/launch-a")
  expect(checked).toEqual([checkout, checkout])
  await touchBindingIndex(w.ctx, KEY, { repoId: w.b.id, slug: "target", at: START })
  expect(
    JSON.parse(await w.ctx.fs.readFile(workflowBindingPath(w.ctx, { repoId: w.b.id }, KEY))).at,
  ).toBe(START)
  expect((await w.ctx.fs.stat?.(bindingIndexPath(w.ctx, KEY)))?.mtimeMs).toBe(w.clock.now())
  w.ctx.fs.readdir = read
})

test("an existing checkout reused by another repository cannot route the bound task", async () => {
  const w = await world()
  await bindSession(w.ctx, { repoId: w.b.id, slug: "target" })
  await w.ctx.fs.writeFile(
    join(w.ctx.home, "projects", w.b.id, "tasks/target/session.json"),
    JSON.stringify({ checkout: w.b.root }),
  )
  expect(await observedTarget(w.ctx, KEY)).toMatchObject({ kind: "bound" })
  w.ctx.git.commonDir = async () => "/replacement/.git"
  expect(await observedTarget(w.ctx, KEY)).toEqual({ kind: "blocked" })
  w.ctx.git.commonDir = async () => null
  expect(await observedTarget(w.ctx, KEY)).toEqual({ kind: "blocked" })
})

test("real Git accepts the selected B worktree and blocks its path after reuse by another repository", async () => {
  const w = await realWorld()
  try {
    const a = await w.repo("launch-a"),
      b = await w.repo("target-b")
    const task = await b.task("Keep the recorded repository identity")
    await bindSession(inSession(b.ctx), task)
    const checkout = join(w.root, "selected-worktree")
    await b.git("worktree", "add", "--detach", checkout, "HEAD")
    await b.ctx.fs.writeFile(join(task.runtimeDir, "session.json"), JSON.stringify({ checkout }))
    expect(await observedTarget(inSession(w.ctxAt(a.dir)), KEY)).toMatchObject({
      kind: "bound",
      repo: { root: checkout, id: b.ref.id },
    })
    await b.git("worktree", "remove", "--force", checkout)
    await b.ctx.fs.mkdir(checkout)
    expect((await b.ctx.git.run(checkout, ["init", "-q", "-b", "main"])).code).toBe(0)
    // A new native hook owns a fresh existing discovery/cache context.
    expect(await observedTarget(inSession(w.ctxAt(a.dir)), KEY)).toEqual({ kind: "blocked" })
  } finally {
    await w.cleanup()
  }
})

test.skipIf(process.platform === "win32")(
  "a registered Git path alias preserves the task ID and cannot route after the alias is reused",
  async () => {
    const w = await realWorld()
    try {
      const launch = await w.repo("native-launch")
      const target = await w.repo("registered-task")
      const alias = join(w.root, "registered-alias")
      await symlink(target.dir, alias, "dir")
      const commonDir = join(alias, ".git")
      const repo = { ...target.ref, id: repoIdFrom(commonDir), commonDir }
      const task = await createTask(w.ctxAt(alias), repo, "Keep the registered path alias")
      const original = w.ctxAt(launch.dir)
      const ctx = {
        ...original,
        env: {
          ...original.env,
          get: (name: string) => (name === "CODEX_THREAD_ID" ? SESSION : original.env.get(name)),
        },
      }
      await bindSession(ctx, task)

      expect(await observedTarget(ctx, KEY)).toMatchObject({ kind: "bound", repo, slug: task.slug })
      await unlink(alias)
      await symlink(launch.dir, alias, "dir")
      expect(await observedTarget(ctx, KEY)).toEqual({ kind: "blocked" })
    } finally {
      await w.cleanup()
    }
  },
)

test("a post-bind cost note keeps the validated generation and index stores only its target", async () => {
  const w = await world()
  const task = { repoId: w.b.id, slug: "target", title: "Do not index task content" }
  await bindSession(w.ctx, task)
  expect(JSON.parse(await w.ctx.fs.readFile(bindingIndexPath(w.ctx, KEY)))).toEqual({
    repoId: w.b.id,
    slug: "target",
    at: START,
  })
  await w.ctx.fs.writeFile(
    join(w.ctx.home, "cost-sessions", `claude-code-${KEY}.ndjson`),
    `${JSON.stringify({ repoId: w.b.id, slug: "target", at: START + 5 })}\n`,
  )
  expect(await observedTarget(w.ctx, KEY)).toMatchObject({
    kind: "bound",
    slug: "target",
    generation: START,
  })
  await w.ctx.fs.remove(bindingIndexPath(w.ctx, KEY))
  expect(await observedTarget(w.ctx, KEY)).toMatchObject({
    kind: "bound",
    slug: "target",
    generation: START,
  })
})

test("legacy running sessions use exact bounded assignment paths and current workflow proof", async () => {
  const w = await world()
  await w.ctx.fs.writeFile(
    workflowBindingPath(w.ctx, { repoId: w.b.id }, KEY),
    JSON.stringify({ slug: "target", at: START + 1000, source: "workflow" }),
  )
  await w.ctx.fs.writeFile(
    join(w.ctx.home, "cost-sessions", `claude-code-${KEY}.ndjson`),
    `${JSON.stringify({ repoId: w.b.id, slug: "target", at: START })}\n`,
  )
  for (let i = 0; i < 1000; i++) w.fs.dirs.add(join(w.ctx.home, "projects", `unrelated-${i}`))
  let reads = 0
  const regular = w.ctx.fs.readRegularFile
  if (!regular) throw new Error("Missing bounded fixture reader")
  w.ctx.fs.readRegularFile = async (...args) => {
    reads++
    return regular(...args)
  }
  w.ctx.fs.readdir = async () => {
    throw new Error("Legacy lookup must not inventory projects")
  }
  w.clock.set(START + 3 * CLAIM_MS)
  expect(await observedTarget(w.ctx, KEY)).toMatchObject({ kind: "bound", slug: "target" })
  expect(reads).toBeLessThanOrEqual(NATIVE_AGENTS.length + 5)
  await w.ctx.fs.writeFile(
    workflowBindingPath(w.ctx, { repoId: w.b.id }, KEY),
    JSON.stringify({ slug: "target", at: START + 1000 }),
  )
  expect(await observedTarget(w.ctx, KEY)).toEqual({ kind: "blocked" })
})

test("rebinding retires prior project membership and a stale index cannot resurrect it", async () => {
  const w = await world()
  await bindSession(w.ctx, { repoId: w.a.id, slug: "old" })
  const stale = await w.ctx.fs.readFile(bindingIndexPath(w.ctx, KEY))
  await w.clock.sleep(1000)
  await bindSession(w.ctx, { repoId: w.b.id, slug: "current" })
  expect(await w.ctx.fs.exists(workflowBindingPath(w.ctx, { repoId: w.a.id }, KEY))).toBe(false)
  await w.ctx.fs.writeFile(bindingIndexPath(w.ctx, KEY), stale)
  expect(await observedTarget(w.ctx, KEY)).toEqual({ kind: "blocked" })
  await bindSession(w.ctx, { repoId: w.b.id, slug: "current" })
  await clearTaskBindings(w.ctx, { repoId: w.b.id, slug: "current" })
  expect(await observedTarget(w.ctx, KEY)).toEqual({ kind: "absent" })
})

test("ambiguous legacy assignments and unrelated native identities grant no target", async () => {
  const w = await world()
  for (const [agent, repo] of [
    ["claude-code", w.a],
    ["codex", w.b],
  ] as const) {
    await w.ctx.fs.writeFile(
      workflowBindingPath(w.ctx, { repoId: repo.id }, KEY),
      JSON.stringify({ slug: "target", at: START, source: "workflow" }),
    )
    await w.ctx.fs.writeFile(
      join(w.ctx.home, "cost-sessions", `${agent}-${KEY}.ndjson`),
      `${JSON.stringify({ repoId: repo.id, slug: "target", at: START })}\n`,
    )
  }
  expect(await observedTarget(w.ctx, KEY)).toEqual({ kind: "blocked" })
  expect(await observedTarget(w.ctx, keyOf("unrelated-sonar-session"))).toEqual({ kind: "absent" })
})

test("pane adoption adds the native index and retirement clears both identities", async () => {
  const w = await world({ QUALITYLAYER_AGENT: "copilot", TERM_SESSION_ID: "pane" })
  const pane = sessionKey(w.ctx.env)
  if (!pane) throw new Error("Missing pane fixture")
  await bindSession(w.ctx, { repoId: w.b.id, slug: "target" })
  await adoptPaneBinding(w.ctx, w.b.id, SESSION)
  expect(await observedTarget(w.ctx, KEY)).toMatchObject({ kind: "bound", slug: "target" })
  await clearTaskBindings(w.ctx, { repoId: w.b.id, slug: "target" })
  expect(await w.ctx.fs.exists(bindingIndexPath(w.ctx, KEY))).toBe(false)
  expect(await w.ctx.fs.exists(bindingIndexPath(w.ctx, pane))).toBe(false)
})

test("all-active capacity fails before session/claim writes while existing keys can rebind", async () => {
  const w = await world()
  for (let i = 0; i < NATIVE_PEERS_MAX; i++) {
    const key = i.toString(16).padStart(16, "0")
    await w.ctx.fs.writeFile(
      bindingIndexPath(w.ctx, key),
      JSON.stringify({ repoId: w.a.id, slug: `active-${i}`, at: START }),
    )
    await w.ctx.fs.writeFile(
      workflowBindingPath(w.ctx, { repoId: w.a.id }, key),
      JSON.stringify({ slug: `active-${i}`, at: START, source: "workflow" }),
    )
  }
  const staleGeneration = "0000000000000000",
    changedTarget = "0000000000000001"
  await w.ctx.fs.writeFile(
    workflowBindingPath(w.ctx, { repoId: w.a.id }, staleGeneration),
    JSON.stringify({ slug: "active-0", at: START + 1, source: "workflow" }),
  )
  await w.ctx.fs.writeFile(
    workflowBindingPath(w.ctx, { repoId: w.a.id }, changedTarget),
    JSON.stringify({ slug: "current-task", at: START + 2, source: "workflow" }),
  )
  await w.ctx.fs.writeFile(
    join(w.ctx.home, "cost-sessions", `claude-code-${changedTarget}.ndjson`),
    `${JSON.stringify({ repoId: w.a.id, slug: "current-task", at: START + 3 })}\n`,
  )
  w.clock.set(START + 100)
  const runtimeDir = join(w.ctx.home, "projects", w.b.id, "tasks", "new")
  const task = {
    runtimeDir,
    repoRoot: w.b.root,
    repoId: w.b.id,
    slug: "new",
    stage: "plan",
  } as Task
  await expect(touchSession(w.ctx, task, "claude-code")).rejects.toThrow("binding storage is full")
  expect(JSON.parse(await w.ctx.fs.readFile(bindingIndexPath(w.ctx, staleGeneration)))).toEqual({
    repoId: w.a.id,
    slug: "active-0",
    at: START + 1,
  })
  expect(JSON.parse(await w.ctx.fs.readFile(bindingIndexPath(w.ctx, changedTarget)))).toEqual({
    repoId: w.a.id,
    slug: "current-task",
    at: START + 2,
  })
  const ambiguousHint = JSON.stringify({ repoId: w.a.id, slug: "active-1", at: START })
  await w.ctx.fs.writeFile(bindingIndexPath(w.ctx, changedTarget), ambiguousHint)
  await w.ctx.fs.writeFile(
    join(w.ctx.home, "cost-sessions", `codex-${changedTarget}.ndjson`),
    `${JSON.stringify({ repoId: w.b.id, slug: "other-task", at: START + 3 })}\n`,
  )
  await w.ctx.fs.writeFile(
    workflowBindingPath(w.ctx, { repoId: w.b.id }, changedTarget),
    JSON.stringify({ slug: "other-task", at: START + 2, source: "workflow" }),
  )
  await expect(touchSession(w.ctx, task, "claude-code")).rejects.toThrow("binding storage is full")
  expect(await w.ctx.fs.readFile(bindingIndexPath(w.ctx, changedTarget))).toBe(ambiguousHint)
  expect(
    JSON.parse(
      await w.ctx.fs.readFile(workflowBindingPath(w.ctx, { repoId: w.b.id }, changedTarget)),
    ).slug,
  ).toBe("other-task")
  const commandTask = await createTask(w.ctx, w.a, "Admission must be visible")
  const command = {
    ...w.ctx,
    env: {
      ...w.ctx.env,
      get: (name: string) =>
        name === "QUALITYLAYER_TASK" ? commandTask.slug : w.ctx.env.get(name),
    },
  }
  await expect(keepAlive(command, "command")).rejects.toThrow("binding storage is full")
  expect(await w.ctx.fs.exists(join(commandTask.runtimeDir, "session.json"))).toBe(false)
  expect(await w.ctx.fs.exists(join(runtimeDir, "session.json"))).toBe(false)
  expect(await w.ctx.fs.exists(workflowBindingPath(w.ctx, { repoId: w.b.id }, KEY))).toBe(false)
  await w.ctx.fs.remove(workflowBindingPath(w.ctx, { repoId: w.a.id }, "0000000000000000"))
  await bindSession(w.ctx, { repoId: w.b.id, slug: "new" })
  expect(
    (await w.ctx.fs.entries(bindingIndexDir(w.ctx))).filter((entry) =>
      entry.name.endsWith(".json"),
    ),
  ).toHaveLength(NATIVE_PEERS_MAX)
  await bindSession(w.ctx, { repoId: w.b.id, slug: "rebound" })
  expect(await observedTarget(w.ctx, KEY)).toMatchObject({ kind: "bound", slug: "rebound" })
})

test("a failed index publication restores prior binding authority", async () => {
  const w = await world()
  await bindSession(w.ctx, { repoId: w.a.id, slug: "prior" })
  const before = await w.ctx.fs.readFile(bindingIndexPath(w.ctx, KEY))
  const write = w.ctx.fs.atomicWrite
  let fail = true
  w.ctx.fs.atomicWrite = async (path, text) => {
    if (path === bindingIndexPath(w.ctx, KEY) && fail) {
      fail = false
      throw new Error("Synthetic index publication failure")
    }
    return write(path, text)
  }
  await expect(bindSession(w.ctx, { repoId: w.b.id, slug: "new" })).rejects.toThrow(
    "publication failure",
  )
  expect(await w.ctx.fs.readFile(bindingIndexPath(w.ctx, KEY))).toBe(before)
  expect(await observedTarget(w.ctx, KEY)).toMatchObject({ kind: "bound", slug: "prior" })
  expect(await w.ctx.fs.exists(workflowBindingPath(w.ctx, { repoId: w.b.id }, KEY))).toBe(false)
})

test("a session whose task was archived is not one of the task that is left", async () => {
  const w = await realWorld()
  try {
    const repo = await w.repo("one")
    const [mine, other] = [await repo.task("Mine"), await repo.task("Someone else's")]
    const ctx = inSession(repo.ctx)
    await bindSession(ctx, mine)
    expect((await resolveBoundTask(ctx, repo.ref))?.slug).toBe(mine.slug)
    await setArchived(ctx, mine, true)
    // A last command of the session can note it again after the archive let it go.
    await bindSession(ctx, mine)
    // A command still finds the only open task; the session itself belongs to none.
    expect((await resolveTask(ctx, repo.ref))?.slug).toBe(other.slug)
    expect(await resolveBoundTask(ctx, repo.ref)).toBeNull()
  } finally {
    await w.cleanup()
  }
})

test("a task another session took up lately is its own for twelve hours", async () => {
  const w = await answerUpgradeWorld({ CLAUDE_CODE_SESSION_ID: SESSION })
  await bindSession(w.ctx, w.task)
  const claimed = async (key: string) => [...(await claimedByOthers(w.ctx, w.repo.id, key))]
  expect(await claimed("someone-else")).toEqual([w.task.slug])
  expect(await claimed(KEY)).toEqual([])
  w.clock.set(w.clock.now() + CLAIM_MS)
  expect(await claimed("someone-else")).toEqual([])
})
