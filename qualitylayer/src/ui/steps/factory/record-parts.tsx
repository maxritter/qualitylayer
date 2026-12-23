// What a factory's pages show of one check or review: how it ended, in a line, and what it found when
// the row is opened. A tool that is not here and a result nobody can trust are both "Not run", never
// a pass. The rows are the step pages' own (`NumberedRows`), so a factory's stage reads like Verify.

import { CheckIcon, CircleDashedIcon, MinusIcon, XIcon } from "lucide-react"
import type { ReactElement, ReactNode } from "react"
import type {
  CheckOutcome,
  ComponentCheckRecord,
  QlCheckFinding,
  ResolvedFactoryRun,
} from "../../../factory-contracts.ts"
import { WhoMark } from "../../kit/WhoMark.tsx"
import { type NumberedRow, NumberedRows } from "../../step-page/kit/NumberedRows.tsx"
import { checkName, detailOf, gistOf } from "./stage-words.ts"

export const OUTCOME: Record<CheckOutcome, string> = {
  passed: "Passed",
  failed: "Failed",
  "not-needed": "Not needed",
  unavailable: "Not run",
  unverified: "Not run",
}

type Mark = CheckOutcome | "running" | "waiting"

const MARK = {
  passed: [CheckIcon, "done"],
  failed: [XIcon, "fail"],
  "not-needed": [MinusIcon, "none"],
  unavailable: [CircleDashedIcon, "none"],
  unverified: [CircleDashedIcon, "none"],
  waiting: [CircleDashedIcon, "none"],
} as const

/** The row's badge: Done means' own number badge with the result in place of the number. */
export function OutcomeMark({ outcome }: { outcome: Mark }): ReactElement {
  if (outcome === "running")
    return (
      <span data-state="run">
        <WhoMark who="agent" running />
      </span>
    )
  const [Icon, state] = MARK[outcome]
  return (
    <span data-state={state}>
      <Icon className="size-3" strokeWidth={2.5} aria-hidden="true" />
    </span>
  )
}

/** `1 failed · 2 not run · 3 passed`, in the order a person needs it; empty with no records. */
export function outcomeLine(records: readonly { outcome: CheckOutcome }[]): string {
  const count = (...outcomes: CheckOutcome[]) =>
    records.filter((record) => outcomes.includes(record.outcome)).length
  return [
    [count("failed"), "failed"],
    [count("passed"), "passed"],
    [count("unavailable", "unverified"), "not run"],
    [count("not-needed"), "not needed"],
  ]
    .filter(([n]) => n !== 0)
    .map(([n, word]) => `${n} ${word}`)
    .join(" · ")
}

/** A finding's place in the code; a finding without a line names the file alone. */
function placeOf({ file, startLine }: QlCheckFinding): string | null {
  if (!file) return null
  return typeof startLine === "number" ? `${file}:${startLine}` : file
}

function FindingList({ findings }: { findings: readonly QlCheckFinding[] }) {
  if (findings.length === 0) return null
  return (
    <ul className="fs-findings">
      {findings.map((finding) => {
        const place = placeOf(finding)
        return (
          <li key={finding.id} className="fs-finding">
            <span className="fs-finding-head">
              <span className="fs-chip">{finding.severity}</span>
              {place ? <code className="fs-finding-loc">{place}</code> : null}
            </span>
            <span>{finding.message}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** The right end of a row: what was found, then the result in words. */
export function RowEnd({ gist, word, failed }: { gist: string; word: string; failed?: boolean }) {
  return (
    <span className="dsc-tag fs-end" data-failed={failed || undefined}>
      {gist !== "" ? <span className="fs-gist">{gist}</span> : null}
      <b>{word}</b>
    </span>
  )
}

function recordBody(record: ComponentCheckRecord, detail: string | null): ReactNode {
  const { findings, notChecked, point } = record
  if (detail === null && findings.length === 0 && notChecked.length === 0) return null
  const missed = notChecked.map(({ path, reason }) => (path ? `${path} (${reason})` : reason))
  return (
    <>
      <FindingList findings={findings} />
      {/* A finding already says what its reviewer said. */}
      {detail === null || (point === "review" && findings.length > 0) ? null : point ===
        "review" ? (
        <p className="m-0">{detail}</p>
      ) : (
        <pre className="rvw-term">{detail}</pre>
      )}
      {missed.length > 0 ? <p className="m-0">Not checked: {missed.join(" · ")}</p> : null}
    </>
  )
}

/** One recorded check or review as a row: open when it failed, closed otherwise. */
export function recordRow(
  spec: ResolvedFactoryRun["pinnedSpec"],
  record: ComponentCheckRecord,
  lead?: ReactNode,
): NumberedRow {
  const failed = record.outcome === "failed"
  return {
    key: `${record.point}:${record.stepId}:${record.candidateDigest}:${record.outcome}`,
    n: <OutcomeMark outcome={record.outcome} />,
    title: (
      <span className="fs-name">
        {lead}
        {checkName(spec, record)}
      </span>
    ),
    tag: <RowEnd gist={gistOf(spec, record)} word={OUTCOME[record.outcome]} failed={failed} />,
    body: recordBody(record, detailOf(spec, record)),
    open: failed,
    testId: record.point === "review" ? "factory-review-lane" : "factory-check-row",
  }
}

export function RecordRows({
  spec,
  records,
}: {
  spec: ResolvedFactoryRun["pinnedSpec"]
  records: readonly ComponentCheckRecord[]
}) {
  return <NumberedRows rows={records.map((record) => recordRow(spec, record))} shown={12} />
}
