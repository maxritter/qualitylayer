// A Plan approved for its own outside session (Keep this conversation, or Build here from the Plan):
// until that session starts the build, the Implement header and the task's row say who builds it
// next, in the same words (backlog 26a).

/** The build route the person chose after approving the Plan, as a task summary carries it. */
export type StartChoice = {
  where: string
  /** The agent the choice names, and when it was made. */
  agent?: string
  at?: number
  compact?: boolean
  /** A known outside session builds it: the planner the person approved in. */
  route?: boolean
}

const hourMinute = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })

/** Who builds next, or null when no outside session was chosen to build. */
export function buildsNextLine(
  start: StartChoice | undefined,
  name: (agent: string) => string,
  approvedAt?: number,
): string | null {
  if (start?.route !== true || start.where !== "here") return null
  const agent = name(start.agent ?? "")
  const when = approvedAt !== undefined ? `approved ${hourMinute(approvedAt)}` : "approved"
  return start.compact === true
    ? `${when} · building in ${agent}`
    : `${when} · ${agent} builds it next, in its own window`
}
