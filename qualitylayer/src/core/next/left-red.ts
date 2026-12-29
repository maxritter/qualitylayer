// `verify keep-red "<why>"`: the agent's record of a red project check it cannot fix. Nothing passes by
// it: the person's review shows the check red, whether it was red before the change, and the reason.
// The reason covers what fails now (red-checks.ts): a new failure needs a fix or a reason of its own.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { CheckRecord } from "../checks.ts"
import { projectRedState } from "../red-checks.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { refused } from "./refusal.ts"

/** What `verify keep-red` was given. */
export type LeftRed = { why: string; check?: string }

const moveFor = (command: string) =>
  `qualitylayer done --leave ${JSON.stringify(`check:${command}`)} --why "<why it cannot be fixed>"`

/** The one red check meant, or how to say which. */
function meant(red: readonly CheckRecord[], check: string | undefined): Result<CheckRecord> {
  const [only] = check === undefined ? red : red.filter((each) => each.command === check)
  if (only !== undefined && (check !== undefined || red.length === 1)) return ok(only)
  return red.length === 0
    ? refused("No project check is red on the code as it is.", [
        { what: "the review", move: "qualitylayer done" },
      ])
    : refused(
        check === undefined
          ? `${red.length} project checks are red, and each needs a reason of its own.`
          : `\`${check}\` is not one of the red project checks.`,
        red.map(({ command }) => ({
          what: `why \`${command}\` stays red`,
          move: moveFor(command),
        })),
      )
}

export async function leaveRed(
  ctx: Ctx,
  task: Task,
  { why, check }: LeftRed,
): Promise<Result<Task>> {
  const reason = why.replace(/\s+/g, " ").trim()
  if (reason === "")
    return refused("Say why it cannot be fixed, in one line the person reads in their review.", [
      { what: "the reason", move: 'qualitylayer done --leave "<id>" --why "<why>"' },
    ])
  const { red, excused } = await projectRedState(ctx, task)
  const before = [...excused.standing].flatMap(([each, found]) =>
    (found.state === "on_base" || found.state === "kept") &&
    (check !== undefined || !("reason" in found))
      ? [each]
      : [],
  )
  const found = meant([...red, ...before], check)
  if (!found.ok) return found
  await appendEvent(ctx, task, {
    event: "check_kept_red",
    by: "agent",
    revision: found.data.revision,
    commands: [found.data.command],
    run: found.data.at,
    reason,
  })
  return ok(task)
}
