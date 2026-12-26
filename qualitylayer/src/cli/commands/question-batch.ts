// `qualitylayer question ask --batch` implementation.

import { detectAgent } from "../../core/agents/detect.ts"
import { ANSWER_WAIT, outsideApp, waitWords } from "../../core/gate/outside-wait.ts"
import type { AskReply } from "../../core/task/question.ts"
import { askBatch, batchEcho, readBatch } from "../../core/task/question-batch.ts"
import { askedInAgent } from "../../core/task/sides.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import {
  askWaits,
  chatAsk,
  type Host,
  NEVER,
  parsedQuestionJson,
  terminalQuestions,
} from "./question-shared.ts"

const THEN_DO_BY_STATUS: Record<
  Exclude<AskReply["status"], "decided" | "answered" | "unsure" | "waiting">,
  string
> = {
  more:
    "The person asked for more (`request`; empty: what would help them decide). The card stays " +
    "answerable. Look into it now; say what you are doing in a line or two with " +
    '`qualitylayer question progress "<line>"`. Then run `question ask` again with the same ' +
    'id, the question one grade higher, and `"found": {"text": "<the answer to what they ' +
    'asked>", "evidence": [{"label", "href"}]}`. An answer they give meanwhile wins.',
  cancelled:
    "The question is no longer open (it was answered elsewhere or replaced). Run `qualitylayer next`.",
}

/** What the agent does with each outcome; `shipped`: the decided review shipped the task. */
export function thenDoOf(
  reply: Exclude<AskReply, { status: "waiting" }>,
  gate: string | undefined,
  approval: boolean,
  shipped: boolean,
): string {
  if (reply.status === "decided") {
    return shipped
      ? `The person already decided this review in the App (${reply.decision}) and the task is shipped; nothing was asked. Run \`qualitylayer next\`.`
      : `The person already decided this review in the App (${reply.decision}); nothing waits on this question. Run \`qualitylayer next\` to continue.`
  }
  if (reply.status === "answered") {
    if (gate === undefined)
      return "QualityLayer recorded the answer in *Decided with you*. Use it to update the agent's details, then ask the next question, or go on when there is none. Never edit the document's managed markers."
    return approval
      ? "The App recorded the decision on the gate. Run `qualitylayer next` to continue."
      : "The App recorded it on the gate. Ask the next question of `chat_review` the same way."
  }
  if (reply.status === "unsure")
    return `The person is not sure: QualityLayer recorded \`Not known · assumed ${reply.recommended}\` in *Decided with you*. Use that assumption in the agent's details, then go on. Never edit the document's managed markers.`
  return THEN_DO_BY_STATUS[reply.status]
}

const buildBatchAsked = (batch: string) =>
  `The App shows the questions. Go on with everything that does not depend on an answer; do not wait for them and do not end your turn on them. The answers come with a later reply: as answered_meanwhile in the reply of a later QualityLayer command, or sooner with \`qualitylayer question poll --batch ${batch}\`.`

/** Whether QualityLayer wakes this session with the answers; a Home question has no task to wake. */
function wokenWithAnswers(ctx: Ctx, task: Host): boolean {
  const { slug, repoRoot } = task as Partial<Task>
  return slug && repoRoot ? !outsideApp(ctx, { repoId: task.repoId, slug, repoRoot }) : false
}

/** How the agent waits for the answer to one question the App shows. */
export function appWaitReply(ctx: Ctx, task: Host): { then_do: string; wait: string } {
  return wokenWithAnswers(ctx, task)
    ? {
        wait: "qualitylayer question poll",
        then_do:
          "No answer yet; the question stays in the App. Keep working on what does not depend on it, then end your turn: QualityLayer wakes this session with the answer (or check with `qualitylayer question poll`).",
      }
    : {
        wait: "qualitylayer question poll --wait",
        then_do: `No answer yet; the question stays in the App. Do any independent work that does not depend on it, then ${waitWords(ctx, ANSWER_WAIT, "the person answers")}`,
      }
}

function appBatchWaitReply(
  ctx: Ctx,
  task: Host,
  batchId: string,
): { then_do: string; wait: string } {
  if (wokenWithAnswers(ctx, task)) {
    return {
      wait: `qualitylayer question poll --batch ${batchId}`,
      then_do: `Questions are open in the App. Say "🔔 Your turn: open the QualityLayer App." once, now: never again for the answers that follow. Keep working on what does not depend on an answer, then end your turn so the App wakes you when the batch is answered (or check with \`qualitylayer question poll --batch ${batchId}\`). Fold the answers, then run \`qualitylayer question reply <id> --text "<what you did>"\` for each.`,
    }
  }
  return {
    wait: `qualitylayer question poll --batch ${batchId} --wait`,
    then_do: `Questions are open in the App. Say "🔔 Your turn: open the QualityLayer App." once, now: never again for the answers that follow. Do any independent work that does not depend on an answer, then ${waitWords(ctx, `qualitylayer question poll --batch ${batchId} --wait --json`, "the person has answered")} Fold the answers, then run \`qualitylayer question reply <id> --text "<what you did>"\` for each.`,
  }
}

async function readBatchSource(
  ctx: Ctx,
  raw: string,
  flags: Record<string, string | true>,
): Promise<Result<string>> {
  // `--file <json>` (and its older name `--batch-file`) reads the batch from a file; `-` reads stdin.
  const fileFlag = flags.file ?? flags["batch-file"]
  if (fileFlag === undefined) return ok(raw)
  if (typeof fileFlag !== "string")
    return err({ code: "bad_args", message: "--file needs a file path, or - for stdin" })
  try {
    const text = fileFlag === "-" ? await Bun.stdin.text() : await ctx.fs.readFile(fileFlag)
    return ok(text.replace(/^\uFEFF/, ""))
  } catch {
    return err({ code: "bad_args", message: "the batch file could not be read" })
  }
}

export async function askBatchCmd(
  ctx: Ctx,
  task: Host,
  raw: string,
  flags: Record<string, string | true>,
): Promise<Result<unknown>> {
  const source = await readBatchSource(ctx, raw, flags)
  if (!source.ok) return source
  const input = parsedQuestionJson(source.data)
  if (!input.ok) return input
  const named = (input.data as { id?: unknown } | null)?.id
  const standing =
    typeof named === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(named)
      ? await readBatch(ctx, task, named)
      : null
  const result = await askBatch(ctx, task, input.data, { agent: detectAgent(ctx.env) })
  if (!result.ok) return result
  if (askedInAgent(task, result.data.questions)) {
    const again =
      standing !== null &&
      result.data.questions.every((q) => standing.questions.some((s) => s.id === q.id))
    return ok({
      batch: batchEcho(result.data),
      ...(await terminalQuestions(
        ctx,
        result.data.questions,
        chatAsk(task, result.data.questions, again),
      )),
    })
  }
  const building = !askWaits(task)
  const waitingReply = building ? null : appBatchWaitReply(ctx, task, result.data.id)
  return ok({
    // `then_do` leads, so the line to say comes before the echoed batch.
    then_do: waitingReply ? waitingReply.then_do : buildBatchAsked(result.data.id),
    batch: batchEcho(result.data),
    ...(result.data.warnings?.length ? { warnings: result.data.warnings } : {}),
    ...(result.data.kept?.length
      ? {
          kept: `The answers already given are kept as they were: ${result.data.kept.map((k) => `${k.id} (${k.answer})`).join(", ")}.`,
        }
      : {}),
    ...(waitingReply ? { wait: waitingReply.wait } : {}),
    never: NEVER,
  })
}
