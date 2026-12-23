// `qualitylayer gate open plan | final` · `gate open final --via github [--asked "<their words>"]`.

import { folderDoc } from "../../core/docs/names.ts"
import { skipsPlanGate } from "../../core/flow.ts"
import * as gate from "../../core/gate/gate.ts"
import { GATE_WAIT, outsideApp, waitsOutside, waitWords } from "../../core/gate/outside-wait.ts"
import { linkOf, sendFinal, viaOf } from "../../core/integrations/approval.ts"
import { recordHandoff } from "../../core/next/implement.ts"
import { missingOf, refused } from "../../core/next/refusal.ts"
import { withTaskComments } from "../../core/planning-comments.ts"
import { inManagedTaskTerminal } from "../../core/run/bind.ts"
import { aboutTask, personAsked } from "../../core/run/person-asked.ts"
import { planPresentation } from "../../core/run/presentation.ts"
import { approvalsOf, approvesInAgent } from "../../core/task/sides.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { needsYou, openInBrowser } from "../browser.ts"
import { taskCockpitUrl } from "./cockpit.ts"

const OPEN_USAGE =
  'usage: qualitylayer gate open plan | final · gate open final --via github [--asked "<the person\'s words>"]'

type ParsedOpen = {
  target: string
  via: NonNullable<ReturnType<typeof viaOf>> | undefined
  asked: string | undefined
}

function parseOpenArgs(rest: string[]): Result<ParsedOpen> {
  // The target is a word: `plan` (stored as the Plan's file name) or `final`.
  const word = rest[0]
  const target = word === "plan" ? folderDoc("plan") : word === gate.FINAL ? gate.FINAL : undefined
  // `final --via github [--asked "<their words>"]`: the change is pushed for its final review and
  // GitHub's prefilled compare page opens, where the person creates the pull request.
  const viaAt = rest.indexOf("--via")
  const askedAt = rest.indexOf("--asked")
  const via = viaAt >= 0 ? viaOf(rest[viaAt + 1]) : undefined
  const asked = askedAt >= 0 ? rest[askedAt + 1] : undefined
  const extra = (viaAt >= 0 ? 2 : 0) + (askedAt >= 0 ? 2 : 0)
  if (
    target === undefined ||
    rest.length > 1 + extra ||
    via === null ||
    (viaAt >= 0 && target !== gate.FINAL) ||
    (askedAt >= 0 && viaAt < 0)
  )
    return err({ code: "bad_args", message: OPEN_USAGE })
  return ok({ target, via, asked })
}

async function openViaOutside(
  ctx: Ctx,
  task: Task,
  via: NonNullable<ReturnType<typeof viaOf>>,
  gatedData: Record<string, unknown>,
): Promise<Result<unknown>> {
  const sent = await sendFinal(ctx, task)
  // The gate is open all the same: the person can approve in the App while the send waits on them.
  if (!sent.ok) {
    const moves = missingOf(sent.error)
    const wait = "qualitylayer next"
    return refused(
      sent.error.message,
      moves.some((m) => m.move === wait)
        ? moves
        : [
            ...moves,
            { what: "the person's decision in the App, where the change is open now", move: wait },
          ],
    )
  }
  // The person creates the pull request in GitHub's own UI: the page opens where it can.
  const link = linkOf(sent.data)
  const opened = sent.data.url === undefined ? await openInBrowser(ctx.env, link) : false
  const reviewTail = " Comments there do not reach you by themselves."
  const message =
    sent.data.url !== undefined
      ? `The change is pushed to ${sent.data.branch}; its pull request follows: ${sent.data.url}. An approving review there by someone else with write access settles it; your own approval goes in the App.${reviewTail}`
      : `The change is pushed to ${sent.data.branch}. The person creates the pull request on GitHub's prefilled page${opened ? ", open in their browser now" : ""}: ${link}. Give them this link. An approving review there by someone else with write access settles it; their own approval goes in the App.${reviewTail}`
  return ok({
    ...gatedData,
    sent: {
      via,
      branch: sent.data.branch,
      ...(sent.data.url !== undefined ? { url: sent.data.url } : {}),
      ...(sent.data.compare !== undefined ? { compare: sent.data.compare } : {}),
      revision: sent.data.head.slice(0, 12),
    },
    message,
    then: "qualitylayer next",
  })
}

/**
 * Outside the App nothing wakes an ended turn: the session waits with `gate wait`, for the
 * reviewers while they read, else for the person's decision in the App. Null when nothing waits.
 */
function outsideWaitNote(
  ctx: Ctx,
  task: Task,
  waitingOnReview: boolean,
  autonomousPlan: boolean,
): string | null {
  if (waitingOnReview)
    return outsideApp(ctx, task)
      ? `If the review is still running, ${waitWords(ctx, `${GATE_WAIT} --json`, "the review is in")}`
      : null
  return !autonomousPlan && waitsOutside(ctx, task)
    ? `Announce the review in the QualityLayer App, then ${waitWords(ctx, `${GATE_WAIT} --json`, "the person approves, comments or requests changes")}`
    : null
}

async function presentLocalGate(
  ctx: Ctx,
  task: Task,
  target: string,
  gated: Extract<Awaited<ReturnType<typeof gate.open>>, { ok: true }>,
): Promise<Result<unknown>> {
  // Where the Plan lives, recorded as it goes to the person: a build started in another
  // checkout (a fresh worktree) copies the Plan from here.
  if (target === folderDoc("plan")) await recordHandoff(ctx, task)
  const baseData = await withTaskComments(ctx, task, gated.data)
  if (gated.data.autoApproved === true) {
    return { ok: true, data: baseData }
  }
  const standingGate = await gate.readGate(ctx, task)
  const waitingOnReview = standingGate?.waitsFor !== undefined
  const autonomousPlan =
    target === folderDoc("plan") && skipsPlanGate(gated.data.gateMode ?? "two-gates")
  const externalWaitNote = outsideWaitNote(ctx, task, waitingOnReview, autonomousPlan)
  const externalGateWait = externalWaitNote
    ? {
        wait: GATE_WAIT,
        ...(gated.data.then === "qualitylayer next"
          ? { then: GATE_WAIT } // NOSONAR — JSON CLI protocol string field, not a thenable
          : {}),
      }
    : {}
  // A comment the person left meanwhile comes back with the reply, before they are told.
  const presentation =
    target === folderDoc("plan") && !autonomousPlan
      ? {
          presentation: planPresentation(
            inManagedTaskTerminal(ctx, task),
            approvalsOf(task),
            waitingOnReview,
          ),
        }
      : {}
  const opened = {
    ...gated,
    data: {
      ...baseData,
      ...(externalWaitNote ? { message: `${baseData.message} ${externalWaitNote}` } : {}),
      ...presentation,
      ...externalGateWait,
    },
  }
  // The Plan is read beside its second opinion: the person is told now, with Approve locked.
  if (autonomousPlan || (waitingOnReview && target !== folderDoc("plan"))) return opened
  // A human is needed now: make sure they have a window, and say where it is.
  const cockpit = await taskCockpitUrl(ctx, task.slug)
  if (approvesInAgent(task) || cockpit === undefined) return opened
  // No App page open: one opens, and the desktop says a gate waits. Never a second page.
  const shown = await needsYou(ctx, cockpit, {
    title: "QualityLayer · needs you",
    body: waitingOnReview
      ? `${task.title}: read the Plan; Approve unlocks once its second opinion is in`
      : `${task.title}: review ${target}`,
  })
  return {
    ok: true,
    data: {
      ...opened.data,
      app: cockpit,
      cockpit,
      message: `${baseData.message} Review it in the QualityLayer App${shown === "opened" ? ", now open in the browser" : ""}.${externalWaitNote ? ` ${externalWaitNote}` : ""}`,
    },
  }
}

export async function openGateCmd(
  ctx: Ctx,
  task: Result<Task>,
  rest: string[],
): Promise<Result<unknown>> {
  const parsed = parseOpenArgs(rest)
  if (!parsed.ok) return parsed
  if (!task.ok) return task
  const { target, via, asked } = parsed.data
  // The send pushes a branch: the person's act, from their own terminal or in their words.
  if (via !== undefined) {
    const allowed = await personAsked(ctx, {
      quote: asked,
      what: "sends the change to GitHub, which pushes its branch",
      about: aboutTask(ctx, task.data),
    })
    if (!allowed.ok) return allowed
  }
  const gated = await gate.open(ctx, task.data, target)
  if (!gated.ok) return gated
  return via !== undefined
    ? openViaOutside(ctx, task.data, via, gated.data)
    : presentLocalGate(ctx, task.data, target, gated)
}
