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

/** One result of a story: what it says, how it is proven, and what shows it once it is. */
export type DemoPoint = { n: number; title: string; how: string; label: string; evidence: Evidence }

const SETTLED: readonly ProofRowState[] = ["proven", "confirmed", "failed"]

export const proofRow = (point: DemoPoint, state: ProofRowState): ProofRow => ({
  point: point.n,
  title: point.title,
  how: point.how,
  label: point.label,
  state,
  words: RESULT_WORDS[state],
  evidence: SETTLED.includes(state) ? point.evidence : [],
})

/** The line above a page: the results as far as they are proven, and the checks that ran. */
export function demoFacts(
  proof: readonly ProofRow[],
  over: Partial<Omit<StopFacts, "words" | "points">> = {},
  said: "proven" | "hold" = "proven",
): StopFacts {
  const facts = {
    points: proof.length > 0 ? countProven(proof) : null,
    checks: null,
    notRun: [],
    red: [],
    moved: false,
    ...over,
  }
  return { ...facts, words: factsWords(facts, said) }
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
