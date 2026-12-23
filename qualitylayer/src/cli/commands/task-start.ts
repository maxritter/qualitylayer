// `qualitylayer task start` execution.

import { detectAgent } from "../../core/agents/detect.ts"
import { AGENT_NAMES } from "../../core/agents/ids.ts"
import { withStoryStart } from "../../core/board/story.ts"
import { readConfig } from "../../core/config.ts"
import { canonicalFactoryId, loadFactoryForCheckout } from "../../core/factory/discovery.ts"
import {
  normalizeControls,
  parseAssignments,
  validateLaunchParameters,
} from "../../core/factory/overlay-defaults.ts"
import { checkoutIdOf } from "../../core/factory-runtime/paths.ts"
import {
  keepLink,
  type LinkedRequest,
  linkedRequest,
  taskFromLink,
} from "../../core/integrations/start.ts"
import type { Incoming } from "../../core/interaction-docs/attachments.ts"
import { taskStart } from "../../core/next.ts"
import { type RepoRef, resolveBoundRepo } from "../../core/paths.ts"
import { parseProductStoryLink } from "../../core/product/story-link.ts"
import {
  type ExtraPlanner,
  plannerSpec,
  validatePlanners,
  writePlanners,
} from "../../core/review/planners.ts"
import { installedAgents } from "../../core/review/vendors.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import { withPlanPresentation } from "../../core/run/presentation.ts"
import { sessionKey } from "../../core/task/binding.ts"
import { withTaskLaunch } from "../../core/task/factory-start.ts"
import { readmePath, type Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { defaultFactoryFor } from "../../server/factory-control.ts"
import { stdinBytes, withTaskExtras } from "./next.ts"
import { type ParsedTaskStart, parseTaskStartArgs } from "./task-start-args.ts"
import {
  type LaunchChoice,
  launchChoice,
  requireTaskNamed,
  serverStart,
  startInNewPlace,
} from "./task-start-place.ts"
import { boundRunRefusal, startPlanning } from "./task-start-plan.ts"

async function attachStartMetadata(
  ctx: Ctx,
  slug: string,
  linked: LinkedRequest | undefined,
  planners: ExtraPlanner[],
): Promise<Task | null> {
  const named = await requireTaskNamed(ctx, slug)
  if (named !== null && linked !== undefined) await keepLink(ctx, named, linked.from)
  if (named !== null && planners.length > 0) await writePlanners(ctx, named, planners)
  return named
}

async function resolveLinkedStart(
  ctx: Ctx,
  parsed: ParsedTaskStart,
  script: boolean,
): Promise<Result<{ linked?: LinkedRequest; already?: Result<unknown> }>> {
  if (parsed.from === undefined) return ok({})
  const read = await linkedRequest(ctx, parsed.from, parsed.said, {
    ...(parsed.explicitType ? { type: parsed.chosenType } : {}),
    ...(parsed.title !== undefined ? { title: parsed.title } : {}),
  })
  if (!read.ok) return read
  const linked = read.data
  if (script || parseProductStoryLink(linked.from) !== null) {
    // One link, one task: product stories and script launches return the open task already started.
    const repo = await resolveBoundRepo(ctx)
    const existing = repo.ok ? await taskFromLink(ctx, repo.data, linked.from) : null
    if (existing !== null) {
      return ok({
        already: ok({
          task: existing.slug,
          id: `${existing.repoId}~${existing.slug}`,
          title: existing.title,
          step: existing.stage,
          from: linked.from,
          already: true,
          message: `${existing.slug} already started from this link; nothing new was started.`,
          then: `qualitylayer status --json --task ${existing.slug}`,
        }),
      })
    }
  }
  return ok({ linked })
}

type StartLaunch = {
  files: Incoming[]
  input: ParsedTaskStart
  linked: LinkedRequest | undefined
  request: string
  options: Parameters<typeof taskStart>[2]
  replyExtras: Record<string, unknown>
}

function buildLaunch(
  input: ParsedTaskStart,
  linked: LinkedRequest | undefined,
  script: boolean,
  files: Incoming[] = [],
): StartLaunch {
  const title = input.title ?? linked?.title
  const linkReply = linked
    ? {
        from: linked.from,
        ...(linked.ticket ? { ticket: linked.ticket } : {}),
        ...(linked.unread ? { unread: linked.unread } : {}),
      }
    : {}
  const plannersReply =
    input.planners.length > 0 ? { planners: input.planners.map(plannerSpec) } : {}
  return {
    files,
    input,
    linked,
    request: linked?.request ?? input.said,
    options: {
      type: linked?.type ?? input.chosenType,
      ...(title !== undefined ? { title } : {}),
      ...(input.answers !== undefined ? { answers: input.answers } : {}),
      ...(input.source !== undefined ? { fromPlan: input.source } : { script }),
    },
    replyExtras: { ...linkReply, ...plannersReply },
  }
}

function startManagedTask(ctx: Ctx, launch: StartLaunch): Promise<Result<unknown>> {
  return withManagedRunNext(
    ctx,
    [],
    async (bound) => {
      // A run bound to a task refuses a new request before any folder is written.
      if (launch.input.source === undefined) {
        const refusal = await boundRunRefusal(bound, launch.request)
        if (refusal !== null) return refusal
      }
      const started = await withTaskExtras(
        bound,
        await taskStart(bound, launch.request, launch.options),
      )
      if (!started.ok) return started
      if (launch.linked !== undefined || launch.input.planners.length > 0)
        await attachStartMetadata(
          bound,
          String(started.data.task ?? ""),
          launch.linked,
          launch.input.planners,
        )
      return ok({ ...withPlanPresentation(bound, started.data), ...launch.replyExtras })
    },
    { allowRebindFromClosed: true },
  )
}

async function startScriptTask(ctx: Ctx, launch: StartLaunch): Promise<Result<unknown>> {
  const started = await taskStart(ctx, launch.request, launch.options)
  if (!started.ok) return started
  // The task exists either way; planning starts only when asked for and the server takes it.
  const named = await attachStartMetadata(
    ctx,
    String(started.data.task),
    launch.linked,
    launch.input.planners,
  )
  const planning =
    launch.input.plan && named !== null
      ? await startPlanning(ctx, named, {
          ...launch.input.launch,
          agent: launch.input.agent,
          files: launch.files,
        })
      : { planning: "waiting" as const }
  const template =
    launch.input.gateMode && named?.layout === "factory-v1"
      ? await ctx.fs.readFile(readmePath(named))
      : undefined
  return ok({
    ...started.data,
    ...launch.replyExtras,
    ...planning,
    ...(template ? { template } : {}),
  })
}

/** `--param` pairs typed and checked against the factory the task will start with. */
export async function launchParameters(
  ctx: Ctx,
  repo: RepoRef,
  factoryId: string | undefined,
  pairs: readonly string[],
) {
  const id = canonicalFactoryId(factoryId ?? (await defaultFactoryFor(ctx, repo.id)))
  const { spec } = await loadFactoryForCheckout(ctx, repo.root, {
    projectId: repo.id,
    checkoutId: checkoutIdOf(repo.root),
    factoryId: id,
  })
  return validateLaunchParameters(spec, normalizeControls(parseAssignments(spec, pairs)))
}

/**
 * `task start "<request>"`: a task at Plan. An agent's session gets the Plan's brief and owns the
 * task; a script (no agent session, or `--plan`) gets the task's names and it waits on Home, where
 * `--plan` also asks the local server to start the planning agent. `--from-plan <file|->` starts it
 * from the person's own plan, kept as given.
 */
export async function startTaskCmd(
  ctx: Ctx,
  words: string[],
  readStdin: () => Promise<Uint8Array> = stdinBytes,
): Promise<Result<unknown>> {
  const parsed = await parseTaskStartArgs(words, readStdin)
  if (!parsed.ok) return parsed
  const input = parsed.data
  const launched = await launchContext(ctx, input)
  if (!launched.ok) return launched
  const scoped = launched.data
  const story = input.from && parseProductStoryLink(input.from)
  if (story) {
    const repo = await resolveBoundRepo(scoped)
    if (!repo.ok) return repo
    return withStoryStart(scoped, repo.data, story.canonical, () => executeStart(scoped, input))
  }
  return executeStart(scoped, input)
}

/** The context carrying the chosen factory, gate mode and parameters; as given when none is chosen. */
async function launchContext(ctx: Ctx, input: ParsedTaskStart): Promise<Result<Ctx>> {
  if (!input.factoryId && !input.gateMode && input.params.length === 0) return ok(ctx)
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  try {
    const parameters =
      input.params.length > 0
        ? await launchParameters(ctx, repo.data, input.factoryId, input.params)
        : undefined
    return ok(
      await withTaskLaunch(ctx, repo.data, { ...input, ...(parameters ? { parameters } : {}) }),
    )
  } catch (cause) {
    return err({
      code: "bad_args",
      message: cause instanceof Error ? cause.message : String(cause),
    })
  }
}

/**
 * An extra planner on the agent that plans the task, or on one this computer cannot start, refused
 * as the App's start refuses it: either would never read the Plan.
 */
async function plannersRefusal(
  ctx: Ctx,
  input: ParsedTaskStart,
  script: boolean,
): Promise<Result<never> | null> {
  if (input.planners.length === 0) return null
  const own = input.plan
    ? (input.agent ?? (await readConfig(ctx)).planning.defaults.agent)
    : script
      ? undefined
      : detectAgent(ctx.env)
  const checked = validatePlanners(input.planners, own)
  if (typeof checked === "string") return err({ code: "bad_args", message: checked })
  const installed = await installedAgents(ctx)
  const missing = checked.find((p) => !installed.includes(p.agent))
  return missing === undefined
    ? null
    : err({
        code: "bad_args",
        message: `${AGENT_NAMES[missing.agent]} is not set up on this computer, so it cannot plan here`,
      })
}

async function startLinked(
  ctx: Ctx,
  input: ParsedTaskStart,
  start: { choice: LaunchChoice | null; linked: LinkedRequest | undefined; script: boolean },
): Promise<Result<unknown>> {
  const { choice, linked, script } = start
  const there = serverStart(input, choice)
  if (there) return startInNewPlace(ctx, input, { ...there, linked })
  const launch = buildLaunch(input, linked, script, choice?.files)
  return !script || input.source !== undefined
    ? startManagedTask(ctx, launch)
    : startScriptTask(ctx, launch)
}

async function executeStart(ctx: Ctx, input: ParsedTaskStart): Promise<Result<unknown>> {
  const choice = await launchChoice(ctx, input)
  if (!choice.ok) return choice
  // No agent session names itself: a script starts the task, and it waits on Home.
  const script = input.plan || (sessionKey(ctx.env) === null && detectAgent(ctx.env) === "unknown")
  const refused = await plannersRefusal(ctx, input, script)
  if (refused !== null) return refused
  const linkInfo = await resolveLinkedStart(ctx, input, script)
  if (!linkInfo.ok) return linkInfo
  if (linkInfo.data.already) return linkInfo.data.already
  return startLinked(ctx, input, { choice: choice.data, linked: linkInfo.data.linked, script })
}
