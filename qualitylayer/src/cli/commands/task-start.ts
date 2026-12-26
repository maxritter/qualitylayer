// `qualitylayer task start` execution.

import { detectAgent } from "../../core/agents/detect.ts"
import { AGENT_NAMES } from "../../core/agents/ids.ts"
import { withStoryStart } from "../../core/board/story.ts"
import { readConfig } from "../../core/config.ts"
import { type LinkedRequest, linkedRequest, taskFromLink } from "../../core/integrations/start.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import { parseProductStoryLink } from "../../core/product/story-link.ts"
import { validatePlanners } from "../../core/review/planners.ts"
import { installedAgents } from "../../core/review/vendors.ts"
import { sessionKey } from "../../core/task/binding.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { stdinBytes } from "./next.ts"
import { type ParsedTaskStart, parseTaskStartArgs } from "./task-start-args.ts"
import { launchContext } from "./task-start-factory.ts"
import { buildLaunch, startManagedTask, startScriptTask } from "./task-start-launch.ts"
import {
  type LaunchChoice,
  launchChoice,
  serverStart,
  startInNewPlace,
} from "./task-start-place.ts"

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
          then_do: `qualitylayer status --json --task ${existing.slug}`,
        }),
      })
    }
  }
  return ok({ linked })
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
