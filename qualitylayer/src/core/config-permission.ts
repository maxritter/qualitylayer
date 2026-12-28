// Whether agents run without permission prompts (the default) or keep their own. Setup asks a new
// install once, with the default selected; an install from before that question (16.0.0) keeps what
// it had and is not asked.

import { isNativeAgent, type NativeAgent } from "./agents/ids.ts"
import { configuredPermission } from "./config-planning.ts"
import { isRecord } from "./config-rules.ts"
import { type Config, planningLaunchOf } from "./config-values.ts"

type PermissionDefault = Pick<Config, "perm" | "permChosen">

/** Whether the install record comes from a release that did not ask yet: none, or an unreadable one, is new. */
export function askedNothing(manifest: string | null): boolean {
  if (manifest === null) return false
  try {
    const record: unknown = JSON.parse(manifest)
    return isRecord(record) && Array.isArray(record.entries) && record.asksPermissions !== true
  } catch {
    return false
  }
}

/** What an install that saved no choice uses: `older` is one from before the question. */
export const permissionDefault = (older: boolean): PermissionDefault => ({
  perm: "bypass",
  permChosen: older,
})

type Saved = Record<string, unknown>
const saved = (text: string | null): Saved => {
  try {
    const value: unknown = JSON.parse(text ?? "")
    return isRecord(value) ? value : {}
  } catch {
    return {}
  }
}

/** Each agent's own default mode as the settings hold it, empty where it follows the general choice. */
function agentModes(settings: Saved): Record<string, string> {
  const agents = isRecord(settings.agents) ? settings.agents : {}
  return Object.fromEntries(
    Object.entries(agents).map(([agent, entry]) => [
      agent,
      isRecord(entry) && typeof entry.permMode === "string" ? entry.permMode : "",
    ]),
  )
}

type Launch = NonNullable<ReturnType<typeof planningLaunchOf>>

/** The backup remembers no start: today's is kept while its agent asks for permission. */
function startWithPrompts(last: Launch | null): Launch | null {
  if (last === null || last.agent === "other") return null
  return last.perm === "bypass" ? null : last
}

/** The backup's start and today's are of one agent: today's permissions hold. */
function sameAgentStart(start: Saved, last: Launch): Saved | null {
  // New task considers retained planning runs newer than the saved choice.
  const newer = last.at !== undefined && last.at > Number(start.at ?? 0)
  if (!newer && start.perm === last.perm && start.permMode === last.permMode) return null
  return {
    ...start,
    perm: last.perm,
    permMode: last.permMode,
    ...(newer ? { at: last.at } : {}),
  }
}

/** Whether the start the backup holds asks for more permissions than `level` does. */
function asksMore(start: Saved, level: string): boolean {
  const prior = planningLaunchOf(start)
  if (prior?.perm === "own") return Boolean(prior.permMode) || level !== "own"
  return prior?.perm === "fewer" && level === "bypass"
}

/** Another agent planned last: the backup's start takes what today's settings give its agent. */
function otherAgentStart(
  start: Saved,
  agent: NativeAgent,
  now: Saved,
  modes: Record<string, string>,
): Saved | null {
  const agents = Object.fromEntries(
    Object.entries(modes).map(([name, permMode]) => [name, { permMode }]),
  )
  const { level, mode } = configuredPermission({ perm: now.perm as Config["perm"], agents }, agent)
  // A broader default must not widen the backed-up start.
  if (asksMore(start, level)) return null
  const permMode = mode?.id ?? ""
  if (start.perm === level && (start.permMode ?? "") === permMode) return null
  return { ...start, perm: level, permMode }
}

/**
 * The start New task remembers, with the permissions today's settings give its agent: a start from
 * before the person kept their prompts must not bring the old level back. Null leaves it as it is.
 */
function startToday(start: unknown, now: Saved, modes: Record<string, string>): Saved | null {
  const last = isRecord(now.planning) ? planningLaunchOf(now.planning.lastStart) : null
  if (!isRecord(start)) return startWithPrompts(last)
  if (typeof start.agent !== "string" || !isNativeAgent(start.agent)) return null
  return last?.agent === start.agent
    ? sameAgentStart(start, last)
    : otherAgentStart(start, start.agent, now, modes)
}

/**
 * Older settings put back by command keep today's permission choices: only the App may loosen them.
 * The text is returned as it is when it already holds the same ones.
 */
export function withTodaysPermissions(restored: string, today: string | null): string {
  const [old, now] = [saved(restored), saved(today)]
  if (!("perm" in now)) return restored
  const modes = agentModes(now)
  const before = agentModes(old)
  const same = Object.keys(modes).every((agent) => (before[agent] ?? "") === modes[agent])
  const planning = isRecord(old.planning) ? old.planning : {}
  const lastStart = startToday(planning.lastStart, now, modes)
  if ((old.perm ?? "bypass") === now.perm && same && lastStart === null) return restored
  const agents = isRecord(old.agents) ? { ...old.agents } : {}
  for (const [agent, permMode] of Object.entries(modes))
    agents[agent] = { ...(isRecord(agents[agent]) ? agents[agent] : {}), permMode }
  const kept = {
    ...old,
    perm: now.perm,
    permChosen: now.permChosen ?? true,
    agents,
    ...(lastStart === null ? {} : { planning: { ...planning, lastStart } }),
  }
  return `${JSON.stringify(kept, null, 2)}\n`
}

// Until version 17: settings of 15.x, which have no `permChosen`.
/** The saved settings with their permission choice named: a level saved before the question was kept or chosen. */
export function withPermissionChoice(
  saved: Record<string, unknown>,
  older: boolean,
): Record<string, unknown> {
  if ("permChosen" in saved) return saved
  return "perm" in saved
    ? { ...saved, permChosen: true }
    : { ...saved, ...permissionDefault(older) }
}
