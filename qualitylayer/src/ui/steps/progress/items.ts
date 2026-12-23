// One row of the list a stage shows while agents work, whatever the stage is: a step of the build, a
// check, a review, a point of the agent's own list. The adapters beside this file make rows from
// QualityLayer's records; the list (StageList.tsx) only draws them. Plain data, so every rule is
// tested without a page.

import type { VerifyActivity } from "../../../core/verify-activity.ts"
import type { QlCheckFinding } from "../../../factory-contracts.ts"

export type StageItemState =
  | "waiting"
  | "working"
  | "done"
  /** Failed, and agents are on it: theirs, so it stays calm. */
  | "fixing"
  /** Failed, and nobody works on it. */
  | "failed"
  | "not-needed"
  | "not-run"

/** A smaller part named inside an opened row: a task of a step, a point a reviewer rules on. */
export type StageItemPart = {
  key: string
  title: string
  state: StageItemState
  /** What its agent says it is doing. */
  line?: string
}

/** What a row opens to. */
export type StageItemDetail = {
  text?: string
  parts?: readonly StageItemPart[]
  findings?: readonly QlCheckFinding[]
  /** What a command printed. */
  output?: string
  /** The project checks as they ran, with their commit. */
  receipt?: NonNullable<VerifyActivity["projectChecks"]>
  link?: { href: string; label: string }
  /** The one thing the person can do with this row. */
  action?: { label: string; run: () => Promise<void> }
}

export type StageItem = {
  /** Stable over rounds and results: an opened row stays open while its result changes. */
  key: string
  title: string
  state: StageItemState
  /** The word for its state where the usual one does not fit: a check is `running`. */
  word?: string
  /** When its work began: `working · 18 min`. */
  since?: number
  /** A few words on the closed row: `3 findings`, `nothing it reads changed`. */
  gist?: string
  /** The agent that reviews: its mark stands before the title. */
  agent?: string
  /** Opens the Code side at this step of the build. */
  code?: { slice: number; files: number }
  detail?: StageItemDetail
}

export type StageItems = { title: string; items: StageItem[] }

/** `45 min`, `1 h 28 min`; nothing under a minute. */
export function spanWords(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 1) return ""
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`
}

const WORD: Record<StageItemState, string> = {
  waiting: "",
  working: "working",
  done: "",
  fixing: "being fixed",
  failed: "Failed",
  "not-needed": "Not needed",
  "not-run": "Not run",
}

/** The right end of a closed row: `working · 18 min`, `Failed · 3 findings`, `Not run · not installed`. */
export function endWords(item: StageItem, now: number): string {
  const span = item.state === "working" && item.since ? spanWords(now - item.since) : ""
  return [item.word ?? WORD[item.state], span, item.gist].filter(Boolean).join(" · ")
}

/** `2 of 4`: how much is over, of what was needed. */
export function doneWords(items: readonly StageItem[]): string {
  const needed = items.filter((item) => item.state !== "not-needed")
  return needed.length === 0
    ? ""
    : `${needed.filter((item) => item.state === "done").length} of ${needed.length}`
}

/** An opened row with nothing in it is a plain row. */
export function filledDetail(detail: StageItemDetail): StageItemDetail | undefined {
  const { text, parts, findings, output, receipt, link, action } = detail
  const any =
    text ||
    output ||
    receipt ||
    link ||
    action ||
    (parts?.length ?? 0) > 0 ||
    (findings?.length ?? 0) > 0
  return any ? detail : undefined
}

type AtWork = {
  /** An agent works on this very stage: only then a row may read as working. */
  active: boolean
  /** Agents are on what failed here, in this stage or back in an earlier one. */
  fixing: boolean
}

const settleState = (state: StageItemState, { active, fixing }: AtWork): StageItemState => {
  if (state === "working" && !active) return "waiting"
  return state === "failed" && fixing ? "fixing" : state
}

/** Records name what was going on when they were written; who works now decides what the rows say. */
export function settleItems(items: readonly StageItem[], at: AtWork): StageItem[] {
  return items.map(({ word, ...item }) => ({
    ...item,
    state: settleState(item.state, at),
    // The word goes with the state it was given for.
    ...(word && settleState(item.state, at) === item.state ? { word } : {}),
    ...(item.detail?.parts
      ? {
          detail: {
            ...item.detail,
            parts: item.detail.parts.map((part) => ({
              ...part,
              state: settleState(part.state, at),
            })),
          },
        }
      : {}),
  }))
}
