// Whether agents run without permission prompts (the default) or keep their own. Setup asks a new
// install once, with the default selected; an install from before that question (16.0.0) keeps what
// it had and is not asked.

import { isNativeAgent } from "./agents/ids.ts"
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

/**
 * The start New task remembers, with the permissions today's settings give its agent: a start from
 * before the person kept their prompts must not bring the old level back.
 */
function startToday(settings: Saved, now: Saved, modes: Record<string, string>): Saved | null {
  const planning = isRecord(settings.planning) ? settings.planning : {}
  const start = planning.lastStart
  const last = isRecord(now.planning) ? planningLaunchOf(now.planning.lastStart) : null
  if (!isRecord(start)) {
    return last && last.agent !== "other" && last.perm !== "bypass"
      ? { ...planning, lastStart: last }
      : null
  }
  if (typeof start.agent !== "string" || !isNativeAgent(start.agent)) return null
  if (last?.agent === start.agent) {
    // New task considers retained planning runs newer than the saved choice.
    const newer = last.at !== undefined && last.at > Number(start.at ?? 0)
    if (!newer && start.perm === last.perm && start.permMode === last.permMode) return null
    return {
      ...planning,
      lastStart: {
        ...start,
        perm: last.perm,
        permMode: last.permMode,
        ...(newer ? { at: last.at } : {}),
      },
    }
  }
  const agents = Object.fromEntries(
    Object.entries(modes).map(([agent, permMode]) => [agent, { permMode }]),
  )
  const { level, mode } = configuredPermission(
    { perm: now.perm as Config["perm"], agents },
    start.agent,
  )
  // Another agent planned last. A broader default must not widen the backed-up start.
  const prior = planningLaunchOf(start)
  if (prior?.perm === "own" && (prior.permMode || level !== "own")) return null
  if (prior?.perm === "fewer" && level === "bypass") return null
  if (start.perm === level && (start.permMode ?? "") === (mode?.id ?? "")) return null
  return { ...planning, lastStart: { ...start, perm: level, permMode: mode?.id ?? "" } }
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
  const planning = startToday(old, now, modes)
  if ((old.perm ?? "bypass") === now.perm && same && planning === null) return restored
  const agents = isRecord(old.agents) ? { ...old.agents } : {}
  for (const [agent, permMode] of Object.entries(modes))
    agents[agent] = { ...(isRecord(agents[agent]) ? agents[agent] : {}), permMode }
  const kept = {
    ...old,
    perm: now.perm,
    permChosen: now.permChosen ?? true,
    agents,
    ...(planning === null ? {} : { planning }),
  }
  return `${JSON.stringify(kept, null, 2)}\n`
}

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
