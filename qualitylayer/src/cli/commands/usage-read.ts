// `usage [--period 7d|30d|month]` and `usage limits [--refresh]`: the figures Settings › Usage shows.
// `usage resume cancel <task>`: a build stopped at a plan limit is not told to go on after the reset.

import { isKeyed, tokenWords } from "../../core/cost/labels.ts"
import type { AgentUsage, Usage } from "../../core/cost/usage.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type LimitsPayload, usageOfPeriod } from "../../server/limits.ts"
import { ensureCockpit } from "../../server/lock.ts"
import { askMachine, type MachineRequest } from "./machines-client.ts"
import { strictArgs, withTask } from "./shared.ts"
import { decidedTask } from "./task-lifecycle.ts"

const READ = "qualitylayer usage [--period 7d|30d|month]"
const LIMITS = "qualitylayer usage limits [--refresh]"
const CANCEL = 'qualitylayer usage resume cancel <task> --asked "<the person\'s words>"'
export const USAGE_READ = `${READ} · ${LIMITS} · ${CANCEL}`

const bad = (message: string) => err({ code: "bad_args", message })

const PERIODS: Record<string, string> = { "7d": "7", "30d": "30", month: "month" }
/** Months of transcripts are read in parts; one command keeps asking for this long. */
const READ_FOR_MS = 20_000

async function readWhole(ctx: Ctx, period: string): Promise<Result<Usage>> {
  const until = ctx.clock.now() + READ_FOR_MS
  for (;;) {
    const read = await usageOfPeriod(ctx, period)
    if (!read.ok || read.data.complete || ctx.clock.now() >= until) return read
  }
}

const tokensOf = ({ tokens }: Pick<AgentUsage, "tokens">) =>
  Object.values(tokens).reduce((sum, each) => sum + each, 0)

function agentLine(agent: AgentUsage): string {
  const cost = isKeyed(agent) ? `  $${agent.costUsd.toFixed(2)}` : ""
  const sessions = `${agent.sessions} ${agent.sessions === 1 ? "session" : "sessions"}`
  return `${agent.name}  ${tokenWords(tokensOf(agent))} tokens  ${sessions}${cost}`
}

export async function usageReadCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, READ, { values: ["period"], max: 0 })
  if (!parsed.ok) return parsed
  const period = PERIODS[parsed.data.values.period ?? "30d"]
  if (period === undefined) return bad(`usage: ${READ}`)
  const read = await readWhole(ctx, period)
  if (!read.ok) return read
  const { days, agents } = read.data
  const used = agents.filter((agent) => agent.calls > 0)
  const lines = used.length > 0 ? used.map(agentLine) : ["No use of your agents found."]
  return {
    ok: true,
    data: read.data,
    terminalText: [`${days[0]} to ${days.at(-1)}`, ...lines].join("\n"),
  }
}

/** Limits and planned resumes are held by this computer's server. */
async function askServer(
  ctx: Ctx,
  request: MachineRequest,
): Promise<Result<Record<string, unknown>>> {
  const lock = await ensureCockpit(ctx, { explicit: false })
  if (lock === null)
    return bad("QualityLayer is not running here. Start it with qualitylayer app ensure.")
  const asked = await askMachine(ctx, lock, request)
  return asked.ok ? ok(asked.body) : bad(asked.message)
}

/** A moment as this computer's clock says it: `2026-10-21 14:30`. */
function moment(at: number): string {
  const local = new Date(at - new Date(at).getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16).replace("T", " ")
}

function limitLines({ limits, stopped }: LimitsPayload): string[] {
  const agents = limits
    .filter((agent) => agent.cause !== "not-installed")
    .flatMap((agent) => [
      `${agent.name}${agent.plan ? ` (${agent.plan})` : ""}${agent.windows.length === 0 ? `: ${agent.reason ?? "no limits reported"}` : ""}`,
      ...agent.windows.map((window) => {
        const used = window.reached
          ? "used up"
          : window.usedPercent === null
            ? "just reset"
            : `${Math.round(window.usedPercent)}% used`
        const resets = window.resetsAt === null ? "" : `, resets ${moment(window.resetsAt)}`
        return `  ${window.label}: ${used}${resets}`
      }),
    ])
  const builds = stopped.map(
    (build) =>
      `${build.task ?? build.run} stopped at the limit of ${build.agent}${build.resumeAt === null ? "" : `, goes on ${moment(build.resumeAt)}`}`,
  )
  return [...agents, ...builds]
}

export async function usageLimitsCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, LIMITS, { switches: ["refresh"], max: 0 })
  if (!parsed.ok) return parsed
  const read = await askServer(ctx, {
    method: "GET",
    path: `/api/limits${parsed.data.on("refresh") ? "?refresh=1" : ""}`,
  })
  if (!read.ok) return read
  const { ok: _ok, ...data } = read.data
  const lines = limitLines(data as LimitsPayload)
  return {
    ok: true,
    data,
    terminalText: lines.length > 0 ? lines.join("\n") : "No agent reports a plan limit.",
  }
}

export async function usageResumeCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, CANCEL, { values: ["asked"], max: 2 })
  if (!parsed.ok) return parsed
  const [verb, name] = parsed.data.words
  if (verb !== "cancel" || !name) return bad(`usage: ${CANCEL}`)
  const { asked: words } = parsed.data.values
  const task = await decidedTask(withTask(ctx, name), words, "cancels a planned resume")
  if (!task.ok) return task
  const { slug, repoId } = task.data
  const asked = await askServer(ctx, {
    method: "POST",
    path: "/api/limits/resume/cancel-task",
    body: { task: `${repoId}~${slug}` },
  })
  if (!asked.ok) return asked
  return asked.data.cancelled === 0
    ? bad(`No resume is planned for ${slug}.`)
    : ok({ task: slug, cancelled: true, message: "The agent is not told to go on by itself." })
}
