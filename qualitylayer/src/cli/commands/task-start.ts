// `qualitylayer task start` execution.

import { detectAgent } from "../../core/agents/detect.ts"
import { AGENT_NAMES } from "../../core/agents/ids.ts"
import { readConfig } from "../../core/config.ts"
import { type LinkedRequest, linkedRequest, taskFromLink } from "../../core/integrations/start.ts"
import { resolveBoundRepo, taskRuntimeDir } from "../../core/paths.ts"
import { quotedBlock } from "../../core/quoted.ts"
import { validatePlanners } from "../../core/review/planners.ts"
import { installedAgents } from "../../core/review/vendors.ts"
import type { Said } from "../../core/run/person-asked.ts"
import { outsideAgentSession } from "../../core/task/binding.ts"
import { appendEvent, writeFactoryWhy } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { stdinBytes } from "./next.ts"
import { withWords } from "./shared.ts"
import { type ParsedTaskStart, parseTaskStartArgs } from "./task-start-args.ts"
import { namesCardFactory, startOnCard, withCard } from "./task-start-card.ts"
import { launchContext } from "./task-start-factory.ts"
import { buildLaunch, startManagedTask, startScriptTask } from "./task-start-launch.ts"
import {
  type LaunchChoice,
  launchChoice,
  requireTaskNamed,
  serverStart,
  startInNewPlace,
} from "./task-start-place.ts"
import { readDesign, saidOfPage } from "./task-start-sources.ts"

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
  if (script) {
    // Script launches return the open task already started from the link.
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

/** The words of the command, with the page they name read. */
async function readInput(
  ctx: Ctx,
  words: string[],
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<ParsedTaskStart>> {
  const parsed = await parseTaskStartArgs(words, readStdin)
  if (!parsed.ok) return parsed
  const design = await readDesign(ctx, parsed.data.design, readStdin)
  if (!design.ok) return design
  return ok({ ...parsed.data, ...(design.data ? { shared: design.data } : {}) })
}

/**
 * `task start "<request>"`: a task at Plan. An agent's session gets the Plan's brief and owns the
 * task; a script or a person's own terminal (no agent, or `--plan`) gets the task's names and it
 * waits on Home, where `--plan` also asks the local server to start the planning agent.
 * `--from-plan <file|->` starts it from the person's own plan, kept as given, and with `--asked` from an
 * artifact they saw and said to build, which is then the approved Plan; `--design <link|file>`
 * keeps a page someone shared as the task's artifact; `--card <id>` is the idea of the Board it is for.
 */
export async function startTaskCmd(
  ctx: Ctx,
  words: string[],
  readStdin: () => Promise<Uint8Array> = stdinBytes,
): Promise<Result<unknown>> {
  const read = await readInput(ctx, words, readStdin)
  if (!read.ok) return read
  const chosen = await withCard(ctx, read.data)
  if (!chosen.ok) return chosen
  const input = chosen.data
  const launched = await launchContext(ctx, input)
  if (!launched.ok)
    return input.factoryId === read.data.factoryId ? launched : namesCardFactory(launched, input)
  const { ctx: scoped, said } = launched.data
  const started = await startOnCard(ctx, input.card, () => executeStart(scoped, input))
  if (!started.ok) return started
  await keepWords(ctx, started.data as { task?: string }, { said, finalLetGo: input.finalLetGo })
  await keepWhy(ctx, started.data as { task?: string }, input.why)
  return withWords({ ...started, data: { ...(started.data as object), ...leftOut(input) } }, said)
}

/** What the person gave up, with their message where an agent quoted one, stands in the record of the new task. */
async function keepWords(
  ctx: Ctx,
  { task, already }: { task?: string; already?: boolean },
  { said, finalLetGo }: { said: Said | null; finalLetGo: boolean },
): Promise<void> {
  if (task === undefined || already || (said === null && !finalLetGo)) return
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return
  const runtimeDir = taskRuntimeDir(ctx, repo.data.id, task)
  await appendEvent(
    ctx,
    { runtimeDir },
    {
      event: "approvals_given_up",
      ...(finalLetGo ? { final_approval: "skip" } : {}),
      ...(said === null ? {} : { asked: said.message, said_at: said.at }),
    },
  )
}

/** Why the agent took this factory, on the task it started. */
async function keepWhy(
  ctx: Ctx,
  { task }: { task?: string },
  why: string | undefined,
): Promise<void> {
  if (why === undefined || task === undefined) return
  const named = await requireTaskNamed(ctx, task)
  if (named !== null) await writeFactoryWhy(ctx, named, why)
}

/** What of a shared page stayed out of the task, by name. The names are somebody else's words. */
function leftOut({ shared }: ParsedTaskStart): { left_out?: string } {
  const omitted = shared?.start.read.bundle?.omitted ?? []
  return omitted.length > 0 ? { left_out: quotedBlock(omitted.join("\n")) } : {}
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
  return script ? startScriptTask(ctx, launch) : startManagedTask(ctx, launch)
}

async function executeStart(ctx: Ctx, input: ParsedTaskStart): Promise<Result<unknown>> {
  const go = await saidOfPage(ctx, input)
  return go.ok ? startChosen(ctx, { ...input, go: go.data }) : go
}

async function startChosen(ctx: Ctx, input: ParsedTaskStart): Promise<Result<unknown>> {
  const choice = await launchChoice(ctx, input)
  if (!choice.ok) return choice
  // No agent runs this: a script or a person starts the task, and it waits on Home.
  const script = input.plan || outsideAgentSession(ctx)
  const refused = await plannersRefusal(ctx, input, script)
  if (refused !== null) return refused
  const linkInfo = await resolveLinkedStart(ctx, input, script)
  if (!linkInfo.ok) return linkInfo
  if (linkInfo.data.already) return linkInfo.data.already
  return startLinked(ctx, input, { choice: choice.data, linked: linkInfo.data.linked, script })
}
