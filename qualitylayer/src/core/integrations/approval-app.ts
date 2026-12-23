// Request review on GitHub in the App (App Model: get-approval-final): what was pushed and how its pull
// request stands, and the push itself. The person's click in the App is their act, the same as
// `qualitylayer gate open final --via github` at their own terminal. GitHub only (Max, 11 Nov).
//   GET  /api/tasks/<id>/outside-approval             → { sent, state, approvedBy }
//   POST /api/tasks/<id>/outside-approval {head, to}  → the same after pushing, with the link to open;
//        `head` and `to` name what was shown for the change (`send`), and nothing else goes out

import { type Ctx, ok, type Result } from "../../ctx.ts"
import * as gate from "../gate/gate.ts"
import { headSha } from "../git/repo.ts"
import { refused } from "../next/refusal.ts"
import { askingGit, forgetGit } from "../ship/person-git.ts"
import type { PrFix } from "../ship/pr-words.ts"
import type { Task } from "../task/store.ts"
import {
  finalSend,
  linkOf,
  originUrl,
  readSent,
  recordOutsideApproval,
  requestFor,
  type Sent,
  sendFinal,
  sendProblem,
} from "./approval.ts"

import { type ReviewDestination, reviewDestination } from "./review-destination.ts"

export type OutsideState = {
  destination?: ReviewDestination
  /** What was pushed: its compare page, and the pull request once the person created it there. */
  sent: { url?: string; number?: number; compare?: string; at: number } | null
  /**
   * none: nothing pushed · pushed: pushed, no pull request yet · waiting: the pull request is open ·
   * approved: settled on GitHub · stale: the change moved since it was pushed.
   */
  state: "none" | "pushed" | "waiting" | "approved" | "stale"
  approvedBy?: { login: string; url: string; via: "github" }
  /** What a push now sends and where. The click sends this and nothing else. */
  send?: PrFix
  /** Why a push now would send nothing to review (files not committed, the change on the base). */
  blocked?: string
  /** After a push: the page the person opens next (the compare page, or the open request). */
  open?: string
}

// The App looks at most every 20 seconds per task, whatever the number of pages open; a
// page asks every 30, so each of its asks finds the next look due, a push's own look included.
const lastLook = new Map<string, number>()
const LOOK_MS = 20_000

const shown = (s: Sent | null): OutsideState["sent"] =>
  s === null || s.closed === true
    ? null
    : {
        ...(s.url !== undefined ? { url: s.url } : {}),
        ...(s.number !== undefined ? { number: s.number } : {}),
        ...(s.compare !== undefined ? { compare: s.compare } : {}),
        at: s.at,
      }

async function readFinalGate(ctx: Ctx, task: Task) {
  const g = await gate.readGate(ctx, task)
  return g?.target === gate.FINAL ? g : null
}

function approvedOutcome(
  open: Awaited<ReturnType<typeof gate.readGate>>,
): Pick<OutsideState, "state" | "approvedBy"> | null {
  if (open?.decision !== "approved" || open.outside === undefined) return null
  return {
    state: "approved",
    approvedBy: { login: open.outside.login, url: open.outside.url, via: "github" },
  }
}

async function refreshOutside(
  ctx: Ctx,
  task: Task,
  sent: Sent,
  open: Awaited<ReturnType<typeof gate.readGate>>,
): Promise<{ sent: Sent; early?: OutsideState }> {
  const now = ctx.clock.now()
  if (now - (lastLook.get(task.runtimeDir) ?? 0) < LOOK_MS) return { sent }
  lastLook.set(task.runtimeDir, now)
  // The pull request the person created on GitHub's page, found by its branch.
  const latest = (await requestFor(ctx, task, sent).catch(() => null)) ?? sent
  if (open?.decision !== "pending" || latest.number === undefined) return { sent: latest }
  await recordOutsideApproval(ctx, task).catch(() => {})
  const settled = approvedOutcome(await readFinalGate(ctx, task))
  if (settled) return { sent: latest, early: { sent: shown(latest), ...settled } }
  const reread = (await readSent(ctx, task)) ?? latest
  if (reread.closed === true) return { sent: reread, early: { sent: null, state: "none" } }
  return { sent: reread }
}

/** Where the change stands on GitHub. Looking may record an approval, and never a comment. */
export async function outsideState(ctx: Ctx, task: Task): Promise<OutsideState> {
  const now = await standingNow(ctx, task)
  if (task.stage !== "verify" || now.state === "approved" || now.blocked) return now
  // Asked of git now: the App's server keeps its answers for a moment, and the click is held to this.
  const send = await finalSend(askingGit(ctx), task).catch(() => null)
  return send === null ? now : { ...now, send }
}

async function standingNow(ctx: Ctx, task: Task): Promise<OutsideState> {
  const sent = await readSent(ctx, task)
  const open = await readFinalGate(ctx, task)
  const settledFirst = approvedOutcome(open)
  if (settledFirst) return { sent: shown(sent), ...settledFirst }
  if (sent === null || sent.closed === true || task.stage !== "verify") {
    const blocked = task.stage === "verify" ? await sendProblem(ctx, task).catch(() => null) : null
    return {
      sent: shown(sent),
      state: "none",
      destination: reviewDestination(await originUrl(ctx, task.repoRoot)),
      ...(blocked !== null ? { blocked } : {}),
    }
  }
  const refreshed = await refreshOutside(ctx, task, sent, open)
  if (refreshed.early) return refreshed.early
  const here = await headSha(ctx, task.repoRoot)
  const state =
    here !== refreshed.sent.head
      ? "stale"
      : refreshed.sent.number !== undefined
        ? "waiting"
        : "pushed"
  return { sent: shown(refreshed.sent), state }
}

type Shown = { head?: unknown; to?: unknown }

async function pushFinalFromApp(ctx: Ctx, task: Task, shown: Shown): Promise<Result<Sent>> {
  if (task.stage !== "verify")
    return refused("Only a change in its final review gets a pull request here.", [])
  // The review opens when the page turned to the person; a click before the page read it opens it.
  await gate.ensureFinalReview(ctx, task)
  const review = await gate.readGate(ctx, task)
  if (review?.target !== gate.FINAL || review.decision !== "pending" || review.settled === true)
    return refused("The final review is not open, so nothing is pushed yet.", [])
  return sendFinal(ctx, task, { head: shown.head, to: shown.to })
}

/** The person's click: push the change in its final review. */
export async function sendFromApp(
  served: Ctx,
  task: Task,
  shown: Shown = {},
): Promise<Result<OutsideState>> {
  const ctx = askingGit(served)
  const sent = await pushFinalFromApp(ctx, task, shown)
  forgetGit(served)
  if (!sent.ok) return sent
  lastLook.delete(task.runtimeDir)
  const now = await outsideState(ctx, task)
  return ok({ ...now, open: now.sent?.url ?? linkOf(sent.data) })
}
