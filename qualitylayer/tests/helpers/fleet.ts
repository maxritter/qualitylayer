// A fleet of tasks written straight into a repository and its QualityLayer home, one per step in
// turn (Plan, Implement, Verify checking, Verify turned to the person, then shipped), with the
// documents each step has by then. For the speed checks, which need a home that looks lived in
// without running an agent fifty times. Shipped tasks carry a pull request record so the page has
// something to ask GitHub about.

import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { writePullRequestRecord } from "../../src/core/ship/pr-record.ts"
import { askBatch } from "../../src/core/task/question-batch.ts"
import {
  appendEvent,
  createTask,
  patchReadme,
  type Task,
  taskDocPath,
} from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { writeCardsIn } from "./cardFiles.ts"
import { pullJson } from "./fakeGh.ts"
import { keepRequest, replaceBody, TASK_CARDS, TASK_PLAN, TASK_PLAN_AGENTS } from "./taskDocs.ts"

/**
 * The steps a fleet cycles through, in order: `verify` is Verify checking, `yours` Verify with a
 * judgement that passed (the page is the person's); `shipped` is the pull request's.
 */
export const FLEET_STEPS = ["plan", "implement", "verify", "yours", "shipped"] as const

export type FleetStep = (typeof FLEET_STEPS)[number]

export type FleetTask = { id: string; step: FleetStep; task: Task }

export const FLEET_PULL_URL = "https://github.com/acme/web/pull/412"

/** `count` tasks in the repository `ctx` stands in, the nth at step `n % 5`. */
export async function writeFleet(ctx: Ctx, count: number): Promise<FleetTask[]> {
  const ref = await resolveRepo(ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const fleet: FleetTask[] = []
  for (let n = 0; n < count; n++) {
    const step = FLEET_STEPS[n % FLEET_STEPS.length] as FleetStep
    const task = await createTask(ctx, ref.data, `Fleet task ${n} at ${step}`)
    // The first task stands at Plan with a batch of questions open: the question card.
    if (n === 0)
      await askBatch(ctx, task, {
        id: "fleet-1",
        title: "Fleet questions",
        questions: [1, 2].map((i) => ({
          id: `q${i}`,
          question: `Which way for the fleet's ${i}?`,
          choices: [{ label: "This way" }, { label: "That way" }],
          recommended: 0,
          points: [1],
        })),
      })
    const at = FLEET_STEPS.indexOf(step)
    // The Plan keeps the task's identity frontmatter; its agents' file keeps the request.
    const plan = taskDocPath(task, "plan")
    await ctx.fs.writeFile(plan, replaceBody(await ctx.fs.readFile(plan), TASK_PLAN))
    const agents = plan.replace("01-plan.md", "agents/01-plan.md")
    await ctx.fs.writeFile(agents, keepRequest(await ctx.fs.readFile(agents), TASK_PLAN_AGENTS))
    if (at >= FLEET_STEPS.indexOf("implement")) await writeCardsIn(ctx.fs, task.dir, TASK_CARDS)
    if (step === "yours") {
      await appendEvent(ctx, task, { event: "verify_result", passed: true, iteration: 1 })
      // The person's review reads the change against the base the build started from.
      const head = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"])
      if (head.code === 0) await patchReadme(ctx, task, { base: head.stdout.trim() })
    }
    if (step !== "plan") await patchReadme(ctx, task, { stage: stageOf(step) })
    if (step === "shipped")
      await writePullRequestRecord(ctx, task, {
        url: FLEET_PULL_URL,
        number: 412,
        state: "open",
        head: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
        base: "main",
        branch: "feature/fleet",
        checks: [],
        threads: [],
        changesRequested: false,
        reviewers: [],
        stats: null,
        readAt: 0,
      })
    fleet.push({ id: `${ref.data.id}~${task.slug}`, step, task: { ...task, stage: stageOf(step) } })
  }
  return fleet
}

const stageOf = (step: FleetStep): Task["stage"] => (step === "yours" ? "verify" : step)

/**
 * A `gh` that answers `pr view` after `delayMs`, as GitHub does on a bad day, and keeps one line per
 * call in `calls.txt` beside it. `bin` goes first on PATH; `views()` counts the `pr view` calls.
 */
export function slowGh(dir: string, delayMs: number): { bin: string; views: () => number } {
  const bin = join(dir, "slow-gh")
  mkdirSync(bin, { recursive: true })
  const calls = join(dir, "gh-calls.txt")
  const script = join(bin, "gh")
  writeFileSync(
    script,
    `#!${process.execPath}
import { appendFileSync } from "node:fs"
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(calls)}, args.join(" ") + "\\n")
if (args[0] === "pr" && args[1] === "view") {
  await new Promise((resolve) => setTimeout(resolve, ${delayMs}))
  console.log(${JSON.stringify(JSON.stringify(pullJson()))})
} else process.exit(1)
`,
  )
  chmodSync(script, 0o755)
  return {
    bin,
    views: () => {
      try {
        return readFileSync(calls, "utf8")
          .split("\n")
          .filter((line) => line.startsWith("pr view")).length
      } catch {
        return 0
      }
    },
  }
}

/**
 * What a Playwright fixture runs under Bun (`bun tests/helpers/fleet.ts [--tasks 50]`): a repository
 * and home with the fleet in them, one real task carried to the final approval by the scripted
 * agent, and a `gh` that takes 2 s. It prints one JSON line the fixture reads: where
 * everything is.
 */
if (import.meta.main) {
  const { tmpRepo } = await import("./tmpRepo.ts")
  const { walkTaskTo } = await import("./taskWalk.ts")
  const { realCtx } = await import("../../src/ctx.ts")
  const at = process.argv.indexOf("--tasks")
  const count = at < 0 ? 50 : Number(process.argv[at + 1])
  const repo = await tmpRepo()
  const reviewTitle = "Add a version flag"
  await walkTaskTo(repo, reviewTitle, "final")
  // The walk's Cockpit (it started one to approve the Plan) is this fixture's own: it ends here.
  const lock = await Bun.file(join(repo.home, ".qualitylayer", "cockpit.lock"))
    .json()
    .catch(() => null)
  if (lock?.pid) process.kill(lock.pid, "SIGTERM")
  const gh = slowGh(repo.root, 2_000)
  const env = { ...repo.env, PATH: `${gh.bin}${delimiter}${repo.env.PATH}` }
  // The scripted agent's commands ran in the repository as the system names it (/private/var on a
  // Mac); the fleet is written under the same name, or the home would list every task twice.
  const ctx = realCtx({
    env: { ...env },
    cwd: realpathSync(repo.repo),
  })
  const fleet = await writeFleet(ctx, count)
  console.log(
    JSON.stringify({
      root: repo.root,
      repo: repo.repo,
      home: repo.home,
      env,
      reviewTitle,
      // The first task at each step: the one at Plan holds the question card.
      titles: Object.fromEntries([...fleet].reverse().map((f) => [f.step, f.task.title])),
    }),
  )
}
