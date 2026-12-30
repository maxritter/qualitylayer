// The rounds of the independent review as the pages, the pull request and the exports read them. Those
// of 16.0 stand in its Markdown and come first; later ones are read from the reviewers' own lines.

import type { Ctx } from "../../ctx.ts"
import { type Iteration, parseIterations, type Verdict } from "../docs/build-log-iterations.ts"
import { LOGS } from "../docs/names.ts"
import type { Task } from "../task/store.ts"
import type { VerdictEntry } from "../verdicts.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import { readEnded, readReviews } from "./reviews.ts"

type RoundTask = Pick<Task, "dir"> & Partial<Pick<Task, "runtimeDir">>

const verdictOf = ({ item, verdict, text, evidence }: VerdictEntry): Verdict => {
  const [kind = "", subject = ""] = item.split(":")
  return {
    verdict: verdict.toUpperCase() as Verdict["verdict"],
    kind,
    subject,
    text: evidence !== undefined && !text.includes(evidence) ? `${text} — \`${evidence}\`` : text,
    line: 0,
  }
}

/** The rounds that ended, from 1. A second look carries what the one before said of the other points. */
export async function ownRounds(ctx: Ctx, task: RoundTask): Promise<Iteration[]> {
  const { runtimeDir } = task
  if (runtimeDir === undefined) return []
  const rounds: Iteration[] = []
  for (const { id, seat, points } of await readReviews(ctx, { runtimeDir })) {
    const ended = seat === "independent" ? await readEnded(ctx, { runtimeDir }, id) : null
    if (ended === null) continue
    const said = (await readAllVerdictEntries(ctx, { runtimeDir }, id)).map(verdictOf)
    const ruled = new Set(points.map(({ n }) => String(n)))
    const carried = (rounds.at(-1)?.verdicts ?? []).filter(
      ({ kind, subject }) => kind === "done" && !ruled.has(subject),
    )
    rounds.push({
      n: rounds.length + 1,
      result: ended.result,
      judge: ended.judge,
      assignment: id,
      verdicts: [...carried, ...said],
      pictures: [],
      tryIt: [],
      line: 0,
    })
  }
  return rounds
}

/** Every round the independent reviewers recorded, oldest first. */
export async function readRounds(ctx: Ctx, task: RoundTask): Promise<Iteration[]> {
  // Until version 17: 16.0 kept its rounds in the Markdown.
  const text = await ctx.fs.readFile(`${task.dir}/${LOGS.verify}`).catch(() => "")
  const earlier = parseIterations(text)
  const last = earlier.at(-1)?.n ?? 0
  return [...earlier, ...(await ownRounds(ctx, task)).map((own) => ({ ...own, n: last + own.n }))]
}
