// The person's two decisions on the finished change, approve or send back, and what to say when one of
// them was not saved.

import type { TaskSurfaceProps } from "../../interaction/props.ts"
import { seenAtGate, seenPage } from "../stop/seen-page.ts"

/** The person's approval of the change: it ships as it stands, never pushed by this click. */
async function saveDecision(surface: TaskSurfaceProps) {
  const { task } = surface
  if (task.gate?.target !== "final" && task.factoryRun && surface.api.factoryGate) {
    const pendingAttempt = [...task.factoryRun.attempts]
      .reverse()
      .find((attempt) =>
        attempt.gates.some((gate) => gate.kind === "approve" && gate.state === "pending"),
      )
    const pendingGate = pendingAttempt?.gates.find(
      (gate) => gate.kind === "approve" && gate.state === "pending",
    )
    if (pendingAttempt && pendingGate) {
      await surface.api.factoryGate(task.id, {
        expectedRevision: task.factoryRun.revision,
        inputId: crypto.randomUUID(),
        gateKey: {
          runId: task.factoryRun.runId,
          attemptId: pendingAttempt.attemptId,
          gateId: pendingGate.gateId,
          revisionDigest: pendingGate.revisionDigest,
          candidateDigest: pendingAttempt.candidate?.combinedDigest ?? null,
        },
        decision: "approved",
        ...seenPage(task.id, pendingAttempt.stageId),
      })
      surface.reload()
      return true
    }
  }
  if (surface.onReviewDecision) return surface.onReviewDecision("approved", undefined, "only")
  await surface.api.gate(task.id, "approved", undefined, task.gate?.id, "only", {
    revision: task.gate?.revision,
    ...seenAtGate(task),
  })
  surface.reload()
  return true
}

function withoutClosingPunctuation(reason: string): string {
  let end = reason.length
  while (end > 0 && ".!?".includes(reason.charAt(end - 1))) end--
  return reason.slice(0, end)
}

/** Why it failed, ready for a next sentence: the cause's own words, else `otherwise`. */
function reasonOf(cause: unknown, otherwise: string): string {
  const said = cause instanceof Error ? cause.message.trim() : ""
  return withoutClosingPunctuation(said || otherwise)
}

/** What became of an approval; neither when the surface has nothing to say about it. */
export async function saveApproval(
  surface: TaskSurfaceProps,
): Promise<{ saved: boolean; error: string | null }> {
  try {
    const result = await saveDecision(surface)
    const refused = result === false
    return {
      saved: result === true,
      error: refused ? "Approval could not be saved. Your review is kept. Try again." : null,
    }
  } catch (cause) {
    const reason = reasonOf(cause, "Approval could not be saved")
    return { saved: false, error: `${reason}. Your review is kept. Try again.` }
  }
}

export async function askForChanges(surface: TaskSurfaceProps, note?: string) {
  if (surface.onReviewDecision) return surface.onReviewDecision("changes", note)
  const { task } = surface
  await surface.api.gate(task.id, "changes", note, task.gate?.id, undefined, {
    revision: task.gate?.revision,
    ...seenAtGate(task),
  })
  return true
}

/** Send the change back with its comments. Null once they went out, else what to say. */
export async function sendComments(
  surface: TaskSurfaceProps,
  note: string,
): Promise<string | null> {
  try {
    const sent = (await askForChanges(surface, note === "" ? undefined : note)) !== false
    return sent ? null : "Your comments were not sent. They are kept. Try again."
  } catch (cause) {
    return `${reasonOf(cause, "Your comments were not sent")}. Try again.`
  }
}
