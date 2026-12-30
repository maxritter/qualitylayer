// What the agent's watch of its own pull request says to the person (pr-words.ts owns the rest of the
// words). The App reads this module too, so nothing here touches the machine.

/** Where the agent's watch of its own pull request stands (`pr-watch.ts` writes it). */
export type PrWatchState =
  | "watching"
  | "fixing"
  | "resolving"
  | "green"
  | "gave-up"
  | "person"
  | "no-checks"
  | "timed-out"

/** The agent's watch of the pull request, as the App shows it. */
export type PrWatch = {
  /** The pull request it belongs to. */
  url: string
  state: PrWatchState
  /** Fix attempts begun, of `max`. */
  attempt: number
  max: number
  /** The failing checks of the last read (the ones being fixed, or the ones that still fail). */
  failing: string[]
  /** The branch it merges into, and the files git names in a conflict. */
  base: string
  files: string[]
  /** When the watch last wrote. */
  at: number
}

/** The failing checks as the watch's words name them: one by name, several as the first and a count. */
function namesOf(names: string[]): string {
  const [first, ...rest] = names
  if (first === undefined) return ""
  return rest.length === 0 ? first : `${first} and ${rest.length} more`
}

const WATCH_WORDS: Record<PrWatchState, (watch: PrWatch) => string | null> = {
  watching: () => "Agent is watching checks",
  fixing: (watch) =>
    watch.failing.length > 0
      ? `Fixing ${namesOf(watch.failing)} · attempt ${watch.attempt} of ${watch.max}`
      : `Fixing checks · attempt ${watch.attempt} of ${watch.max}`,
  resolving: () => "Resolving conflicts",
  green: () => "Checks pass",
  "gave-up": (watch) => {
    const what =
      watch.failing.length > 0
        ? `${namesOf(watch.failing)} still ${watch.failing.length === 1 ? "fails" : "fail"}`
        : "conflicts still remain"
    return `Stopped after ${watch.max} attempts: ${what}`
  },
  "timed-out": () => "Stopped waiting: checks still running",
  // The gate says it itself, in a row of its own.
  person: () => null,
  "no-checks": () => null,
}

/**
 * What the agent's watch says, in the words of the card and (after "Pull request · ") of the sidebar:
 * "Agent is watching checks", "Fixing test · attempt 2 of 3", "Resolving conflicts", "Checks pass",
 * "Stopped after 3 attempts: test still fails". Null when there is no watch or it has nothing to say.
 */
export function watchWords(watch: PrWatch | null | undefined): string | null {
  if (watch === null || watch === undefined) return null
  return WATCH_WORDS[watch.state]?.(watch) ?? null
}

/** The agent has the failing check or the conflict in hand, or gave it up: the watch speaks in place of the count. */
export const speaks = (watch: PrWatch | null | undefined): watch is PrWatch =>
  watch !== null &&
  watch !== undefined &&
  (watch.state === "fixing" || watch.state === "resolving" || watch.state === "gave-up")

/** The watch's words after "Pull request · ", their first letter lowered as the sidebar's other lines are. */
export const lowered = (words: string): string => words.charAt(0).toLowerCase() + words.slice(1)
