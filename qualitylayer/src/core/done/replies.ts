// The replies of `done` while something is open: what is missing, who reads, what waits for the person.

import type { Ctx } from "../../ctx.ts"
import { changedSinceRound } from "../factory-runtime/found-block.ts"
import { ANSWER_WAIT, outsideApp } from "../gate/outside-wait.ts"
import { waitsForPerson } from "../open-items.ts"
import type { Task } from "../task/store.ts"
import { NO_ANSWER, SEAT_NAMES } from "./left-open.ts"
import type { ReviewState } from "./reviewers.ts"
import type { DoneReply, MissingItem } from "./types.ts"

const DONE = "qualitylayer done"

export const EACH_COMMENT =
  'Do what each comment asks and answer it: `qualitylayer comments resolve <id> --answer "<what changed>"`.'

const EACH_POINT = `Show points with commands in one go, \`${DONE} --prove "<n>[,<n>]: <command>"\` as often as you need it, or with \`qualitylayer evidence shot <name> --url <address> --point <n>\`.`

const FIXES =
  'Prove each fix with a test. A finding is over once a file it names changed; where the fix is elsewhere, add `--fixed "<id>"`. Only a sensitive place is read again by itself: whether somebody reads another fix is yours to decide (`qualitylayer review ask`).'

const byReviewer = ({ what }: MissingItem): boolean =>
  Object.values(SEAT_NAMES).some((name) => what.startsWith(`${name}: `))

/** `atWork`: who still reads the change meanwhile. */
export function missingReply(
  task: Task,
  missing: MissingItem[],
  atWork: readonly string[] = [],
): DoneReply {
  const one = missing.length === 1
  const words = [
    `${one ? "One thing is" : `${missing.length} things are`} missing. Fix ${one ? "it" : "them"}, with every case of the same kind, then run \`${DONE}\` again: it repeats each check and each proof that is older than the code itself.`,
    ...(atWork.length > 0 ? ["Somebody still reads the change; go on with this meanwhile."] : []),
    ...(missing.some(({ id }) => id.startsWith("comment:")) ? [EACH_COMMENT] : []),
    ...(missing.some(byReviewer) ? [FIXES] : []),
    ...(missing.some(({ id }) => id.startsWith("point:")) ? [EACH_POINT] : []),
    ...(missing.some(({ leave }) => leave)
      ? [
          `What truly cannot be fixed: \`${DONE} --leave "<id>" --why "<why>"\`, several findings with commas between where one reason fits them; the person reads each as open, with your reason.`,
        ]
      : []),
  ]
  return {
    ...{ task: task.slug, kind: "missing", say: words.join(" "), missing },
    ...(atWork.length > 0 ? { atWork: [...atWork] } : {}),
    then_do: DONE,
  }
}

/** The reviewers to start and those at work; null once everybody has answered. `early`: nothing was run yet. */
export function reviewReply(
  task: Task,
  { start, atWork, open, how, why, moved }: ReviewState,
  page: readonly MissingItem[],
  { toDraw, early = false }: { toDraw: string; early?: boolean },
): DoneReply | null {
  if (start.length + atWork.length === 0) return null
  const names = start.map(({ name }) => name).join(", ")
  const words = [
    start.length > 0
      ? `Now the change is read${why ? `: ${why}` : ""}. Start ${start.length > 1 ? "all of these side by side" : "this one"}: ${names}.${how ? ` ${how}` : ""}`
      : `Still reading. ${NO_ANSWER}`,
    ...page.map(({ what }) => what),
    early
      ? `Once it is started, run \`${DONE}\` again at once: the project's checks and scans run while it reads.`
      : open.length > 0
        ? `What is missing already stands below: fix it meanwhile. ${FIXES} Once they have ended, run \`${DONE}\` again.`
        : `Meanwhile leave the code alone. Once they have ended, run \`${DONE}\` again.`,
  ]
  const say = [changedSinceRound(moved), words.join(" "), start.length > 0 && toDraw]
    .filter(Boolean)
    .join("\n\n")
  const missing = open.length > 0 ? { missing: open } : {}
  return { task: task.slug, kind: "review", say, start, atWork, ...missing, then_do: DONE }
}

/** What only the person can go on with, once everything else is done; null when nothing waits. */
export async function waitingReply(ctx: Ctx, task: Task): Promise<DoneReply | null> {
  const open = await waitsForPerson(ctx, task)
  if (open.length === 0) return null
  const asked = open.filter(({ source }) => source === "question")
  const wait = asked.length > 0 && outsideApp(ctx, task) ? { wait: ANSWER_WAIT } : {}
  return {
    task: task.slug,
    kind: "waiting",
    say: `Everything else is done; this waits for the person. Say so in one line, then ${"wait" in wait ? `run \`${ANSWER_WAIT}\` and` : "end your turn, and"} run \`${DONE}\` again once they answered.`,
    for: open.map(({ id, source, text }) =>
      source === "need" ? `${text} (\`qualitylayer need resolved ${id}\` closes it)` : text,
    ),
    ...wait,
  }
}
