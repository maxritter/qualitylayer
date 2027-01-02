// What the factory's own checks and reviews found on the lines of the change, followed through their
// rounds.

import { createHash } from "node:crypto"
import type {
  ComponentCheckRecord,
  QlCheckFinding,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import { recordedChecks } from "../factory-runtime/recorded-checks.ts"
import { openId } from "../factory-runtime/settled.ts"
import type { LineFinding } from "./line-finding.ts"

/** One finding of a check through its rounds: as it was last named, and the record that named it. */
type Followed = { id: string; label: string; check: string } & Named
type Named = { finding: QlCheckFinding; record: ComponentCheckRecord }

const sameWords = (a: QlCheckFinding, b: QlCheckFinding): boolean =>
  a.file === b.file && a.message === b.message

/** The findings of one run of a check, taken up from the rounds before it or added as new. */
function takeRound(
  all: Followed[],
  round: { check: string; label: string; record: ComponentCheckRecord },
  before: ComponentCheckRecord | undefined,
): void {
  const { check, label, record } = round
  const take = (finding: QlCheckFinding, sameOne: (each: Followed) => boolean): boolean => {
    const known = all.find(
      (each) => each.check === check && sameWords(each.finding, finding) && sameOne(each),
    )
    if (known) Object.assign(known, { finding, record })
    return known !== undefined
  }
  const unplaced = record.findings.filter(
    (finding) => !take(finding, (each) => each.finding.startLine === finding.startLine),
  )
  for (const finding of unplaced) {
    if (take(finding, (each) => each.record === before)) continue
    const { file, message, startLine } = finding
    let id = JSON.stringify([check, file, message, startLine])
    // The one first named on this line moved on, and another came in its place.
    while (all.some((each) => each.id === id)) id += "+"
    all.push({ id, label, check, finding, record })
  }
}

/**
 * What each check and review reported on lines, through all rounds. A finding is known by its words and
 * its line, or, where its line moved since the round before, by its words: a reviewer numbers its
 * findings anew each round.
 */
function followed(run: ResolvedFactoryRun): (Followed & { latest: boolean })[] {
  const all: Followed[] = []
  const last = new Map<string, ComponentCheckRecord>()
  for (const { record, check, label = record.stepId } of recordedChecks(run)) {
    if (record.outcome === "not-needed" || record.outcome === "unavailable") continue
    takeRound(all, { check, label, record }, last.get(check))
    last.set(check, record)
  }
  return all.map((each) => ({ ...each, latest: last.get(each.check) === each.record }))
}

/** What happened since: what the agent left with a reason or says it fixed, and whether a file changed. */
type Since = {
  left: ReadonlyMap<unknown, { why: string }>
  fixed: ReadonlyMap<unknown, number>
  changed: (record: ComponentCheckRecord, file: string) => boolean
}

/** A review the factory requires reads its fix again; any other finding is over once its file changed. */
function stageState(
  run: ResolvedFactoryRun,
  { finding, record, latest }: Named & { latest: boolean },
  { left, fixed }: Since,
  changed: boolean,
): Pick<LineFinding, "state" | "reason" | "changed"> {
  const settledAs = openId(record, finding)
  const reason = left.get(settledAs)?.why
  if (latest && reason !== undefined) return { state: "kept", reason }
  if (fixed.has(settledAs)) return { state: "fixed" }
  if (!latest) return { state: "fixed" }
  if (record.outcome !== "failed") return { state: "noted", ...(changed ? { changed } : {}) }
  const readAgain = run.pinnedSpec.reviews[record.stepId]?.required === true
  return { state: changed && !readAgain ? "fixed" : "open" }
}

/** What the factory's own checks and reviews found: open while it blocks, fixed once a later run is without it. */
export function stageFindings(
  run: ResolvedFactoryRun,
  files: readonly string[],
  since: Since,
): LineFinding[] {
  return followed(run).flatMap((each): LineFinding[] => {
    const { id, label, finding, record, latest } = each
    const { file: named, startLine: line } = finding
    const file = named ? files.find((f) => f === named || f.endsWith(`/${named}`)) : undefined
    if (!file || !line) return []
    // Something small that a later run no longer names was never waited for: it needs no "fixed".
    if (!latest && record.outcome !== "failed") return []
    return [
      {
        id: `stage:${createHash("sha256").update(id).digest("hex").slice(0, 16)}`,
        by: label,
        file,
        line,
        what: finding.message,
        ...stageState(run, each, since, since.changed(record, file)),
      },
    ]
  })
}
