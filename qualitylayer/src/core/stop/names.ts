// Which stages are stops, and what their pages are called. A stop's page is one artifact of the task
// with a reserved name, overwritten each round. Browser-safe: the App imports it.

import type { FactoryGateDef, FactoryStageDef } from "../../factory-contracts.ts"

const PREFIX = "page-"

/** The stop of a review-only task: it has no gate, but the person reads what was found. */
export const REVIEW_STOP = "review"

/** The artifact name of a stop's page: `page-plan`. A stage's id is a valid artifact name as it is. */
export const stopPageName = (stop: string): string => `${PREFIX}${stop}`

/** The artifact name when a file has a stop page's name, else null: `artifacts/page-plan/index.html` → `page-plan`. */
export function stopPageOfFile(fileOrName: string): string | null {
  const name = (fileOrName.replace(/^artifacts\//, "").split("/")[0] ?? "").replace(/\.html$/, "")
  return /^page-[a-z0-9][a-z0-9-]*$/.test(name) ? name : null
}

/** The gate that makes a stage a stop: its first decision that is not a publication; null for none. */
export function stopOf(stage: Pick<FactoryStageDef, "gates" | "gateOrder">): FactoryGateDef | null {
  for (const id of stage.gateOrder) {
    const gate = stage.gates[id]
    if (gate !== undefined && gate.kind !== "publish") return gate
  }
  return null
}
