// An approved Plan's build in a session of its own: what `build start --agent | --fresh` and
// `build schedule` start, with the choices and defaults of the App's Start the build.

import { AGENT_NAMES, isNativeAgent } from "../../core/agents/ids.ts"
import { AGENT_OWN } from "../../core/agents/model-values.ts"
import { readConfig } from "../../core/config.ts"
import type { Config } from "../../core/config-values.ts"
import { startDefaults } from "../../core/handoff/start-values.ts"
import { approvalFirst, approvedPlan, waitsForBuild } from "../../core/next-build.ts"
import { resolveRepo } from "../../core/paths.ts"
import { aboutTask } from "../../core/run/asked-about.ts"
import type { StartRequest } from "../../core/run/contracts.ts"
import { personAsked, whoDecides } from "../../core/run/person-asked.ts"
import { isPlanningRunRecord } from "../../core/run/promote-build.ts"
import { BUILD_BRANCH_PREFIX, buildName } from "../../core/run/worktree-plan.ts"
import { registerProject, type Task } from "../../core/task/store.ts"
import { taskFlow } from "../../core/task-flow.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { buildFreshStartRequest } from "../../server/plan-handover.ts"
import { taskRunsSorted } from "../../server/task-wake.ts"
import { type LaunchOptions, launchAgent, launchPlace, launchProblem } from "./launch-options.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

/** The approved Plan whose build nobody has started: the task named, else the only one. */
async function planToStart(ctx: Ctx): Promise<Result<Task>> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  await registerProject(ctx, repo.data)
  const picked = await approvedPlan(ctx, repo.data)
  if (!picked.ok || (await waitsForBuild(ctx, picked.data, null))) return picked
  const { slug, stage } = picked.data
  if (stage === "plan") return approvalFirst(ctx, picked.data)
  return bad(
    `${slug} has no approved Plan waiting for its build; its build has started or it is over. \`qualitylayer sessions list\` shows the sessions.`,
  )
}

/**
 * Whether a new branch may be made while another session works in the checkout: a person's own choice
 * at their terminal, or their words. Without them the server refuses when somebody works there.
 */
async function mayStartAnyway(
  ctx: Ctx,
  task: Task,
  quote: string | undefined,
): Promise<Result<boolean>> {
  const what = "changes the branch of a checkout another session works in"
  if (quote === undefined) {
    const caller = whoDecides(ctx, what)
    return ok(caller.ok && caller.data === null)
  }
  const asked = await personAsked(ctx, { quote, what, about: aboutTask(ctx, task) })
  return asked.ok ? ok(true) : asked
}

export type BuildLaunch = { task: Task; id: string; request: StartRequest }

/** The agent that builds: the one named, else the task's Builder, as after an approval in the App. */
async function builderFor(ctx: Ctx, config: Config, task: Task, options: LaunchOptions) {
  const named = launchAgent(options.agent)
  if (!named.ok) return named
  const planner = taskRunsSorted(ctx, task).find(isPlanningRunRecord)
  const preset = named.data ? null : await buildFreshStartRequest(ctx, task, planner)
  const agent = named.data ?? preset?.agent
  if (!isNativeAgent(agent))
    return bad("No agent is set for the build: name one with --agent <id>.")
  if (!config.agents[agent].enabled) return bad(`${AGENT_NAMES[agent]} is turned off in Settings.`)
  const problem = launchProblem(agent, options)
  return problem === null ? ok({ agent, preset: preset?.settings }) : bad(problem)
}

/** Where it builds, as the start request says it. */
async function placeFor(ctx: Ctx, task: Task, options: LaunchOptions, asked: string | undefined) {
  const place = launchPlace(options, {
    checkout: task.repoRoot,
    name: buildName(task.slug),
    prefix: BUILD_BRANCH_PREFIX,
  })
  if (!place.ok || place.data.works !== "branch") return place
  const anyway = await mayStartAnyway(ctx, task, asked)
  if (!anyway.ok) return anyway
  return ok({ ...place.data, ...(anyway.data ? { startAnyway: true } : {}) })
}

export async function buildLaunch(
  ctx: Ctx,
  options: LaunchOptions,
  asked: string | undefined,
): Promise<Result<BuildLaunch>> {
  const picked = await planToStart(ctx)
  if (!picked.ok) return picked
  const task = picked.data
  const config = await readConfig(ctx)
  const builder = await builderFor(ctx, config, task, options)
  if (!builder.ok) return builder
  const place = await placeFor(ctx, task, options, asked)
  if (!place.ok) return place
  const { agent, preset } = builder.data
  const small = (await taskFlow(ctx, task)).flow.light === true
  const defaults = startDefaults(config, agent, small, options.workers)
  const model = options.model ?? preset?.model ?? defaults.model
  const id = `${task.repoId}~${task.slug}`
  return ok({
    task,
    id,
    request: {
      agent,
      purpose: { kind: "task", task: id },
      cwd: task.repoRoot,
      settings: {
        answers: "app",
        // The agent's own default keeps the model it planned on.
        ...(model === AGENT_OWN ? {} : { model }),
        effort: options.effort ?? preset?.effort ?? defaults.effort,
      },
      workers: defaults.workers,
      ...place.data,
      idempotencyKey: crypto.randomUUID(),
    },
  })
}

/** What a reply says of the choices, without the defaults the agent decides itself. */
export const launchReply = ({ task, request }: BuildLaunch) => ({
  task: task.slug,
  agent: request.agent,
  ...(request.settings?.model ? { model: request.settings.model } : {}),
  ...(request.settings?.effort ? { effort: request.settings.effort } : {}),
  ...(request.workers ? { workers: request.workers } : {}),
  works: request.works,
  ...(request.branch ? { branch: request.branch } : {}),
  ...(request.worktreePath ? { worktree: request.worktreePath } : {}),
})
