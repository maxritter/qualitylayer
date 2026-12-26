import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { byCode } from "../code-order.ts"
import { readConfig } from "../config.ts"
import { agentEnvironment } from "../run/agent-env.ts"
import type { BinaryCheckObservation } from "../run/launch-diagnostics.ts"
import { checkAccounts, storedAccount } from "./account.ts"
import { checkedAgentBinary } from "./binary.ts"
import { type AgentHealth, accountShown, SIGNING_IN } from "./health-types.ts"
import { NATIVE_AGENTS, type NativeAgent } from "./ids.ts"

const FILE = "agent-health.json"
const MAX_BYTES = 128 * 1024
const pending = new WeakMap<Ctx["env"], Map<string, Promise<AgentHealth[]>>>()

const unchecked = (agent: NativeAgent): AgentHealth => ({
  agent,
  status: "not-checked",
  checkedAt: null,
  path: null,
  version: null,
  detail: null,
})

/** The last result for every agent, turned off or not; reading it launches no processes. */
async function readSnapshot(ctx: Ctx): Promise<AgentHealth[]> {
  const fallback = () => NATIVE_AGENTS.map(unchecked)
  try {
    const path = join(ctx.home, FILE)
    const text = ctx.fs.readRange
      ? await ctx.fs.readRange(path, 0, MAX_BYTES + 1)
      : await ctx.fs.readFile(path)
    if (Buffer.byteLength(text) > MAX_BYTES) return fallback()
    const value = JSON.parse(text) as { schema?: number; agents?: AgentHealth[] }
    if (
      value.schema !== 1 ||
      !Array.isArray(value.agents) ||
      value.agents.length > NATIVE_AGENTS.length
    )
      return fallback()
    const rows = value.agents
    return NATIVE_AGENTS.map((agent) =>
      storedRow(
        agent,
        rows.find((entry) => entry.agent === agent),
      ),
    )
  } catch {
    return fallback()
  }
}

/** One stored row, kept only when it has the shape a check writes, with bounded text. */
function storedRow(agent: NativeAgent, row: AgentHealth | undefined): AgentHealth {
  if (
    !row ||
    !["available", "not-found", "failed"].includes(row.status) ||
    typeof row.checkedAt !== "number" ||
    !Number.isFinite(row.checkedAt)
  )
    return unchecked(agent)
  const bounded = (text: unknown, limit: number) =>
    typeof text === "string" ? text.slice(0, limit) : null
  const accountCheck = storedAccount(row.accountCheck)
  return {
    agent,
    status: row.status,
    checkedAt: row.checkedAt,
    path: bounded(row.path, 4096),
    version: bounded(row.version, 256),
    detail: bounded(row.detail, 512),
    ...(accountCheck ? accountShown(accountCheck) : {}),
  }
}

/** The agents whose sign-in is being read now, and the passes reading them. */
type SignIns = { agents: Set<NativeAgent>; passes: Set<Promise<void>> }
const signIns = new WeakMap<Ctx["env"], SignIns>()

function signInsOf(ctx: Ctx): SignIns {
  const state = signIns.get(ctx.env) ?? { agents: new Set(), passes: new Set() }
  signIns.set(ctx.env, state)
  return state
}

/** Rows as shown: an agent whose sign-in is being read says so. */
function shown(ctx: Ctx, rows: AgentHealth[]): AgentHealth[] {
  const reading = signInsOf(ctx).agents
  return rows.map((row) =>
    reading.has(row.agent) ? { ...row, account: SIGNING_IN, accountTitle: null } : row,
  )
}

/** A bounded last-result snapshot of the agents Settings leaves on; reading it launches no processes. */
export async function readAgentHealth(ctx: Ctx): Promise<AgentHealth[]> {
  const { agents } = await readConfig(ctx)
  return shown(
    ctx,
    (await readSnapshot(ctx)).filter((row) => agents[row.agent].enabled),
  )
}

/**
 * Settles once every sign-in pass that a check started has written its answers, or after `limitMs`
 * (rows then say what is known).
 */
export async function settledSignIns(ctx: Ctx, limitMs?: number): Promise<void> {
  const done = Promise.all([...signInsOf(ctx).passes]).then(() => undefined)
  if (limitMs === undefined) return done
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, limitMs)
  })
  await Promise.race([done, late]).finally(() => clearTimeout(timer))
}

/** One agent's executable and version, as a result rather than an error. */
async function checkOne(
  ctx: Ctx,
  agent: NativeAgent,
  env: Record<string, string>,
): Promise<AgentHealth> {
  const observed: { result: BinaryCheckObservation["result"] } = { result: "incomplete" }
  try {
    const found = await checkedAgentBinary(ctx, agent, {
      env,
      timeoutMs: 3000,
      observe: (observation) => {
        observed.result = observation.result
      },
    })
    return {
      agent,
      status: "available",
      checkedAt: ctx.clock.now(),
      path: found.path.slice(0, 4096),
      version: found.version.slice(0, 256),
      detail: null,
    }
  } catch (error) {
    return {
      agent,
      status: observed.result === "not-found" ? "not-found" : "failed",
      checkedAt: ctx.clock.now(),
      path: null,
      version: null,
      detail: (error instanceof Error ? error.message : "The executable check failed.").slice(
        0,
        512,
      ),
    }
  }
}

/** What the file keeps of a row: the line Settings shows is made again from the check when it is read. */
const stored = ({ account: _line, accountTitle: _title, ...row }: AgentHealth) => row

/** Writes the rows `change` makes of the stored ones, under the lock the two writes of a check share. */
async function rewrite(
  ctx: Ctx,
  change: (rows: AgentHealth[]) => AgentHealth[],
): Promise<AgentHealth[]> {
  await ctx.fs.mkdir(ctx.home)
  return ctx.fs.withLock(join(ctx.home, "agent-health.lock"), async () => {
    const rows = change(await readSnapshot(ctx))
    await ctx.fs.atomicWrite(
      join(ctx.home, FILE),
      JSON.stringify({ schema: 1, agents: rows.map(stored) }),
    )
    return rows
  })
}

/**
 * Reads the sign-ins of the available agents in the background and writes them as a second step, so
 * a check returns once the versions are known. Nothing here repeats on a timer.
 */
function startSignIns(ctx: Ctx, rows: AgentHealth[], env: Record<string, string>): void {
  const state = signInsOf(ctx)
  const found = rows.flatMap((row) =>
    row.status === "available" && row.path !== null && !state.agents.has(row.agent)
      ? [{ agent: row.agent, path: row.path }]
      : [],
  )
  if (found.length === 0) return
  for (const { agent } of found) state.agents.add(agent)
  const pass: Promise<void> = checkAccounts(ctx, found, env)
    .then((answers) =>
      rewrite(ctx, (previous) =>
        previous.map((row) => {
          const check = answers.get(row.agent)
          return check && row.status === "available" ? { ...row, ...accountShown(check) } : row
        }),
      ),
    )
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => {
      for (const { agent } of found) state.agents.delete(agent)
      state.passes.delete(pass)
    })
  state.passes.add(pass)
}

/** A new version row, keeping the sign-in the stored row already has when it was read after this check began. */
function keepingNewerAccount(
  fresh: AgentHealth,
  stored: AgentHealth,
  started: number,
): AgentHealth {
  const kept = stored.accountCheck
  return fresh.status === "available" && kept && kept.checkedAt >= started
    ? { ...fresh, ...accountShown(kept) }
    : fresh
}

/**
 * Explicit checks share in-flight work; each later check reads the current login PATH. A check
 * saves and returns the versions first; the sign-ins follow in a second write (`settledSignIns`),
 * and the rows say so until then.
 */
export function checkAgentHealth(
  ctx: Ctx,
  selected: readonly NativeAgent[] = NATIVE_AGENTS,
): Promise<AgentHealth[]> {
  const agents = [...new Set(selected)].sort(byCode)
  const key = agents.join(",")
  const checks = pending.get(ctx.env) ?? new Map<string, Promise<AgentHealth[]>>()
  pending.set(ctx.env, checks)
  const active = checks.get(key)
  if (active) return active
  const started = ctx.clock.now()
  const probe = (async () => {
    const env = await agentEnvironment(ctx, "agent-health")
    const { agents: settings } = await readConfig(ctx)
    const versions = await Promise.all(
      agents.filter((agent) => settings[agent].enabled).map((agent) => checkOne(ctx, agent, env)),
    )
    const combined = await rewrite(ctx, (previous) =>
      previous.map((row) => {
        const fresh = versions.find((result) => result.agent === row.agent)
        return fresh ? keepingNewerAccount(fresh, row, started) : row
      }),
    )
    startSignIns(ctx, versions, env)
    return shown(
      ctx,
      combined.filter((row) => settings[row.agent].enabled),
    )
  })().finally(() => {
    checks.delete(key)
  })
  checks.set(key, probe)
  return probe
}
