// The settings only the person may change: in the App at all, or there and never from the command line.

export const PROTECTED_SETTINGS = [
  "typeFrom",
  "perm",
  "permChosen",
  "permMode",
  "otherAgent",
  "customEditor",
  "onQuit",
  "terminal",
] as const
/** The keys of `agents.<id>` that start a program, move a folder or set the permission mode, so only the App may change them. */
export const PROTECTED_AGENT_SETTINGS = ["command", "args", "configDir", "permMode"] as const
/** The keys of `updates` that choose which releases the App installs, so only the App may change them. */
export const PROTECTED_UPDATE_SETTINGS = ["channel"] as const
/** The keys of `pullRequests` that let QualityLayer wake an agent on its own (each wake-up is a turn on the person's plan), so only the App may change them. */
const PROTECTED_PULL_REQUEST_SETTINGS = ["watch"] as const
const names = (entry: unknown, keys: readonly string[]): boolean =>
  typeof entry === "object" && entry !== null && keys.some((key) => Object.hasOwn(entry, key))
/**
 * Whether a settings patch names something only the person in the App may change: a protected run
 * setting (permission defaults, who can type, the shell, another agent), an agent's command,
 * extra arguments, folder or default permission mode, the update channel, or whether pull requests are watched. The route refuses such a patch from a browser that may only watch; the command line refuses the narrower `onlyInApp` set.
 */
export function touchesProtectedSettings(patch: Record<string, unknown>): boolean {
  if (PROTECTED_SETTINGS.some((key) => Object.hasOwn(patch, key))) return true
  if (names(patch.planning, ["lastStart"])) return true
  const { agents, updates, pullRequests } = patch
  if (
    names(updates, PROTECTED_UPDATE_SETTINGS) ||
    names(pullRequests, PROTECTED_PULL_REQUEST_SETTINGS)
  )
    return true
  return (
    typeof agents === "object" &&
    agents !== null &&
    Object.values(agents).some((entry) => names(entry, PROTECTED_AGENT_SETTINGS))
  )
}
/**
 * What the command line still refuses (Max, 9 November 2026): the permission mode, the program a
 * session launches and its arguments, and who may type. Only `perm own` passes, since it can only make
 * agents ask more; that Setup's question was answered (`permChosen`) is the person's alone. The other protected settings (when you quit
 * the App, an agent's folder, the update channel, pull-request watching) the person may also set with
 * `qualitylayer settings set`; a browser that may only watch still cannot. A plain shell's
 * arguments start no agent and have no App control, so the command line sets them (Max, 19 December
 * 2026).
 */
const COMMAND_REFUSED = [
  "typeFrom",
  "permChosen",
  "permMode",
  "otherAgent",
  "customEditor",
] as const
const COMMAND_REFUSED_AGENT = ["command", "args", "permMode"] as const

/** Whether a `terminal` patch holds more than the shell's arguments. */
function beyondShellArgs(terminal: unknown): boolean {
  if (typeof terminal !== "object" || terminal === null) return true
  const { shell, ...rest } = terminal as Record<string, unknown>
  if (Object.keys(rest).length > 0 || typeof shell !== "object" || shell === null) return true
  return Object.keys(shell).some((key) => key !== "args")
}

export function onlyInApp(patch: Record<string, unknown>): boolean {
  if (COMMAND_REFUSED.some((key) => Object.hasOwn(patch, key))) return true
  if (Object.hasOwn(patch, "perm") && patch.perm !== "own") return true
  if (Object.hasOwn(patch, "terminal") && beyondShellArgs(patch.terminal)) return true
  // The last planning start carries its permission level and mode.
  if (names(patch.planning, ["lastStart"])) return true
  const { agents } = patch
  return (
    typeof agents === "object" &&
    agents !== null &&
    Object.values(agents).some((entry) => names(entry, COMMAND_REFUSED_AGENT))
  )
}
