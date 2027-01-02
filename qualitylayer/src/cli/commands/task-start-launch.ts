// Starting the task itself: in the agent's own session, or from a script, where it waits on Home.

import { keepLink, type LinkedRequest } from "../../core/integrations/start.ts"
import { ticketLine } from "../../core/integrations/ticket-file.ts"
import type { Incoming } from "../../core/interaction-docs/attachments.ts"
import { taskStart } from "../../core/next.ts"
import { quotedBlock } from "../../core/quoted.ts"
import { type ExtraPlanner, plannerSpec, writePlanners } from "../../core/review/planners.ts"
import { withManagedRunNext } from "../../core/run/bind.ts"
import { designRequest } from "../../core/share/task-design.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { withTaskMemory } from "../../task-memory.ts"
import { textWithLine } from "../output.ts"
import { withTaskExtras } from "./next.ts"
import type { ParsedTaskStart } from "./task-start-args.ts"
import { pickForRunTask } from "./task-start-pick.ts"
import { requireTaskNamed } from "./task-start-place.ts"
import { boundRunRefusal, startPlanning } from "./task-start-plan.ts"

const WAITS_ON_HOME = "It waits on Home in the App. Open it there and press Start here."

async function attachStartMetadata(
  ctx: Ctx,
  slug: string,
  linked: LinkedRequest | undefined,
  planners: ExtraPlanner[],
): Promise<Task | null> {
  const named = await requireTaskNamed(ctx, slug)
  if (named !== null && linked !== undefined) await keepLink(ctx, named, linked.from, linked.read)
  if (named !== null && planners.length > 0) await writePlanners(ctx, named, planners)
  return named
}

type StartLaunch = {
  files: Incoming[]
  input: ParsedTaskStart
  linked: LinkedRequest | undefined
  request: string
  options: Parameters<typeof taskStart>[2]
  replyExtras: Record<string, unknown>
}

/** The words the task starts with; from a shared page alone, what that page is for. */
const requestOf = ({ said, shared }: ParsedTaskStart, linked: LinkedRequest | undefined): string =>
  linked?.request ?? (shared ? designRequest(said, shared.start.about) : said)

export function buildLaunch(
  input: ParsedTaskStart,
  linked: LinkedRequest | undefined,
  script: boolean,
  files: Incoming[] = [],
): StartLaunch {
  const title = input.title ?? linked?.title
  const linkReply = linked
    ? {
        from: linked.from,
        // Its title is the words of whoever wrote the ticket.
        ...(linked.ticket
          ? { ticket: { ...linked.ticket, title: quotedBlock(linked.ticket.title) } }
          : {}),
        ...(linked.unread ? { unread: linked.unread } : {}),
      }
    : {}
  const plannersReply =
    input.planners.length > 0 ? { planners: input.planners.map(plannerSpec) } : {}
  return {
    files,
    input,
    linked,
    request: requestOf(input, linked),
    options: {
      type: linked?.type ?? input.chosenType,
      ...(title !== undefined ? { title } : {}),
      ...(input.answers !== undefined ? { answers: input.answers } : {}),
      ...(input.source !== undefined ? { fromPlan: input.source } : {}),
      ...(input.go !== undefined ? { go: input.go } : {}),
      ...(input.shared ? { design: { words: input.said, start: input.shared.start } } : {}),
      script,
      noApprovals: input.finalLetGo,
    },
    replyExtras: { ...linkReply, ...plannersReply },
  }
}

export async function startManagedTask(ctx: Ctx, launch: StartLaunch): Promise<Result<unknown>> {
  const reply = await withManagedRunNext(
    ctx,
    [],
    async (bound) => {
      const picked = await pickForRunTask(bound, launch.input)
      if (picked !== null) return picked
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
      const named =
        launch.linked !== undefined || launch.input.planners.length > 0
          ? await attachStartMetadata(
              bound,
              String(started.data.task ?? ""),
              launch.linked,
              launch.input.planners,
            )
          : null
      // The task's text was written before the link was on it.
      const ticket = named === null ? "" : await ticketLine(bound, named)
      const told: Record<string, unknown> = ticket === "" ? {} : { ticket_then: ticket }
      return ok({ ...started.data, ...launch.replyExtras, ...told })
    },
    { allowRebindFromClosed: true },
  )
  return withTaskMemory(ctx, reply)
}

export async function startScriptTask(ctx: Ctx, launch: StartLaunch): Promise<Result<unknown>> {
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
  const data = {
    ...started.data,
    ...launch.replyExtras,
    ...planning,
  }
  if (planning.planning !== "waiting") return ok(data)
  // A background run is on no page but its factory's: an agent has to take it from there.
  const waits = named?.factory?.background
    ? `No agent works on it yet. It runs in the background, so it stands only in its factory's Runs. An agent takes it with \`qualitylayer task takeover ${named.slug}\`.`
    : WAITS_ON_HOME
  return { ok: true, data, terminalText: textWithLine(data, waits) }
}
