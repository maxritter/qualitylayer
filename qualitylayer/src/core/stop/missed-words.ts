// Why a check of a factory did not count, in a person's words. Its raw answer is in the agent's reply. Pure: the
// server and the App say the same.

import type { ComponentCheckRecord } from "../../factory-contracts.ts"

/** It ran and its own answer could not be read or contradicts itself. */
export const NO_ANSWER = "gave no answer"

const UNREADABLE = /^(?:Malformed|Invalid|Rejected|Check reported|Process terminated|SARIF)\b/

export const unanswered = ({ outcome, reason = "" }: ComponentCheckRecord): boolean =>
  outcome === "unverified" && UNREADABLE.test(reason)

export const missedWhy = (record: ComponentCheckRecord): string =>
  unanswered(record) ? NO_ANSWER : (record.reason ?? "")
