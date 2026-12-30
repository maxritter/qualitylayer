// `done --leave "finding:…"` for what a reviewer of the factory's own found. It records the reason and
// ends no stage, so that several can be settled before the next `done`.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import {
  blockingFindings,
  holdsStage,
  type StageFinding,
  stageFindings,
} from "../factory-runtime/stage-findings.ts"
import { ownStageRunning } from "../factory-runtime/stage-hold.ts"
import { reviewLabel } from "../factory-runtime/stage-reviews.ts"
import { doneCommand } from "../factory-runtime/stage-work.ts"
import { quotedBlock } from "../quoted.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { leftNow } from "./left-open.ts"
import type { DoneReply } from "./types.ts"

const lineOf = ({ review, found }: StageFinding): string => {
  const at = found.file ? `${found.file}${found.startLine ? `:${found.startLine}` : ""} ` : ""
  return `${reviewLabel(review)}: ${at}${found.message.replace(/\s+/g, " ").trim().slice(0, 300)}`
}

const listed = (findings: readonly StageFinding[]): string =>
  quotedBlock(findings.map((each) => `- ${each.id} · ${lineOf(each)}`).join("\n"))

/** What still holds the change after `left`. */
function holding(all: readonly StageFinding[], left: ReadonlyMap<unknown, unknown>) {
  return all.filter(
    ({ id, review, record, found }) =>
      !left.has(id) &&
      holdsStage(review, record, left) &&
      (blockingFindings(review, record.findings).length === 0 ||
        blockingFindings(review, [found]).length > 0),
  )
}

/** Null where `what` names neither a finding of the factory's reviewers nor one of them. */
export async function leaveStageFinding(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun | null,
  { what, why }: { what: string; why: string },
): Promise<Result<DoneReply> | null> {
  const all = stageFindings(run)
  const name = what.trim()
  const finding = all.find(({ id }) => id === name || id === `finding:${name}`)
  if (finding === undefined) {
    const review = name.replace(/^review:/, "").toLowerCase()
    const its = all.filter((each) =>
      [each.review.id, reviewLabel(each.review)].some((called) => called.toLowerCase() === review),
    )
    const [first] = its
    if (first === undefined) return null
    return err({
      code: "bad_args",
      message: `Nothing was recorded: ${reviewLabel(first.review)} has answered, so its findings are settled one by one, each by its id:\n${listed(its)}`,
    })
  }
  const reason = why.replace(/\s+/g, " ").trim()
  if (reason === "")
    return err({
      code: "bad_args",
      message: 'Say why, in one line the person reads: --why "<why>".',
    })
  await appendEvent(ctx, task, {
    event: "point_left",
    by: "agent",
    id: finding.id,
    what: lineOf(finding),
    why: reason,
    ...(finding.review.kind === "security" ? { security: true } : {}),
  })
  const rest = holding(all, await leftNow(ctx, task))
  const own = ownStageRunning(run)
  const stage = run?.pinnedSpec.blueprint.stages[run.executingStageId ?? ""]?.displayName ?? ""
  return ok({
    task: task.slug,
    kind: "stage",
    stage,
    say: `${finding.id} stays open with your reason, and the person reads both before they approve.`,
    instructions:
      rest.length === 0
        ? "Nothing else that the reviewers found last holds the change."
        : `Still to fix, or to settle the same way:\n${listed(rest)}`,
    then_do: own ? doneCommand(own.stage, own.attempt.attemptId) : "qualitylayer done",
  })
}
