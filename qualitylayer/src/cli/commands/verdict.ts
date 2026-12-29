// `verdict <review> < answer`: a reviewer hands in its answer, once and in plain text (core/done/answer.ts
// reads it). `attest <item> "<what the person said>" [--evidence <file>]`: the agent records what the
// person confirmed, outside the build log.

import { resolve } from "node:path"
import { recordAttestation } from "../../core/attestations.ts"
import { handIn, reviewNamed } from "../../core/done/reviews-record.ts"
import {
  assignedReview,
  handInStageReview,
} from "../../core/factory-runtime/stage-review-verdict.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import { isTerminal, listTasks, loadTask, type Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { stdinBytes } from "./next.ts"
import { parseArgs, requireTask } from "./shared.ts"

/**
 * Resolve the task for a verdict command that carries an assignment UUID.
 * When `--task` / `QUALITYLAYER_TASK` is not explicitly set, scan open tasks in the repository to
 * find the task owning that exact assignment UUID before falling back to `requireTask`, so
 * subagents in shared checkouts never resolve a sibling task and hit a false "you were replaced".
 */
async function requireTaskForAssignment(ctx: Ctx, assignment: string): Promise<Result<Task>> {
  if (!ctx.env.get("QUALITYLAYER_TASK")?.trim()) {
    const repo = await resolveBoundRepo(ctx)
    if (repo.ok) {
      const open = (await listTasks(ctx, repo.data)).filter((row) => !isTerminal(row.stage))
      for (const row of open) {
        const candidate = await loadTask(ctx, repo.data, row.slug)
        if (candidate === null) continue
        const own = await reviewNamed(ctx, candidate, assignment)
        if (own !== null || (await assignedReview(ctx, candidate, assignment))) return ok(candidate)
      }
    }
  }
  return requireTask(ctx)
}

const USAGE =
  "usage: qualitylayer verdict <review> [--file <path>] [--judge <label>], with the answer on standard input or in the file"

/** More than any review says. */
const ANSWER_MAX_BYTES = 256 * 1024

async function answerText(
  ctx: Ctx,
  file: string | undefined,
  readStdin: () => Promise<Uint8Array>,
): Promise<Result<string>> {
  if (file !== undefined) {
    const path = resolve(ctx.env.cwd(), file)
    const size = (await ctx.fs.stat?.(path).catch(() => null))?.size ?? 0
    if (size > ANSWER_MAX_BYTES) return err({ code: "bad_args", message: TOO_LONG })
    const text = await ctx.fs.readFile(path).catch(() => null)
    if (text === null) return err({ code: "bad_args", message: `There is no readable ${file}.` })
    return filled(text)
  }
  return filled(new TextDecoder().decode(await readStdin()))
}

const TOO_LONG =
  "The answer is longer than 256 KB. Hand in what has to change and one line per point."

function filled(text: string): Result<string> {
  if (text.length > ANSWER_MAX_BYTES) return err({ code: "bad_args", message: TOO_LONG })
  return text.trim() === ""
    ? err({ code: "bad_args", message: `No answer came. ${USAGE}` })
    : ok(text)
}

export async function verdictCmd(
  ctx: Ctx,
  args: string[],
  readStdin: () => Promise<Uint8Array> = stdinBytes,
): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(args, ["file", "judge"])
  const [id] = positional
  if (id === undefined || positional.length > 1) return err({ code: "bad_args", message: USAGE })
  const text = await answerText(
    ctx,
    typeof flags.file === "string" ? flags.file : undefined,
    readStdin,
  )
  if (!text.ok) return text
  const task = await requireTaskForAssignment(ctx, id)
  if (!task.ok) return task
  const by = typeof flags.judge === "string" ? flags.judge : undefined
  // A review a factory's stage handed out is recorded on that stage.
  const stageReview = await assignedReview(ctx, task.data, id)
  if (stageReview !== null) return handInStageReview(ctx, task.data, stageReview, text.data, by)
  const own = await reviewNamed(ctx, task.data, id)
  return own === null
    ? err({
        code: "bad_args",
        message: `No review ${id} is open here: it was replaced, or its task is over. Stop here.`,
      })
    : handIn(ctx, task.data, own, text.data, by)
}

export async function attestCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(args, ["evidence"])
  const usage = 'usage: qualitylayer attest <item> "<what the person said>" [--evidence <file>]'
  // `attest done 8 "<words>"`: the item is the words before the last argument.
  const text = positional.length >= 2 ? (positional[positional.length - 1] ?? "") : ""
  const item = positional.slice(0, -1).join(" ")
  if (item === "" || text.trim() === "") return err({ code: "bad_args", message: usage })
  const task = await requireTask(ctx)
  if (!task.ok) return task
  return recordAttestation(ctx, task.data, {
    item,
    text,
    by: "agent",
    ...(typeof flags.evidence === "string" ? { evidence: flags.evidence } : {}),
  })
}
