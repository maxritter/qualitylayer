// Waiting slices and heartbeat for recorded task needs.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { isAutonomousBuildStage } from "../flow.ts"
import type { Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import {
  type Need,
  needThenDo,
  parseNeedTaskId,
  readNeeds,
  updateNeed,
  writeNeeds,
} from "./need.ts"

/** How long one need wait slice holds before returning. */
const NEED_WAIT_SLICE_MS = 100_000
/** Background need wait cap. */
const NEED_UNTIL_EVENT_MS = 1_800_000

/** The slice a wait uses; a test that waits for it to run out shortens it with this variable. */
function needSliceMs(ctx: Ctx, untilEvent = false): number {
  const override = Number(ctx.env.get("QUALITYLAYER_NEED_SLICE_MS"))
  if (Number.isFinite(override) && override > 0) return override
  return untilEvent ? NEED_UNTIL_EVENT_MS : NEED_WAIT_SLICE_MS
}

export type WaitOutcome =
  | { state: "deferred"; need: Need; until: "verify"; then_do: string }
  | { state: "set"; need: Need; then_do: string }
  | { state: "resolved"; need: Need }
  /** `--until-event`: the need was reopened (by another command) while this wait held. */
  | { state: "reopened"; need: Need; then_do: string }
  /** `--until-event`: a comment arrived; it is delivered as `wait` delivers it. */
  | { state: "comment"; need: Need; event: unknown; then_do: string }
  | { state: "waiting"; need: Need; again: true; then_do: string }

async function waitInAutonomousStage(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "stage">,
  word: string,
): Promise<Result<WaitOutcome>> {
  const id = parseNeedTaskId(word)
  const need = (await readNeeds(ctx, task)).findLast((entry) => entry.for === id)
  if (need === undefined)
    return err({ code: "bad_args", message: `the need for ${word} is not recorded` })
  if (need.state === "resolved") return ok({ state: "resolved", need })
  if (need.state === "set") {
    const told = await updateNeed(ctx, task, need.for, (entry) => ({
      ...entry,
      told: true,
      waiting: null,
    }))
    return told.ok ? ok({ state: "set", need: told.data, then_do: needThenDo(told.data) }) : told
  }
  const kept =
    need.waiting === null
      ? ok(need)
      : await updateNeed(ctx, task, need.for, (entry) => ({ ...entry, waiting: null }))
  return kept.ok
    ? ok({
        state: "deferred",
        need: kept.data,
        until: "verify",
        then_do: `Keep ${need.for} unverified for the person's review in Verify. Continue available work with \`qualitylayer next\`; the person is not asked while the agents build and check.`,
      })
    : kept
}

type PollContext = {
  ctx: Ctx
  task: Pick<Task, "runtimeDir" | "stage">
  needId: string
  start: number
  sliceMs: number
  untilEvent: boolean
  host?: Task
  again: (id: string) => string
}

async function checkUntilEventSignal(
  poll: PollContext,
  need: Need,
): Promise<Result<WaitOutcome> | null> {
  if (!poll.untilEvent) return null
  if (need.state === "open" && (need.reopened?.at ?? 0) >= poll.start) {
    return ok({
      state: "reopened",
      need,
      then_do: `Reopened: ${need.reopened?.why ?? ""}. The person is asked again in the App; build what does not wait for ${need.for}.`,
    })
  }
  return null
}

async function resolvePolledNeed(
  poll: PollContext,
  need: Need,
): Promise<Result<WaitOutcome> | null> {
  if (need.state === "resolved") return ok({ state: "resolved", need })
  const signal = await checkUntilEventSignal(poll, need)
  if (signal !== null) return signal
  if (need.state === "set") {
    const needs = await readNeeds(poll.ctx, poll.task)
    await writeNeeds(
      poll.ctx,
      poll.task,
      needs.map((n) => (n.for === need.for && n.state === "set" ? { ...n, told: true } : n)),
    )
    return ok({ state: "set", need, then_do: needThenDo(need) })
  }
  return null
}

/**
 * Block until the person says the need is set, in slices, with a heartbeat. Marks the need as the
 * one the build waits for, so the App leads with "The build waits". With `untilEvent` the slice is
 * 1,800 s and the wait also ends when the need is reopened or a comment arrives (`host`, the task,
 * is needed to read comments).
 */
export async function waitForNeed(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "stage">,
  word: string,
  beat: () => Promise<void>,
  options: { untilEvent?: boolean; host?: Task } = {},
): Promise<Result<WaitOutcome>> {
  if (isAutonomousBuildStage(task.stage, (await readVerifyMode(ctx, task as Task)) ?? undefined))
    return waitInAutonomousStage(ctx, task, word)
  const start = ctx.clock.now()
  const untilEvent = options.untilEvent === true
  const sliceMs = needSliceMs(ctx, untilEvent)
  const again = (id: string) =>
    `Still not set. Run \`qualitylayer next\` once ${id} is ready; build nothing that waits for it.`
  const marked = await updateNeed(ctx, task, word, (need) =>
    need.state === "open" ? { ...need, waiting: need.waiting ?? start } : need,
  )
  if (!marked.ok) return marked
  const pollCtx: PollContext = {
    ctx,
    task,
    needId: marked.data.for,
    start,
    sliceMs,
    untilEvent,
    host: options.host,
    again,
  }
  await beat()
  const need = (await readNeeds(ctx, task)).findLast((n) => n.for === pollCtx.needId)
  if (need === undefined)
    return err({ code: "bad_args", message: `the need for ${pollCtx.needId} is gone` })
  const resolved = await resolvePolledNeed(pollCtx, need)
  if (resolved !== null) return resolved
  return ok({
    state: "waiting",
    need,
    again: true,
    then_do: again(need.for),
  })
}
