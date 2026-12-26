// A repository with a task on it, for the tests of a stop's page: real files, git and records in a
// temporary home.

import { realpathSync } from "node:fs"
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { stageGateHold } from "../../src/core/factory-runtime/stage-hold.ts"
import { open, record } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import type { StopView } from "../../src/core/stop/types.ts"
import { stopViews } from "../../src/core/stop/views.ts"
import { loadTask, registerProject, type Task } from "../../src/core/task/store.ts"
import { type Ctx, type Result, realCtx } from "../../src/ctx.ts"
import { taskDecisionRoute } from "../../src/server/task-decision-route.ts"
import { underItsAgent } from "./processesAbove.ts"
import { replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "./taskDocs.ts"

const roots: string[] = []
export async function cleanWorlds() {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
}

export function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

export const HTML = (words: string) =>
  `<!doctype html><html><head><title>Page</title></head><body><main><h1>${words}</h1><section data-ql-proof></section></main></body></html>`

export async function world() {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "stop-pages-")))
  roots.push(root)
  const cwd = join(root, "repo")
  await mkdir(cwd)
  const ctx = underItsAgent(
    realCtx({
      cwd,
      env: {
        HOME: root,
        QUALITYLAYER_HOME: join(root, "home"),
        PATH: process.env.PATH,
        QUALITYLAYER_NO_COCKPIT: "1",
        QUALITYLAYER_NO_BROWSER: "1",
      },
    }),
  )
  const git = async (...args: string[]) => {
    const who = ["-c", "user.name=t", "-c", "user.email=t@e.x"]
    const ran = await ctx.git.run(cwd, [...who, ...args])
    if (ran.code !== 0) throw new Error(ran.stderr)
    return ran.stdout.trim()
  }
  await git("init", "-q")
  await writeFile(join(cwd, "app.ts"), "export const one = 1\n")
  await git("add", "-A")
  await git("commit", "-qm", "start")
  const repo = unwrap(await resolveRepo(ctx))
  await registerProject(ctx, repo)
  const load = async (slug: string): Promise<Task> => {
    const task = await loadTask(ctx, repo, slug)
    if (!task) throw new Error("Missing task")
    return task
  }
  return { root, cwd, ctx, git, repo, load }
}

export type World = Awaited<ReturnType<typeof world>>

/** Write the page and give it a time of its own, so a later write is later. */
export async function draw(task: Task, stop: string, html: string, at = Date.now()) {
  const file = join(task.dir, "artifacts", `page-${stop}.html`)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, html)
  await utimes(file, at / 1000, at / 1000)
  return file
}

export async function planned(w: World) {
  const started = unwrap(
    await startTaskCmd(w.ctx, ["Add a version flag", "--factory", "ql/standard", "--app"]),
  ) as Record<string, unknown>
  const task = await w.load(String(started.task))
  const plan = join(task.dir, "01-plan.md")
  await writeFile(plan, replaceBody(await w.ctx.fs.readFile(plan), TASK_PLAN))
  await writeFile(join(task.dir, "agents/01-plan.md"), TASK_PLAN_AGENTS)
  return { task, plan, id: `${w.repo.id}~${task.slug}` }
}

export const viewOf = async (ctx: Ctx, task: Task, stop: string): Promise<StopView> => {
  const view = (await stopViews(ctx, task))[stop]
  if (!view) throw new Error(`No stop ${stop}`)
  return view
}

export async function approve(w: World, slug: string) {
  unwrap(await open(w.ctx, await w.load(slug), "01-plan.md"))
  unwrap(await record(w.ctx, await w.load(slug), "approved", { by: "cockpit", force: true }))
  return w.load(slug)
}

/** A bug fix up to its first stop, Reproduce, which waits for the person. */
export async function reproduced(w: World) {
  const started = unwrap(
    await startTaskCmd(w.ctx, ["Clock is off", "--factory", "ql/bugfix", "--app"]),
  ) as Record<string, unknown>
  const task = await w.load(String(started.task))
  const run = async () => {
    const now = await readTaskFactoryRun(w.ctx, task.runtimeDir)
    if (!now) throw new Error("Missing run")
    return now
  }
  const complete = async () => {
    const attempt = String((await run()).executingAttemptId)
    return JSON.stringify(unwrap(await factoryCmd(w.ctx, ["complete", "--attempt", attempt])))
  }
  /** The person's decision as the App posts it; `page` is what stood on their screen. */
  const decide = async (decision: "approved" | "changes-requested", page?: string | null) => {
    const now = await run()
    const hold = stageGateHold(now)
    if (!hold) throw new Error("No gate waits")
    const response = await taskDecisionRoute(
      w.ctx,
      `${w.repo.id}~${task.slug}`,
      ["api", "tasks", "id", "factory-gate"],
      new Request("http://localhost/", {
        method: "POST",
        body: JSON.stringify({
          expectedRevision: now.revision,
          inputId: crypto.randomUUID(),
          decision,
          ...(page === undefined ? {} : { pageDigest: page }),
          ...(decision === "approved" ? {} : { remark: "Again" }),
          gateKey: {
            runId: now.runId,
            attemptId: hold.attempt.attemptId,
            gateId: hold.gate.gateId,
            revisionDigest: hold.gate.revisionDigest,
            candidateDigest: null,
          },
        }),
      }),
      true,
    )
    if (response === null) throw new Error("No decision route")
    return response
  }
  return { task, id: `${w.repo.id}~${task.slug}`, run, complete, decide }
}
