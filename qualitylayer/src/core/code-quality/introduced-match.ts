// Which findings are new or worse than in the code before a change. They match by path, rule and the
// function Qlty names in its message, never by source text, so an edited string, a moved function or
// a shifted line is not new. A finding that keeps its function's name pairs with the same name; a
// renamed or extracted function draws on the complexity its file's rule gave up; a function moved to
// another edited file keeps its name.

import type { ReviewedFinding } from "./project.ts"

export type Row = { path: string; rule: string; message: string; actual?: number }

export type HealthChange<F extends Row = ReviewedFinding> = {
  finding: F
  kind: "new" | "worsened"
  /** The metric before, for a worsened finding. */
  from?: number
}

/** A file's own total: a file over its limit that grows a little is old debt, not new. */
const FILE_LEVEL_RULES = new Set(["qlty:file-complexity"])
export const aboutWholeFile = (rule: string): boolean => FILE_LEVEL_RULES.has(rule)

/** The function or method Qlty names after its count ("…(count = 7): classify"); empty when none. */
export const symbolOf = (message: string): string =>
  /\(\w+ = [\d.]+\):(.+)$/.exec(message)?.[1]?.trim() ?? ""

const amount = (row: Row): number => row.actual ?? 1
const exactKey = (row: Row) => `${row.path}\0${row.rule}\0${symbolOf(row.message)}`
const fileRuleKey = (row: Row) => `${row.path}\0${row.rule}`

function groupDescending<T extends Row>(rows: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const key = exactKey(row)
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  for (const list of groups.values()) list.sort((a, b) => amount(b) - amount(a))
  return groups
}

type Pass<F extends Row> = {
  changes: HealthChange<F>[]
  unmatched: F[]
  leftover: Row[]
  budget: Map<string, number>
}

function addBudget(budget: Map<string, number>, row: Row, value: number): void {
  if (value > 0) budget.set(fileRuleKey(row), (budget.get(fileRuleKey(row)) ?? 0) + value)
}

function compare<F extends Row>(pass: Pass<F>, finding: F, before: Row): void {
  if (amount(finding) > amount(before)) {
    if (!aboutWholeFile(finding.rule))
      pass.changes.push({ finding, kind: "worsened", from: before.actual })
  } else addBudget(pass.budget, finding, amount(before) - amount(finding))
}

/** Same path, rule and function: pair the largest with the largest. */
function pairExact<F extends Row>(current: readonly F[], base: readonly Row[]): Pass<F> {
  const pass: Pass<F> = { changes: [], unmatched: [], leftover: [], budget: new Map() }
  const before = groupDescending(base)
  for (const [key, rows] of groupDescending(current)) {
    const prior = before.get(key) ?? []
    rows.forEach((finding, index) => {
      const was = prior[index]
      if (was) compare(pass, finding, was)
      else pass.unmatched.push(finding)
    })
    pass.leftover.push(...prior.slice(rows.length))
    before.delete(key)
  }
  for (const rows of before.values()) pass.leftover.push(...rows)
  return pass
}

/** A named function that left one edited file for another keeps its findings. */
function pairMoved<F extends Row>(pass: Pass<F>): void {
  const still: F[] = []
  for (const finding of pass.unmatched) {
    const symbol = symbolOf(finding.message)
    const at = symbol
      ? pass.leftover.findIndex(
          (row) => row.rule === finding.rule && symbolOf(row.message) === symbol,
        )
      : -1
    const was = at >= 0 ? pass.leftover.splice(at, 1)[0] : undefined
    if (was) compare(pass, finding, was)
    else still.push(finding)
  }
  pass.unmatched = still
}

/**
 * The findings in `current` that are new or worse than in `base`. A renamed or extracted function
 * draws on what its file's rule gave up (a finding that vanished, a metric that dropped); only what
 * that cannot cover is new.
 */
export function introducedBetween<F extends Row>(
  current: readonly F[],
  base: readonly Row[],
): HealthChange<F>[] {
  const pass = pairExact(current, base)
  pairMoved(pass)
  for (const row of pass.leftover) addBudget(pass.budget, row, amount(row))
  const smallestFirst = [...pass.unmatched].sort((a, b) => amount(a) - amount(b))
  for (const finding of smallestFirst) {
    const left = pass.budget.get(fileRuleKey(finding)) ?? 0
    if (amount(finding) <= left) pass.budget.set(fileRuleKey(finding), left - amount(finding))
    else pass.changes.push({ finding, kind: "new" })
  }
  return pass.changes.sort(
    (a, b) => a.finding.path.localeCompare(b.finding.path) || amount(b.finding) - amount(a.finding),
  )
}
