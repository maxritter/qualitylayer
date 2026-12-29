// Environment, binary resolution, and timing helpers for cross-review workers.

import type { Ctx } from "../../ctx.ts"
import {
  agentBinary,
  BINARY_VARIABLES,
  configuredBinary,
  namedBinary,
  type Reviewer,
} from "../agents/binary.ts"
import { configDirEnvironment, configDirVariable } from "../agents/config-dir.ts"
import { sessionAgentBinary } from "../agents/detect.ts"
import { NATIVE_AGENTS } from "../agents/ids.ts"
import { type CrossReviewPoint, readConfig } from "../config.ts"
import { NAMES as FILE_NAMES } from "../docs/names.ts"
import { windows } from "../platform.ts"
import type { CrossReviewStep } from "./cross-step.ts"

export const MINUTE = 60_000

/** Minutes the reviewer is told it has, and the minutes after which the CLI stops it. */
const HARD_STOP_MINUTES = 12

/** The hard stop of a review; tests shorten it with QUALITYLAYER_REVIEW_TIMEOUT_MS. */
export function hardStopMs(ctx: Ctx): number {
  const override = Number(ctx.env.get("QUALITYLAYER_REVIEW_TIMEOUT_MS"))
  return Number.isFinite(override) && override > 0 ? override : HARD_STOP_MINUTES * MINUTE
}

export function minutesText(ms: number): string {
  return ms >= MINUTE ? `${Math.round(ms / MINUTE)} min` : `${Math.max(1, Math.round(ms / 1000))} s`
}

/** The gate each review point stands in front of (gate.ts names the last one FINAL). */
export const POINT_TARGET: Record<CrossReviewPoint, string> = {
  plan: FILE_NAMES.plan,
  verify: "final",
}

export function pointFor(target: string): CrossReviewPoint | null {
  const entry = Object.entries(POINT_TARGET).find(([, t]) => t === target)
  return entry !== undefined ? (entry[0] as CrossReviewPoint) : null
}

/** The variable each agent has that moves its folder (`configDirEnv` in `agents.json`). */
const CONFIG_DIR_VARIABLES = NATIVE_AGENTS.flatMap((agent) => configDirVariable(agent) ?? [])

const FORWARDED_WORKER_VARS = [
  "HOME",
  "USERPROFILE",
  "PATH",
  ...CONFIG_DIR_VARIABLES,
  "PI_CODING_AGENT_SESSION_DIR",
  "OPENCODE_DB",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "QUALITYLAYER_HOME",
  "QUALITYLAYER_TASK",
  "QUALITYLAYER_REVIEW_TIMEOUT_MS",
  "CLAUDECODE",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CODEX_THREAD_ID",
  ...Object.values(BINARY_VARIABLES),
  "QUALITYLAYER_SESSION_BINARY",
] as const

/**
 * The environment of the detached review worker: the parent's actual HOME, USERPROFILE, PATH,
 * provider, runtime and session fields (Windows names matched without case), then the executable
 * the session runs, when no variable already names one.
 */
export async function reviewWorkerEnv(
  ctx: Ctx,
  admitted: readonly Reviewer[],
  step: Pick<CrossReviewStep, "by">,
): Promise<NodeJS.ProcessEnv> {
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (key.toUpperCase() === "QUALITYLAYER_RUN") delete env[key]
  for (const name of FORWARDED_WORKER_VARS) {
    for (const key of Object.keys(env))
      if (key === name || (windows && key.toUpperCase() === name)) delete env[key]
    const value = ctx.env.get(name)
    if (value !== undefined) env[name] = value
  }
  const session = await sessionBinaryEnv(ctx, admitted)
  const chosen = await reviewerBinary(ctx, step.by)
  const own =
    chosen !== null && namedBinary(ctx, step.by) === null
      ? { [BINARY_VARIABLES[step.by]]: chosen }
      : {}
  const folders = configDirEnvironment(ctx.env, (await readConfig(ctx)).agents)
  return { ...folders, ...env, ...session, ...own }
}

/**
 * The executable a review starts for `agent`: the path the environment names, else the command
 * the person set in Settings, else the executable of the session that started the review, else PATH.
 */
export async function reviewerBinary(
  ctx: Ctx,
  agent: Reviewer,
  session: () => { agent: string; path: string } | null = () => sessionAgentBinary(ctx.env),
): Promise<string | null> {
  const named = namedBinary(ctx, agent)
  if (named !== null) return named
  if ((await configuredBinary(ctx, agent)) !== "") return agentBinary(ctx, agent)
  const own = session()
  if (own !== null && own.agent === agent) return own.path
  return agentBinary(ctx, agent)
}

/**
 * The variable that names the session's own executable, unless the environment already names one.
 */
export async function sessionBinaryEnv(
  ctx: Ctx,
  admitted: readonly Reviewer[],
  session: () => { agent: Reviewer; path: string } | null = () => sessionAgentBinary(ctx.env),
): Promise<Record<string, string>> {
  const { agents } = await readConfig(ctx)
  if (admitted.every((agent) => namedBinary(ctx, agent) !== null || agents[agent].command !== ""))
    return {}
  const own = session()
  if (
    own === null ||
    !admitted.includes(own.agent) ||
    namedBinary(ctx, own.agent) !== null ||
    agents[own.agent].command !== ""
  )
    return {}
  return { [BINARY_VARIABLES[own.agent]]: own.path }
}

/** The folders Settings names for the agents, for a reviewer started in this process. */
export async function agentFolders(ctx: Ctx): Promise<Record<string, string>> {
  return configDirEnvironment(ctx.env, (await readConfig(ctx)).agents)
}
