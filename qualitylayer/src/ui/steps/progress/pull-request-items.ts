// The open pull request as rows, the last list of a task: the agent's watch, the checks GitHub runs,
// and what reviewers said. What waits on the person stands in the card above the list, not here.

import type { PrCheck, PrRemarkRow, PrThreadRow } from "../../../core/ship/pr-record.ts"
import {
  type PrWatchState,
  type PullRequestLife,
  type ReviewerLine,
  reviewerLines,
  watchWords,
} from "../../../core/ship/pr-words.ts"
import { filledDetail, type StageItem, type StageItemState } from "./items.ts"
import { gateRows, vetoRows } from "./pull-request-gates.ts"

const WATCH: Record<PrWatchState, StageItemState> = {
  watching: "working",
  fixing: "working",
  resolving: "working",
  green: "done",
  "gave-up": "failed",
  person: "waiting",
  "no-checks": "waiting",
  "timed-out": "not-run",
}

/** The checks that need a look first. */
const ORDER: Record<PrCheck["result"], number> = { failed: 0, running: 1, passed: 2 }

const CHECK: Record<PrCheck["result"], StageItemState> = {
  failed: "failed",
  running: "working",
  passed: "done",
}

const REVIEWER: Record<ReviewerLine["kind"], StageItemState> = {
  asked: "waiting",
  approved: "done",
  changes: "failed",
  commented: "done",
  dismissed: "not-needed",
  lapsed: "waiting",
}

const isUrl = (text: string) => /^https?:\/\//.test(text)

function agentRows({ watch, wake }: PullRequestLife): StageItem[] {
  const words = watchWords(watch)
  return [
    ...(watch && words !== null
      ? [{ key: "watch", title: words, state: WATCH[watch.state] } satisfies StageItem]
      : []),
    ...(wake
      ? [
          {
            key: "wake",
            title: `${wake.state === "woken" ? "Agent woken" : "Agent not woken"} about ${wake.what}`,
            state: wake.state === "woken" ? "done" : "waiting",
            ...(wake.reason ? { detail: { text: wake.reason } } : {}),
          } satisfies StageItem,
        ]
      : []),
  ]
}

const checkRow = (check: PrCheck, fixing: boolean): StageItem => ({
  key: `check-${check.name}`,
  title: check.name,
  state: check.result === "failed" && fixing ? "fixing" : CHECK[check.result],
  ...(check.result === "running" ? { word: "running" } : {}),
  ...(check.result === "failed"
    ? {
        detail: filledDetail({
          ...(check.summary ? { text: check.summary } : {}),
          ...(isUrl(check.detail) ? { link: { href: check.detail, label: "Read the log" } } : {}),
        }),
      }
    : {}),
})

const placeOf = (path: string, line: number | null) =>
  `${path.split("/").slice(-2).join("/")}${line === null ? "" : `:${line}`}`

const threadTitle = ({ by, path, line }: PrThreadRow) =>
  path === "" ? `${by} commented` : `${by} on ${placeOf(path, line)}`

/** The App's way to hand a held thread or comment to the agent; absent where the list only shows. */
export type HandOver = (id: string) => Promise<void>

/**
 * Words from someone who cannot write to the repository are held: the agent is not woken about them
 * and does not read them until the person hands them over. The person reads them in the row.
 */
function heldRow(
  { id, by, text = "", url = "" }: Pick<PrRemarkRow, "id" | "by" | "text" | "url">,
  thread: PrThreadRow | null,
  hand: HandOver | undefined,
): StageItem {
  const who = thread?.heldBy ?? by
  return {
    key: `held-${id}`,
    title: thread ? threadTitle(thread) : `${by} commented`,
    state: "waiting",
    gist: "held for you",
    detail: {
      text: `${text}\n\n${who} cannot write to this repository, so your agent has not read this.`,
      ...(url
        ? { link: { href: url, label: thread?.path ? "Open the line" : "Open the comment" } }
        : {}),
      ...(hand ? { action: { label: "Hand to agent", run: () => hand(id) } } : {}),
    },
  }
}

function heldRows({ threads, remarks = [] }: PullRequestLife, hand: HandOver | undefined) {
  return [
    ...threads.filter((each) => each.outside).map((each) => heldRow(each, each, hand)),
    ...remarks.filter((each) => each.outside).map((each) => heldRow(each, null, hand)),
  ]
}

function reviewRows(life: PullRequestLife): StageItem[] {
  const people = reviewerLines(life.reviewers)
  // A comment that waits on the person is asked in the card above.
  const settled = life.threads.filter(
    (thread) => thread.outside !== true && !life.waiting.threadIds.includes(thread.id),
  )
  // A reviewer who asked for changes has a line of their own: the general one would say it twice.
  const unnamed = life.changesRequested && !people.some((line) => line.kind === "changes")
  return [
    ...people.map((line) => ({
      key: `reviewer-${line.text}`,
      title: line.text,
      state: REVIEWER[line.kind],
    })),
    ...(unnamed
      ? [{ key: "changes", title: "A reviewer asked for changes", state: "failed" as const }]
      : []),
    ...settled.map((thread) => ({
      key: `thread-${thread.id}`,
      title: threadTitle(thread),
      state: life.waiting.left ? ("waiting" as const) : ("done" as const),
      gist: life.waiting.left ? "left for now" : "settled with your agent",
      detail: filledDetail({
        text: thread.text,
        ...(thread.url
          ? {
              link: {
                href: thread.url,
                label: thread.path === "" ? "Open the comment" : "Open the line",
              },
            }
          : {}),
      }),
    })),
  ]
}

export function pullRequestItems(life: PullRequestLife, hand?: HandOver): StageItem[] {
  const fixing = life.watch?.state === "fixing"
  if (life.state === "merged") return gateRows(life, false)
  if (life.state === "closed") return []
  return [
    ...agentRows(life),
    ...[...life.checks]
      .sort((a, b) => ORDER[a.result] - ORDER[b.result])
      .map((check) => checkRow(check, fixing)),
    ...gateRows(life, fixing),
    ...vetoRows(life),
    ...heldRows(life, hand),
    ...reviewRows(life),
  ]
}
