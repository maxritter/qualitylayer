// `done --leave "finding:…"` for what a reviewer or a scan of the factory's own found. It records the
// reason and ends no stage, so that several can be settled before the next `done`.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { FactoryReviewDef, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { BLOCK_NAMES, blockId } from "../factory/block-names.ts"
import { blockingFindings } from "../factory-runtime/blocking-findings.ts"
import { holdsWork, type OpenFinding, openFindings } from "../factory-runtime/settled.ts"
import { stageCompassOf, waitOf } from "../factory-runtime/stage-compass.ts"
import { ownStageRunning } from "../factory-runtime/stage-hold.ts"
import { reviewLabel } from "../factory-runtime/stage-reviews.ts"
import { doneCommand } from "../factory-runtime/stage-work.ts"
import { quotedBlock } from "../quoted.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { idsIn, unknownIds } from "./leave.ts"
import { leftNow } from "./left-open.ts"
import { aboutSecurity } from "./reviews.ts"
import type { DoneReply } from "./types.ts"

type Named = OpenFinding & { by: string; review: FactoryReviewDef | undefined }

const wordsOf = ({ found }: OpenFinding): string => found.message.replace(/\s+/g, " ").trim()

const placeOf = ({ found: { file, startLine } }: OpenFinding): string =>
  file === null ? "" : `${file}${startLine === null ? "" : `:${startLine}`} `

const lineOf = (each: Named): string => `${each.by}: ${placeOf(each)}${wordsOf(each).slice(0, 300)}`

const listed = (findings: readonly Named[]): string =>
  quotedBlock(findings.map((each) => `- ${each.id} · ${lineOf(each)}`).join("\n"))

/** The findings with the name of who found them. */
const namedIn = (run: ResolvedFactoryRun): Named[] =>
  openFindings(run).map((each) => {
    const { point, stepId, component } = each.record
    const review = point === "review" ? run.pinnedSpec.reviews[stepId] : undefined
    const check = BLOCK_NAMES[blockId(component ?? stepId)] ?? stepId
    return { ...each, review, by: review ? reviewLabel(review) : check }
  })

/** What still holds the change after `left`. */
function holding(
  run: ResolvedFactoryRun,
  all: readonly Named[],
  left: ReadonlyMap<unknown, unknown>,
): Named[] {
  return all.filter(({ id, review, record, found }) => {
    if (left.has(id) || !holdsWork(run, record, left)) return false
    const blocking = review ? blockingFindings(review, record.findings) : []
    return blocking.length === 0 || blocking.includes(found)
  })
}

/** A reviewer or a scan that has answered is named by its findings, never as a whole. */
function finderNamed(all: readonly Named[], name: string): Result<never> | null {
  const called = name.replace(/^review:/, "").toLowerCase()
  const its = all.filter(({ record, by }) =>
    [record.stepId, by].some((each) => each.toLowerCase() === called),
  )
  const [first] = its
  return first === undefined
    ? null
    : err({
        code: "bad_args",
        message: `Nothing was recorded: ${first.by} has answered, so its findings are settled one by one, each by its id:\n${listed(its)}`,
      })
}

/** Rather one too many: a pull request, which others may read before the fix, then only counts it. */
function isSecurity({ review, found, record: { component } }: Named): boolean {
  const kind = review ? review.kind === "security" : blockId(component ?? "") !== "qlty"
  const words = [found.message, found.file ?? ""]
  return (
    kind || words.some((each) => /\bsecurity\b/i.test(each) || aboutSecurity("independent", each))
  )
}

async function record(ctx: Ctx, task: Task, finding: Named, why: string): Promise<void> {
  const { id, by, review, found } = finding
  const place = placeOf(finding).trim()
  await appendEvent(ctx, task, {
    event: "point_left",
    by: "agent",
    id,
    what: `${by}, ${found.severity}: ${wordsOf(finding)}${place && ` (${place})`}`,
    why,
    ...(review ? {} : { scanned: true }),
    ...(isSecurity(finding) ? { security: true } : {}),
  })
}

/** What the agent hears once a finding is settled: what else holds the change, and the next command. */
async function settled(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  { ids, all }: { ids: readonly string[]; all: readonly Named[] },
): Promise<DoneReply> {
  const left = await leftNow(ctx, task)
  const read = run.pinnedSpec.background
    ? "It stands in the run's record: name it in your report too."
    : "The person reads both before they approve."
  const say = `${ids.join(", ")} ${ids.length === 1 ? "stays" : "stay"} open with your reason. ${read}`
  // Its fix rounds are used up: only the person lets it go on, whatever is settled.
  const at = stageCompassOf(run, left, waitOf(ctx, task))
  if (at?.waiting_for !== undefined)
    return {
      task: task.slug,
      kind: "waiting",
      say: `${say} ${at.message}`,
      for: [at.waiting_for],
    }
  const rest = holding(run, all, left)
  const own = ownStageRunning(run)
  return {
    task: task.slug,
    kind: "stage",
    stage: run.pinnedSpec.blueprint.stages[run.executingStageId ?? ""]?.displayName ?? "",
    say,
    instructions:
      rest.length === 0
        ? "Nothing else that was found last holds the change."
        : `Still to fix, or to settle the same way:\n${listed(rest)}`,
    then_do: own ? doneCommand(own.stage, own.attempt.attemptId) : "qualitylayer done",
  }
}

/** Null where `what` names neither a finding of the factory's own nor who found one. */
export async function leaveStageFinding(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun | null,
  { what, why }: { what: string; why: string },
): Promise<Result<DoneReply> | null> {
  // Before the build nothing was read, and an approved change keeps what the person approved.
  const open = ["implement", "verify"].includes(task.stage) || ownStageRunning(run) !== null
  if (run === null || !open) return null
  const all = namedIn(run)
  const names = idsIn(what)
  const findings = names.flatMap(
    (name) => all.find(({ id }) => id === name || id === `finding:${name}`) ?? [],
  )
  if (findings.length === 0) return finderNamed(all, what.trim())
  if (findings.length < names.length)
    return err({
      code: "bad_args",
      message: unknownIds(names.filter((name) => findings.every(({ id }) => id !== name))),
    })
  const reason = why.replace(/\s+/g, " ").trim()
  if (reason === "")
    return err({
      code: "bad_args",
      message: 'Say why, in one line the person reads: --why "<why>".',
    })
  for (const finding of findings) await record(ctx, task, finding, reason)
  return ok(await settled(ctx, task, run, { ids: findings.map(({ id }) => id), all }))
}
