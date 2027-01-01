// `verdict <review>`: a reviewer hands in its answer, once and in its own words. The answer is kept
// whole beside what QualityLayer read out of it; handed in again, the new one replaces the old.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { redactTaskRecords } from "../code-quality/scanners/redact.ts"
import { RECORDS_DIR } from "../docs/names.ts"
import { reportProgress } from "../helpers.ts"
import type { Task } from "../task/store.ts"
import type { VerdictEntry } from "../verdicts.ts"
import { verdictsDir, verdictsPath } from "../verdicts-read.ts"
import { entriesOf, NO_VERDICT, readAnswer } from "./answer.ts"
import { filesNow, findingsOf, keepEnded, type Review, readReviews } from "./reviews.ts"

/** The review an id names, when it is still its seat's own: a later one replaced it otherwise. */
export async function reviewNamed(
  ctx: Ctx,
  task: Task,
  id: string,
): Promise<{ review: Review; replaced: boolean } | null> {
  const all = await readReviews(ctx, task)
  const review = all.find((each) => each.id === id)
  if (review === undefined) return null
  return { review, replaced: all.findLast(({ seat }) => seat === review.seat)?.id !== id }
}

export async function keepLines(
  ctx: Ctx,
  task: Task,
  id: string,
  entries: readonly VerdictEntry[],
): Promise<void> {
  await ctx.fs.mkdir(verdictsDir(task))
  const lines = entries.map((entry) => `${JSON.stringify(entry)}\n`).join("")
  await ctx.fs.atomicWrite(verdictsPath(task, id), lines)
}

/** The first `src/a.ts:12` in a text. */
function placeIn(text: string): string | undefined {
  for (const [run] of text.matchAll(/[\w@./:-]+/g)) {
    const parts = run.split(":")
    for (const [at, path] of parts.entries()) {
      const line = /^\d+/.exec(parts[at + 1] ?? "")?.[0]
      const dot = path.lastIndexOf(".")
      if (line !== undefined && dot > 0 && /^\w+$/.test(path.slice(dot + 1)))
        return `${path}:${line}`
    }
  }
  return undefined
}

/** Long enough to be a secret, or a part of one. */
const TOKEN = /\S{8,}/g

/**
 * A line that held a secret is gone from the kept answer; what it ruled still counts. Its words go, and
 * the place it names stays.
 */
function withoutSecrets(
  written: string,
  kept: string,
): <T extends Pick<VerdictEntry, "text">>(entry: T) => T {
  const lines = kept.split("\n")
  const removed = written.split("\n").filter((line, at) => line !== lines[at])
  const tokens = removed.flatMap((line) => line.match(TOKEN) ?? [])
  return (entry) => {
    if (!tokens.some((token) => entry.text.includes(token))) return entry
    const place = placeIn(entry.text)
    return {
      ...entry,
      text: [place, "The reviewer quoted a secret here, so its words were removed."]
        .filter(Boolean)
        .join(" "),
    }
  }
}

export async function handIn(
  ctx: Ctx,
  task: Task,
  { review, replaced }: { review: Review; replaced: boolean },
  text: string,
  by = "fresh helper",
): Promise<Result<unknown>> {
  if (replaced || task.stage !== "verify")
    return err({
      code: "bad_args",
      message:
        "This review was replaced by a later one or its task is over, so nothing is recorded. Stop here.",
    })
  const answer = readAnswer(
    text,
    review.points.map(({ n }) => n),
  )
  if (!answer.verdict) return err({ code: "bad_args", message: NO_VERDICT })
  const file = `${RECORDS_DIR}/review-${review.seat}-${review.round}.md`
  await ctx.fs.mkdir(join(task.dir, RECORDS_DIR))
  await ctx.fs.writeFile(join(task.dir, file), `${text.trim()}\n`)
  // Its words reach the page and the pull request: a secret it quoted goes first.
  await redactTaskRecords(ctx, task)
  const clean = withoutSecrets(text.trim(), await ctx.fs.readFile(join(task.dir, file)))
  const at = ctx.clock.now()
  const entries = entriesOf(answer, at).map(clean)
  await keepLines(ctx, task, review.id, entries)
  const failed = findingsOf(review.seat, entries).length
  await keepEnded(ctx, task, review.id, {
    result: failed === 0 ? "pass" : "fail",
    judge: by.replace(/\s+/g, " ").trim(),
    at,
    files: await filesNow(ctx, task),
    answer: file,
  })
  await reportProgress(ctx, review.helper, "done").catch(() => false)
  return ok({
    recorded: true,
    file,
    message: "Recorded. Say in two sentences what you found, and stop.",
  })
}
