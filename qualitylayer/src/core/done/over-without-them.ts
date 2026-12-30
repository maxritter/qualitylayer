// The end of a task whose approvals the person switched off: `done` closes it, unless something of the
// change is left for them to judge. What leaves the computer still takes their words.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { LetGo } from "../gate/final-approval.ts"
import { record } from "../gate/gate.ts"
import { alsoSaid, openThings } from "../stop/facts-words.ts"
import type { StopFacts } from "../stop/types.ts"
import type { Task } from "../task/store.ts"
import type { DoneReply } from "./types.ts"

const leftToThem = ({ checks, points, ...facts }: StopFacts): boolean =>
  openThings(facts).length > 0 ||
  (checks?.failed ?? 0) + (points?.failed ?? 0) + (points?.yours ?? 0) > 0

/** `unchecked`: the scans that did not run. `more`: what else the person should hear. Null: their review opens. */
export async function overWithoutThem(
  ctx: Ctx,
  task: Task,
  found: {
    letGo: LetGo
    facts: StopFacts | null
    unchecked: readonly string[]
    more: readonly string[]
  },
): Promise<Result<DoneReply> | null> {
  const { letGo, facts, unchecked, more } = found
  if (facts !== null && leftToThem(facts)) return null
  const ended = await record(ctx, task, "approved", {
    by: "auto-mode",
    force: true,
    ...(letGo.asked === undefined ? {} : { asked: letGo.asked }),
  })
  if (!ended.ok) return null
  const words = [
    "The task is finished. The person switched its approvals off and nothing stays open, so nobody is asked. Tell them in a few lines what they can do now.",
    ...(unchecked.length === 0 ? [] : [`Say too what did not run: ${unchecked.join(", ")}.`]),
    ...(facts === null ? [] : alsoSaid(facts).map((each) => `Tell them this too: ${each}.`)),
    ...more,
    'Nothing is committed or pushed. Only if they asked for the pull request, in this chat or in the request: `qualitylayer ship create --asked "<their exact words>"`.',
  ]
  return ok({ task: task.slug, kind: "ready", say: words.join(" ") })
}
