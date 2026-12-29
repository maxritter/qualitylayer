// A task's start (`task start`) and its hand-back (`task handback`): the first reply of a new task,
// and the close of a Plan task whose person wants a plain prompt instead.

import { join } from "node:path"
import { phaseText } from "#workflow"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { leadInstructions } from "../../workflow/notice.ts"
import { detectAgent } from "../agents/detect.ts"
import { chatBrief } from "../chat/brief.ts"
import { projectRuntimeDir, type RepoRef } from "../paths.ts"
import { designField } from "../share/task-design.ts"
import { isAdopted } from "../task/adoption.ts"
import { originalPlanContext, titleForAgent } from "../task/adoption-context.ts"
import { sessionKey } from "../task/binding.ts"
import { chatQuestions } from "../task/chat-questions.ts"
import { saveHandback } from "../task/handback.ts"
import { advance } from "../task/machine.ts"
import { PLACE_QUESTION_ID } from "../task/place.ts"
import { openQuestion } from "../task/question.ts"
import { similarNote } from "../task/similar.ts"
import { readmeFrontmatter, type Task } from "../task/store.ts"
import { TASK_PHASE, taskText } from "../task-text.ts"
import { refused } from "./refusal.ts"
import type { NextPayload } from "./shared.ts"

/**
 * A task's first reply: the one text, open tasks that look like the same work, and the place question
 * when nothing is chosen yet. `lead` says first what is special about this start.
 */
export async function startedPayload(
  ctx: Ctx,
  repo: RepoRef,
  task: Task,
  start: { created: boolean; lead?: string },
): Promise<NextPayload> {
  const { created, lead = "" } = start
  if (task.type === "chat") return { ...chatBrief(task), ...(created ? { created: true } : {}) }
  const line = created ? await similarNote(ctx, repo, task) : ""
  const title = await titleForAgent(ctx, task)
  const place = await openQuestion(ctx, task)
  const asksPlace = place?.id === PLACE_QUESTION_ID
  const message = [
    `${created ? "Started" : "Continuing"} \`${task.slug}\`.${lead}${line}`,
    ...(asksPlace ? [PLACE_FIRST] : []),
  ].join(" ")
  return {
    task: task.slug,
    phase: TASK_PHASE,
    // The words of someone else's plan or page are quoted, and never a heading of ours.
    ...(title === task.title ? {} : { title }),
    ...(created ? { created: true } : { already: true }),
    ...(asksPlace ? { chat_questions: await chatQuestions(ctx, [place]) } : {}),
    instructions: leadInstructions(await taskText(ctx, task), message),
    ...(isAdopted(task) ? await originalPlanContext(ctx, task) : {}),
    ...(await designField(ctx, task)),
  }
}

const PLACE_FIRST = `First ask \`chat_questions\` as given: where the person answers and approves from now on; QualityLayer saves their pick. Closed without an answer: \`qualitylayer question cancel --id ${PLACE_QUESTION_ID}\`, and go on in this chat.`

/**
 * `task handback "<reason>" --prompt "<prompt>"`: close the Plan task through the state machine and
 * keep the plain prompt, or, with no task, keep the prompt alone in the App's history.
 */
export async function handback(
  ctx: Ctx,
  repo: RepoRef,
  task: Task | null,
  reason: string,
  options: { title?: string; prompt?: string } = {},
): Promise<Result<NextPayload>> {
  const words = task ? String((await readmeFrontmatter(ctx, task)).request ?? task.title) : reason
  if (task) {
    const key = sessionKey(ctx.env)
    const binding = key
      ? await ctx.fs
          .readFile(join(projectRuntimeDir(ctx, repo.id), "sessions", `${key}.json`))
          .then((text) => JSON.parse(text) as { slug?: string })
          .catch(() => null)
      : null
    if (key && binding?.slug !== task.slug && !ctx.env.get("QUALITYLAYER_TASK"))
      return refused(
        "Hand the task back in the session that plans it, or name it.",
        [
          {
            what: "the task named",
            move: `qualitylayer task handback --task ${task.slug} "<reason>"`,
          },
        ],
        "bad_args",
      )
    const closed = await advance(ctx, task, "handed_back", {
      effect: async (updated) => {
        await saveHandback(ctx, repo, {
          title: options.title,
          words,
          reason,
          prompt: options.prompt ?? "",
          agent: detectAgent(ctx.env),
          task: updated,
        })
        return ok(undefined)
      },
    })
    if (!closed.ok) return closed
  } else if (reason !== "") {
    await saveHandback(ctx, repo, {
      title: options.title,
      words,
      reason,
      prompt: options.prompt ?? "",
      agent: detectAgent(ctx.env),
    })
  }
  return ok({
    phase: "handback",
    ...(task ? { task: task.slug } : {}),
    done: true,
    reason,
    handed_back: task
      ? "the Plan task is closed; its files and request are kept"
      : "a prompt is kept in the App's history",
    instructions: phaseText("handback") ?? "",
  })
}
