// The stops of the demo's tasks, in the shape the server computes (`core/stop/views.ts`): the drawn page,
// the line of facts and the rows, each from one place, so a page, its list and its pull request agree.
// The words come from the same helpers the server uses.

import { RESULT_WORDS } from "../../core/proof-words.ts"
import { countProven } from "../../core/stop/count.ts"
import { factsWords } from "../../core/stop/facts-words.ts"
import { stopPageName } from "../../core/stop/names.ts"
import type {
  ProofRow,
  ProofRowState,
  StopFacts,
  StopPage,
  StopView,
} from "../../core/stop/types.ts"
import type { DemoPageKey } from "./pages/index.ts"

type Evidence = ProofRow["evidence"]

/** One result of a story: what it says, what shows it, and the command QualityLayer ran for it. */
export type DemoPoint = {
  n: number
  title: string
  evidence: Evidence
  /** Absent for a result that a picture shows. */
  command?: string
}

type Proof = NonNullable<ProofRow["proof"]>

/** Above the proof by a command or a picture stands the word of a reviewer who read the change. */
function proofOf({ command }: DemoPoint, reviewed: boolean): Proof {
  if (reviewed) return { by: "reviewer" }
  return command === undefined ? { by: "picture" } : { by: "command", command }
}

const SAID: Record<Proof["by"], (command?: string) => string> = {
  command: (command = "") => `“${command}” passed`,
  reviewer: () => "Checked by a fresh reviewer",
  picture: () => "Shown in a picture",
  person: () => "",
}

/** A row as it stands: proven by what shows it, still being checked, or left open for a reason. */
export function proofRow(
  point: DemoPoint,
  state: Extract<ProofRowState, "proven" | "checking" | "not-shown">,
  { reviewed = false, left = "" } = {},
): ProofRow {
  const row = { point: point.n, title: point.title, how: "", state, words: RESULT_WORDS[state] }
  if (state !== "proven")
    return { ...row, ...(left ? { otherwise: `Left open: ${left}` } : {}), evidence: [] }
  const proof = proofOf(point, reviewed)
  return { ...row, proof, otherwise: SAID[proof.by](proof.command), evidence: point.evidence }
}

/** The line above a page: the results as far as they are proven, and the checks that ran. */
export function demoFacts(
  proof: readonly ProofRow[],
  over: Partial<Omit<StopFacts, "words" | "points">> = {},
): StopFacts {
  const facts = {
    points: proof.length > 0 ? countProven(proof) : null,
    checks: null,
    notRun: [],
    red: [],
    moved: false,
    ...over,
  }
  return { ...facts, words: factsWords(facts) }
}

/** A stop's page. Its revision names the drawing, which is how the demo finds it again (`stop-pages.ts`). */
export const demoStopPage = (
  stop: string,
  drawing: DemoPageKey,
  over: Partial<StopPage> = {},
): StopPage => ({
  name: stopPageName(stop),
  file: `artifacts/${stopPageName(stop)}.html`,
  revision: drawing,
  drawnAt: Date.now() - 7 * 60_000,
  older: null,
  changedSinceApproval: false,
  compare: false,
  ...over,
})

export const stopView = (stop: string, over: Partial<StopView>): StopView => ({
  stop,
  gate: null,
  ask: null,
  state: "none",
  page: null,
  facts: null,
  proof: [],
  ...over,
})
