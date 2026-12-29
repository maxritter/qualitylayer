// What the Verify quality pass still owes, from the blocks its review recorded.

import type { QualityBlock, QualityItem, QualityRole } from "./polish.ts"

/** Fixed before the judge: a critical or high security finding. */
const isSevereFinding = (item: QualityItem): boolean =>
  item.severity === "critical" || item.severity === "high"

const INCOMPLETE_RESULT =
  /^(?:partial|partly|incomplete|blocked|not checked|not done|not reviewed|not run|unfinished|stopped|skipped|inconclusive|unverified|unable)\b/i

/** What the review says it left out, else its own result where that says it is not whole; "" when it is. */
function leftOut(block: QualityBlock): string {
  if (block.notChecked.length > 0)
    return [...new Set(block.notChecked)].map((each) => each.replace(/\.$/, "")).join("; ")
  const results = [block.recheckResult, block.result]
  return results.find((result) => result && INCOMPLETE_RESULT.test(result)) ?? ""
}

/** What the pass still owes, in the order it is handed out. */
export type Owed =
  | { kind: "run"; role: QualityRole }
  | { kind: "unread"; role: QualityRole; lines: string[] }
  | { kind: "fix"; role: QualityRole; items: QualityItem[] }
  | { kind: "recheck"; ids: string[] }
  | { kind: "coverage"; role: QualityRole; why: string; ran: boolean }

export function owedQuality(
  roles: readonly QualityRole[],
  blocks: Map<QualityRole, QualityBlock>,
): Owed[] {
  const found: Owed[] = []
  for (const role of roles) {
    const block = blocks.get(role)
    // A heading alone is a helper that has not finished: the step is done once its result line is written.
    if (block === undefined || block.result === null) {
      found.push({ kind: "run", role })
      continue
    }
    if (block.unread.length > 0) {
      found.push({ kind: "unread", role, lines: block.unread })
      continue
    }
    const open = block.items.filter((item) => isSevereFinding(item) && !item.ticked)
    if (open.length > 0) {
      found.push({ kind: "fix", role, items: open })
      continue
    }
    // A security finding that was fixed is checked again.
    const unchecked = block.items.filter(
      (item) => isSevereFinding(item) && !block.rechecked.has(item.id),
    )
    if (unchecked.length > 0) found.push({ kind: "recheck", ids: unchecked.map((item) => item.id) })
    const why = leftOut(block)
    if (why !== "") {
      const ran = !INCOMPLETE_RESULT.test(block.recheckResult ?? block.result)
      found.push({ kind: "coverage", role, why, ran })
    }
  }
  return found
}
