// Which of a factory's gates count now, and what they say (`pr-gates.ts` asks them). Nothing touches the
// machine, so the App reads this module too.

import type { PrCheck, PrGate, PullRequestRecord } from "./pr-record.ts"

export type Gated = Pick<PullRequestRecord, "state" | "head" | "checks" | "gates" | "mergeCommit">

/** The commit a gate has to answer for: the request's own, then the one its merge made. */
export const gateCommit = ({
  state,
  head,
  mergeCommit,
}: Omit<Gated, "checks" | "gates">): string => (state === "merged" ? (mergeCommit ?? head) : head)

/**
 * Whether it is this gate's turn: after the merge, or on an open request once every build passed. Where no
 * build comes, it is its turn from when `pr watch` found that out and asked it first (`since`).
 */
export const gateDue = (
  { after, since }: Pick<PrGate, "after" | "since">,
  { state, checks }: Gated,
): boolean =>
  after === "merge"
    ? state === "merged"
    : state === "open" &&
      (checks.length > 0 || since > 0) &&
      checks.every(({ result }) => result === "passed")

/** The gates whose turn it is, each with its answer for the commit that counts now. */
export function gatesNow(life: Gated): PrGate[] {
  const commit = gateCommit(life)
  return (life.gates ?? [])
    .filter((gate) => gateDue(gate, life))
    .map((gate) =>
      gate.commit === commit
        ? gate
        : { ...gate, state: "waiting" as const, reason: "", commit, since: 0 },
    )
}

const GATE_RESULT = { waiting: "running", passed: "passed", failed: "failed" } as const

/** The gates that count now, as checks; one that waits for the person is none of them. */
export const gateChecks = (life: Gated): PrCheck[] =>
  gatesNow(life).flatMap(({ name, state, reason }) =>
    state === "person"
      ? []
      : [{ name, result: GATE_RESULT[state], detail: "", ...(reason ? { summary: reason } : {}) }],
  )

export type PersonGate = Pick<PrGate, "name" | "reason">

/** The first gate only the person can get further. */
export function personGate(life: Gated): PersonGate | null {
  const gate = gatesNow(life).find(({ state }) => state === "person")
  return gate === undefined ? null : { name: gate.name, reason: gate.reason }
}

/** "SonarQube gate: sign in again" */
export const gateWords = ({ name, reason }: PersonGate): string =>
  reason ? `${name}: ${reason}` : name

/** A gate after the merge is asked for this long; after that only `pr watch` asks it. */
const AFTER_MERGE_MS = 24 * 3_600_000

/** There is still something to read: the request is open, or a gate after its merge has neither passed nor run out of time. */
export const stillFollowed = (life: Gated & Pick<PullRequestRecord, "readAt">): boolean =>
  life.state === "open" ||
  gatesNow(life).some(
    ({ state, since }) =>
      state !== "passed" && (since === 0 || life.readAt - since < AFTER_MERGE_MS),
  )
