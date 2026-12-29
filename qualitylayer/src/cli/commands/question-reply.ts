// `reply` and `link` subcommands for `qualitylayer question`: what an answer changed, and the Done
// means points it belongs to.

import { linkPoints, replyBatch } from "../../core/task/question-batch.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type Host, pointsFlag, withDir } from "./question-shared.ts"

type Flags = Record<string, string | true>

function parseReplyArgs(flags: Flags): Result<{ text: string; at: number | undefined }> {
  if (typeof flags.text !== "string")
    return err({
      code: "bad_args",
      message: "usage: qualitylayer question reply <id> --text <what you changed>",
    })
  const at = flags["answer-at"] === undefined ? undefined : Number(flags["answer-at"])
  if (at !== undefined && (!Number.isSafeInteger(at) || at <= 0))
    return err({
      code: "bad_args",
      message: "--answer-at needs the time of the answer, as the reply's command gave it",
    })
  return ok({ text: flags.text, at })
}

export async function replyQuestionCmd(
  ctx: Ctx,
  task: Host,
  raw: string,
  flags: Flags,
): Promise<Result<unknown>> {
  const parsed = parseReplyArgs(flags)
  if (!parsed.ok) return parsed
  const linked = await pointsFlag(ctx, task, flags.points)
  if (!linked.ok) return linked
  const result = await replyBatch(ctx, task, raw, parsed.data.text, parsed.data.at)
  if (!result.ok) return result
  if (linked.data !== null) {
    const set = await linkPoints(ctx, withDir(task), raw, linked.data)
    if (!set.ok) return set
  }
  return ok({ replied: raw, ...(linked.data !== null ? { points: linked.data } : {}) })
}

export async function linkQuestionCmd(
  ctx: Ctx,
  task: Host,
  raw: string,
  points: string | true | undefined,
): Promise<Result<unknown>> {
  if (raw === "" || points === undefined)
    return err({
      code: "bad_args",
      message: "usage: qualitylayer question link <question-id> --points 1,3 (or --points none)",
    })
  const linked = await pointsFlag(ctx, task, points)
  if (!linked.ok) return linked
  return linkPoints(ctx, withDir(task), raw, linked.data ?? [])
}
