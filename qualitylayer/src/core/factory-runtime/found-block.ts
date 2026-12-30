// What a factory's checks and reviewers report, in lines. It quotes the repository and whatever a
// command printed, so it reaches an agent only as a quoted block.

import type { ComponentCheckRecord, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { quotedBlock } from "../quoted.ts"
import { holdsWork, openId } from "./settled.ts"
import { leaveFinding } from "./stage-findings.ts"

/** At most this many findings of one record are written out; the rest is counted. */
const MAX_FINDINGS = 50

function findingLines(record: ComponentCheckRecord): string {
  const { findings, findingsDropped } = record
  const lines = findings.slice(0, MAX_FINDINGS).map((f) => {
    const at = f.file ? `${f.file}${f.startLine ? `:${f.startLine}` : ""} ` : ""
    const id = openId(record, f)
    return `\n  - ${f.severity} · ${at}${f.message}${id === null ? "" : ` (${id})`}`
  })
  const more = findings.length + findingsDropped - lines.length
  return `${lines.join("")}${more > 0 ? `\n  - ${more} more, not listed here` : ""}`
}

/** One record in a line: the check or review, what came of it and why. */
function recordLine(record: ComponentCheckRecord): string {
  const reason = record.reason && record.reason !== record.summary ? ` (${record.reason})` : ""
  return `- ${record.stepId}: ${record.summary}${reason}${findingLines(record)}`
}

/** The files that changed while the checks ran, as one line; empty without any. */
export const changedLine = (files: readonly string[] = [], since = "meanwhile"): string =>
  files.length > 0
    ? `Changed ${since}: ${files.slice(0, 20).join(", ")}${files.length > 20 ? `, ${files.length - 20} more` : ""}`
    : ""

/** Why a review is asked for again: what changed since it was handed out; empty where nothing did. */
export const changedSinceRound = (files: readonly string[]): string =>
  files.length > 0
    ? `${quotedBlock(changedLine(files, "since the last round"))}\nFiles the product or a tool generates belong in .gitignore.`
    : ""

/** The records as lines, for the person's records. */
export const recordLines = (records: readonly ComponentCheckRecord[]): string =>
  records.map(recordLine).join("\n")

/** The records as quoted data, for an agent. */
export const foundBlock = (records: readonly ComponentCheckRecord[]): string =>
  quotedBlock(recordLines(records))

/** The records without the findings the agent settled with a reason (stage-findings.ts). */
function unsettled(record: ComponentCheckRecord, left: ReadonlyMap<unknown, unknown>) {
  if (record.findings.length === 0) return [record]
  const findings = record.findings.filter((each) => !left.has(openId(record, each)))
  return findings.length === 0 ? [] : [{ ...record, findings }]
}

/** The same where they hold the work up: what is not settled yet, with the way to settle it without a fix. */
export function holdingBlock(
  run: ResolvedFactoryRun,
  records: readonly ComponentCheckRecord[],
  left: ReadonlyMap<unknown, unknown>,
): string {
  const held = records.filter(
    (record) =>
      record.findings.some((each) => openId(record, each) !== null) &&
      holdsWork(run, record, new Map()),
  )
  const how = held.some((record) => holdsWork(run, record, left))
    ? leaveFinding(run)
    : "What held the change is settled with your reason."
  return [
    foundBlock(records.flatMap((record) => unsettled(record, left))),
    held.length > 0 ? how : "",
  ]
    .filter(Boolean)
    .join("\n")
}
