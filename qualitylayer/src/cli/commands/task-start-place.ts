// `task start --plan --branch <name> | --worktree`: the App's New task start. The local server makes
// the branch or worktree first and allocates the task in it, so nothing is created in this checkout.

import { basename } from "node:path"
import { isNativeAgent, type NativeAgent } from "../../core/agents/ids.ts"
import { readConfig } from "../../core/config.ts"
import type { Config } from "../../core/config-values.ts"
import type { LinkedRequest } from "../../core/integrations/start.ts"
import {
  SHARED_DESIGN_ASK,
  SHARED_DESIGN_FILE,
} from "../../core/interaction-docs/attachment-rules.ts"
import type { Incoming } from "../../core/interaction-docs/attachments.ts"
import { type RepoRef, resolveBoundRepo } from "../../core/paths.ts"
import { parseProductStoryLink } from "../../core/product/story-link.ts"
import { plannerSpec } from "../../core/review/planners.ts"
import type { RunPurpose } from "../../core/run/contracts.ts"
import { branchPrefix, worktreeName } from "../../core/run/worktree-plan.ts"
import { checkOriginal, PASTED_PLAN_FILE, planInput } from "../../core/task/adoption.ts"
import { resolveTaskLaunch } from "../../core/task/factory-start.ts"
import { registerProject, type Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { launchFiles, launchPlace, launchProblem, startBody } from "./launch-options.ts"
import { askServer } from "./local-server.ts"
import { requireTask } from "./shared.ts"
import type { ParsedTaskStart } from "./task-start-args.ts"
import { planningModel } from "./task-start-plan.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

type NewTask = Extract<RunPurpose, { kind: "new-task" }>

/** The words of a task that starts from the person's own plan, as the App sends them. */
const EXISTING_PLAN = "Implement the existing plan I attached."

/** The person's own plan as the launch file the server adopts it from. */
async function planFile(
  ctx: Ctx,
  repo: RepoRef,
  source: ParsedTaskStart["source"],
): Promise<Result<Incoming[]>> {
  if (source === undefined) return ok([])
  const read = await planInput(ctx, repo, source)
  if (!read.ok) return read
  const checked = checkOriginal(read.data.bytes, read.data.name)
  if (!checked.ok) return checked
  return ok([{ name: read.data.name ?? PASTED_PLAN_FILE, bytes: read.data.bytes }])
}

/** The factory and parameters named on the command line; the saved default needs none. */
async function chosenFactory(ctx: Ctx, repo: RepoRef, input: ParsedTaskStart) {
  if (!input.factoryId && !input.gateMode && input.params.length === 0) return {}
  return { factory: (await resolveTaskLaunch(ctx, repo, {})).factory }
}

/** What the server is asked: the words, or whose plan or page it starts from with the words beside it. */
function requestOf({ said, shared }: ParsedTaskStart, plan: string | undefined): string {
  if (plan !== undefined) return EXISTING_PLAN
  return shared ? `${SHARED_DESIGN_ASK} ${said}`.trim() : said
}

/** The page someone shared, whole, as the launch file the server keeps in the task. */
const designFile = ({ shared }: ParsedTaskStart): Incoming[] =>
  shared ? [{ name: SHARED_DESIGN_FILE, bytes: new TextEncoder().encode(shared.html) }] : []

function purposeOf(input: ParsedTaskStart, linked: LinkedRequest | undefined, plan?: string) {
  const title = input.title ?? linked?.title
  const type = linked?.type ?? input.chosenType
  return {
    kind: "new-task",
    request: requestOf(input, plan),
    ...(title !== undefined ? { title } : {}),
    type,
    ...(linked !== undefined ? { from: linked.from } : {}),
    ...(plan !== undefined ? { fromPlan: plan } : {}),
    ...(input.shared ? { design: SHARED_DESIGN_FILE } : {}),
  } satisfies NewTask
}

/** An existing plan alone waits on Home; with `--plan` its planning agent starts on it. */
const choosesLaunch = ({ launch, plan, source }: ParsedTaskStart): boolean =>
  (plan && source !== undefined) ||
  launch.attach.length > 0 ||
  [launch.model, launch.effort, launch.branch, launch.worktree].some((value) => value !== undefined)

export type LaunchChoice = { agent: NativeAgent; config: Config; files: Incoming[] }

/** The agent `--plan` starts and its files, checked before any task is made; null without choices. */
export async function launchChoice(
  ctx: Ctx,
  input: ParsedTaskStart,
): Promise<Result<LaunchChoice | null>> {
  if (!choosesLaunch(input)) return ok(null)
  const { launch } = input
  const config = await readConfig(ctx)
  const agent = input.agent ?? config.planning.defaults.agent
  if (!isNativeAgent(agent)) return bad("Name the agent that plans with --agent <id>.")
  const problem = launchProblem(agent, launch)
  if (problem !== null) return bad(problem)
  const files = await launchFiles(ctx, launch.attach)
  return files.ok ? ok({ agent, config, files: files.data }) : files
}

/** The task is made where it will work. A plan of the person's own has only this way to start its agent. */
export function serverStart(input: ParsedTaskStart, choice: LaunchChoice | null) {
  const { branch, worktree } = input.launch
  const elsewhere = branch !== undefined || worktree !== undefined || input.source !== undefined
  return elsewhere ? choice : null
}

type Chosen = LaunchChoice & { linked: LinkedRequest | undefined }

async function newPlaceRequest(ctx: Ctx, input: ParsedTaskStart, chosen: Chosen) {
  const { agent, config, linked } = chosen
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  const plan = await planFile(ctx, repo.data, input.source)
  if (!plan.ok) return plan
  const purpose = purposeOf(input, linked, plan.data[0] && basename(plan.data[0].name))
  const place = launchPlace(input.launch, {
    checkout: repo.data.root,
    name: worktreeName(purpose.title ?? (input.said || input.shared?.start.about.title) ?? ""),
    prefix: branchPrefix(purpose.type),
  })
  if (!place.ok) return place
  await registerProject(ctx, repo.data)
  const request = {
    agent,
    purpose,
    allocateTask: true,
    cwd: repo.data.root,
    ...place.data,
    settings: { answers: "app" as const, ...planningModel(config, agent, input.launch) },
    ...(input.planners.length > 0 ? { planners: input.planners } : {}),
    ...(await chosenFactory(ctx, repo.data, input)),
    idempotencyKey: crypto.randomUUID(),
  }
  return ok(startBody(request, [...plan.data, ...designFile(input), ...chosen.files]))
}

export async function startInNewPlace(
  ctx: Ctx,
  input: ParsedTaskStart,
  chosen: Chosen,
): Promise<Result<unknown>> {
  if (chosen.linked && parseProductStoryLink(chosen.linked.from) !== null)
    return bad("A Product story starts in its own checkout: drop --branch and --worktree.")
  const request = await newPlaceRequest(ctx, input, chosen)
  if (!request.ok) return request
  const started = await askServer(ctx, "/api/agent-runs", request.data)
  if (!started.ok) return started
  const run = started.data as { id?: string; task?: string; branch?: string; worktreePath?: string }
  const slug = run.task?.split("~").at(-1)
  return ok({
    task: slug,
    id: run.task,
    step: "plan",
    planning: "started",
    run: run.id,
    branch: run.branch,
    ...(run.worktreePath ? { worktree: run.worktreePath } : {}),
    ...(input.planners.length > 0 ? { planners: input.planners.map(plannerSpec) } : {}),
  })
}

/** The task a script just started, by its slug. */
export async function requireTaskNamed(ctx: Ctx, slug: string): Promise<Task | null> {
  const found = await requireTask({
    ...ctx,
    env: {
      cwd: ctx.env.cwd,
      get: (name) => (name === "QUALITYLAYER_TASK" ? slug : ctx.env.get(name)),
    },
  })
  return found.ok ? found.data : null
}
