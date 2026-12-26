// How far an install is: its milestones, and the share of the footer's bar they fill.

import type { SetupMilestone } from "../server/setup.ts"

/** The three milestones Setup shows while it installs, in the order they run. */
export const MILESTONES: readonly { id: SetupMilestone; label: string }[] = [
  { id: "checks", label: "Security checks" },
  { id: "cli", label: "Command line" },
  { id: "agents", label: "Connecting agents" },
]

/** The install steps each milestone usually holds on a first start (core/install/install.ts). */
const EXPECTED = [6, 5, 1] as const

/** Where an install stands: the milestone it is in, how many of its steps ran, and how it ends. */
export type SetupProgress = {
  at: number
  within: number
  seen: number
  phase: "working" | "opening" | "failed"
}

/** The next step: a named milestone moves forward only; an unnamed one (an older server) is counted. */
export function advance(progress: SetupProgress, milestone?: SetupMilestone): SetupProgress {
  const seen = progress.seen + 1
  const named = MILESTONES.findIndex((m) => m.id === milestone)
  const at = Math.max(
    progress.at,
    named >= 0 ? named : seen <= EXPECTED[0] ? 0 : seen <= EXPECTED[0] + EXPECTED[1] ? 1 : 2,
  )
  return { ...progress, seen, at, within: at === progress.at ? progress.within + 1 : 1 }
}

/** How full the footer's bar is: each milestone a third, never quite full until it opens. */
export function progressShare(progress: SetupProgress): number {
  if (progress.phase === "opening") return 1
  const expected = EXPECTED[progress.at] ?? 1
  // A milestone that stopped before its first step still shows a red stretch where it stopped.
  const within = Math.max(progress.within / expected, progress.phase === "failed" ? 0.3 : 0)
  return (progress.at + Math.min(within, 0.95)) / MILESTONES.length
}

export const STARTED: SetupProgress = { at: 0, within: 0, seen: 0, phase: "working" }
