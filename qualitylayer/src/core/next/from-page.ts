// `task start --from-plan <artifact> --asked "<their words>"`: the person saw the page in this chat and
// said to build it. That version is the approved Plan, and the same reply starts the build.

import type { Ctx } from "../../ctx.ts"
import { approvePage } from "../gate/approve-page.ts"
import { isTheirPlan } from "../gate/plan-approval.ts"
import { planApprovedReply } from "../next-ship.ts"
import type { RepoRef } from "../paths.ts"
import type { Said } from "../run/person-asked.ts"
import type { CallerSession } from "../run/session-caller.ts"
import type { OriginalSource } from "../task/adoption.ts"
import { notShown } from "../task/adoption-shown.ts"
import type { Task } from "../task/store.ts"
import { taskTextReply } from "../task-text.ts"
import { BUILD_HERE } from "./implement.ts"
import type { NextPayload } from "./shared.ts"

/** The person's message, and the chat they typed it in. */
export type Go = { said: Said; chat: CallerSession }

/** The task approved by what they said of its page, or why those words approve nothing. */
export async function approvedByGo(
  ctx: Ctx,
  repo: RepoRef,
  task: Task,
  { source, go: { said, chat } }: { source: OriginalSource; go: Go },
): Promise<Task | string> {
  if (await isTheirPlan(ctx, task)) return "someone else shared this page"
  const why = await notShown(ctx, repo, source, { chat, before: said.at })
  if (why !== null) return why
  const approved = await approvePage(ctx, task, said.message)
  return approved ?? "this task does not begin with a Plan they approve on a page"
}

/** The build begins here, or in the session the person's settings give it to. */
export async function builtFromPage(ctx: Ctx, task: Task): Promise<NextPayload> {
  const { message, instructions: _said, ...stop } = (await planApprovedReply(ctx, task)) ?? {}
  if (stop.then_do !== BUILD_HERE) return { ...stop, message, created: true }
  const lead = `Started \`${task.slug}\`. The page they know is its plan, approved with their words: nothing is left to agree, and nobody draws or reads it again. ${message}`
  return { ...stop, created: true, ...(await taskTextReply(ctx, task, lead)) }
}

/** Said at the start of a task whose page still waits for the person's approval. */
export const notApprovedYet = (why: string): string =>
  ` Their words approve nothing yet: ${why}. Write Done means, then ask as always: \`qualitylayer gate open plan\`.`
