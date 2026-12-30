import { gatesNow } from "./pr-gate-words.ts"
import {
  cleanCheckName,
  type PrThreadRow,
  type PullRequestRecord,
  remarkKey,
  threadWordsKey,
} from "./pr-record.ts"
import { isCommentEvent, WAKE_PERIOD_MS, type WakeEvent } from "./pr-wake-record.ts"

/** A reviewer pauses this long before their comments wake the agent, so a burst is one wake-up. */
export const COMMENT_QUIET_MS = 5 * 60_000

/**
 * What the agent already has of people's comments: the keys `pr watch` told it, and the newest
 * timestamp actually covered by a batch, including the IDs observed at that boundary.
 */
export type CommentsSeen = {
  told: ReadonlySet<string>
  since: number
  boundary?: ReadonlySet<string>
}

const NOTHING_SEEN: CommentsSeen = { told: new Set(), since: 0 }

const named = (names: string[]): string =>
  names.length > 3
    ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
    : names.join(", ")

function notCovered(word: { key: string; at: number }, seen: CommentsSeen): boolean {
  if (word.at <= 0 || word.at < seen.since) return false
  return word.at > seen.since || seen.boundary?.has(word.key) !== true
}

/** Someone else's last word on a thread, by a person; none for a held thread or the person's or an app's own. */
function threadWord(thread: PrThreadRow): { key: string; at: number }[] {
  const key = threadWordsKey(thread)
  const latest = thread.latest
  if (key === null || latest === null || thread.outside === true) return []
  if (latest.mine || latest.bot === true) return []
  // Once handed over, the hand-over is when the thread became new.
  return [{ key, at: Math.max(latest.at, thread.handed ?? 0) }]
}

/**
 * People's new comments as one event: the threads whose latest comment is someone else's and the
 * remarks outside them, by people (bots never wake the agent), younger than a day, not told and not
 * decided before. A held thread or remark is none of them until the person hands it over. None until the newest is `COMMENT_QUIET_MS` old at the read; its key names the batch.
 */
function commentEvents(record: PullRequestRecord, seen: CommentsSeen): WakeEvent[] {
  const read = record.readAt
  const words = [
    ...record.threads.flatMap(threadWord),
    ...(record.remarks ?? [])
      .filter((remark) => remark.bot !== true && remark.outside !== true)
      .map((remark) => ({
        key: remarkKey(remark.id),
        at: Math.max(remark.at, remark.handed ?? 0),
      })),
  ].filter(
    (word) => notCovered(word, seen) && read - word.at < WAKE_PERIOD_MS && !seen.told.has(word.key),
  )
  const newest = words.reduce<(typeof words)[number] | null>(
    (last, word) => (last === null || word.at > last.at ? word : last),
    null,
  )
  if (newest === null || read - newest.at < COMMENT_QUIET_MS) return []
  const what = words.length === 1 ? "a new review comment" : `${words.length} new review comments`
  return [
    {
      key: newest.key,
      what,
      comments: {
        at: newest.at,
        keys: words.filter((word) => word.at === newest.at).map((word) => word.key),
      },
    },
  ]
}

/** Failing checks, a review asking for changes, a conflict. */
function pullRequestEvents(record: PullRequestRecord): WakeEvent[] {
  const failing = record.checks.filter((check) => check.result === "failed")
  return [
    ...(failing.length > 0
      ? [
          {
            key: `checks:${record.head}`,
            what: `failing checks (${named(failing.map((check) => cleanCheckName(check.name)))})`,
          },
        ]
      : []),
    ...(record.changesRequested
      ? [
          {
            key: `review:${record.changesReview ?? record.head}`,
            what: "a review asking for changes",
          },
        ]
      : []),
    ...(record.conflicting === true
      ? [{ key: `conflict:${record.head}`, what: `a conflict with ${record.base || "its base"}` }]
      : []),
  ]
}

/** A gate of the factory failed: once for the commit it judged. One that waits for the person is theirs. */
const gateEvents = (record: PullRequestRecord): WakeEvent[] =>
  gatesNow(record)
    .filter(({ state }) => state === "failed")
    .map(({ id, name, commit, reason }) => ({
      key: `gate:${id}:${commit}`,
      what: `a failed gate (${cleanCheckName(name)}${reason ? `: ${cleanCheckName(reason)}` : ""})`,
    }))

/** What on the pull request could wake the agent, each with the key that makes it one event. */
export function wakeEvents(
  record: PullRequestRecord,
  seen: CommentsSeen = NOTHING_SEEN,
): WakeEvent[] {
  if (record.state === "closed" || record.readAt === 0) return []
  const gates = gateEvents(record)
  if (record.state === "merged") return gates
  return [...pullRequestEvents(record), ...gates, ...commentEvents(record, seen)]
}

/**
 * The one message for the agent: what is new, and the command that tells it what to do. People's
 * words are read through QualityLayer alone, which holds and quotes them, whatever the checks say, and
 * change nothing before the author agrees. The person is away, so nothing is pushed: a committed fix
 * waits for them under *Push the fix*.
 */
export function wakeMessage(
  record: PullRequestRecord,
  events: readonly WakeEvent[],
  { slug: task, beside }: { slug: string; beside: boolean },
): string {
  const number = record.number === null ? "" : ` #${record.number}`
  const which = beside ? ` --pr ${record.url}` : ""
  const news = `QualityLayer: pull request${number} has ${events.map((event) => event.what).join(" and ")}.`
  if (record.state === "merged")
    return `${news} It is merged. Run \`qualitylayer pr watch --wait 0${which}\` for what the gate says and tell the author; a fix is a change of its own.`
  const words = (event: WakeEvent) => event.key.startsWith("review:") || isCommentEvent(event)
  const conflict = events.some((event) => event.key.startsWith("conflict:"))
  return [
    news,
    events.some((event) => !words(event))
      ? `Run \`qualitylayer pr watch --wait 0${which}\`, fix what it names and commit the fix${conflict ? " (a conflict with a merge, not a rebase)" : ""}.`
      : "",
    events.some(words)
      ? `Read what people wrote with ${beside ? "" : `\`qualitylayer next --task ${task}\` (the review threads' triage) and `}\`qualitylayer pr read --task ${task}${which}\`${beside ? "" : " (the rest)"}. Ask the author in the App before changing anything it asks for.`
      : "",
    beside
      ? "It is in another repository: push nothing and reply to nobody before the author says so."
      : "Push nothing and reply to nobody: the author pushes with *Push the fix* in the App.",
  ]
    .filter((line) => line !== "")
    .join(" ")
}
