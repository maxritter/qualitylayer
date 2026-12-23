// Wake prompt formatting and frame-size capping for `pending-wake.json`.

import type { Task } from "../task/store.ts"
import type { WakeTrigger } from "./pending-wake.ts"

type WakeTask = Pick<Task, "slug" | "branch">

/** One wake prompt stays well under a single host input frame (16 KiB). */
export const WAKE_PROMPT_BYTES = 6 * 1024

const branchNoteOf = (task: WakeTask) => (task.branch ? ` on branch ${task.branch}` : "")

function formatGateApproved(
  task: WakeTask,
  trigger: Extract<WakeTrigger, { kind: "gate-approved" }>,
): string {
  if (trigger.target !== "plan") {
    return `The final Verify review for task ${task.slug} was approved in the QualityLayer App. Run \`qualitylayer next --json\` if any closing step remains.`
  }
  const note = trigger.remark ? ` Note: ${trigger.remark}` : ""
  return `The Plan for task ${task.slug} was approved in the QualityLayer App.${note} Check the recorded decision with \`qualitylayer next --task ${task.slug} --json\`. If it calls for Implement, run \`qualitylayer build start --task ${task.slug} --json\` and start implementing${branchNoteOf(task)}.`
}

function formatGateChanges(
  task: WakeTask,
  trigger: Extract<WakeTrigger, { kind: "gate-changes" }>,
): string {
  const note = trigger.remark ? ` Feedback: ${trigger.remark}` : ""
  if (trigger.stage !== undefined)
    return `Changes were requested in Verify for task ${task.slug}, so it is back at ${trigger.stage}.${note} Run \`qualitylayer next --task ${task.slug} --json\`: it holds what they asked for and this stage's moves.`
  return trigger.target === "plan"
    ? `Changes were requested on the Plan for task ${task.slug} in the QualityLayer App.${note} Run \`qualitylayer comments list --json\`, update the Plan, then run \`qualitylayer plan draft\` and \`qualitylayer gate open plan\`.`
    : `Changes were requested in Verify for task ${task.slug}.${note} Run \`qualitylayer comments list --json\`, fix every item in this single session${branchNoteOf(task)}, then run \`qualitylayer verify recheck\`.`
}

function formatFeedbackBatch(
  task: WakeTask,
  trigger: Extract<WakeTrigger, { kind: "feedback-batch" }>,
): string {
  const noun = trigger.count === 1 ? "item" : "items"
  const extra = trigger.summary ? ` (${trigger.summary})` : ""
  if (trigger.step === "implement") {
    const said = trigger.count === 1 ? "a comment" : `${trigger.count} comments`
    return `The person left ${said} on the code of task ${task.slug}${extra}. Run \`qualitylayer comments take --json\`, apply each one, answer it with \`qualitylayer comments resolve <id> --answer "<what changed>"\`, then go on where you were.`
  }
  return trigger.step === "verify"
    ? `${trigger.count} Verify feedback/annotation ${noun}${extra} submitted for task ${task.slug}. Run \`qualitylayer comments list --json\` and fix all of them sequentially in this single build session${branchNoteOf(task)} (never spawn parallel sessions on main), then run \`qualitylayer verify recheck\`.`
    : `${trigger.count} Plan feedback ${noun}${extra} submitted for task ${task.slug}. Run \`qualitylayer comments list --json\`, fold them into the Plan, and update the gate.`
}

const FORMATTERS: {
  [K in WakeTrigger["kind"]]: (task: WakeTask, trigger: Extract<WakeTrigger, { kind: K }>) => string
} = {
  "gate-approved": formatGateApproved,
  "gate-changes": formatGateChanges,
  "answers-ready": (task, trigger) => {
    const batch = trigger.batchId ? ` --batch ${trigger.batchId}` : ""
    if (trigger.more)
      return `The person pressed Tell me more on a question of task ${task.slug} in the QualityLayer App. Run \`qualitylayer question poll${batch} --json\` for what they asked, look into it and answer it on the card.`
    return `Your answers for task ${task.slug} are saved in the QualityLayer App. Run \`qualitylayer question poll${batch} --json\` and continue.`
  },
  "feedback-batch": formatFeedbackBatch,
  "need-resolved": (task, trigger) => {
    const extra = trigger.note ? ` Note: ${trigger.note}` : ""
    return `The person says ${trigger.needFor}'s prerequisite is set, in the QualityLayer App for task ${task.slug}.${extra} Run \`qualitylayer next --json\` for how to check it, then go on.`
  },
  "jira-sync": (_task, trigger) =>
    `Post the structured QualityLayer sync update to Jira ${trigger.ticketKey} (${trigger.ticketUrl}) using your Jira MCP or CLI:\n\n${trigger.summary}`,
  "review-done": (task, trigger) => {
    const next =
      trigger.point === "plan"
        ? `qualitylayer gate open plan --task ${task.slug}`
        : `qualitylayer next --task ${task.slug} --json`
    if (trigger.ended !== undefined)
      return `${trigger.ended} (task ${task.slug}). It was advice, not an approval: tell the person in one plain line, then run \`${next}\` to go on without it.`
    if (trigger.findings === 0)
      return `${trigger.reviewer}'s ${trigger.point === "plan" ? "Plan" : trigger.point} review finished for task ${task.slug} with no findings to answer. Run \`${next}\` to go on.`
    const noun = trigger.findings === 1 ? "finding" : "findings"
    if (trigger.point === "plan") {
      return `${trigger.reviewer}'s Plan review finished for task ${task.slug} with ${trigger.findings} ${noun} in ${trigger.file}. Read ${trigger.file}, answer each finding (Answer: Taken · <what changed> or Answer: Kept · <why>), update the Plan, then run \`qualitylayer gate open plan\`.`
    }
    return `${trigger.reviewer}'s ${trigger.point} review finished for task ${task.slug} with ${trigger.findings} ${noun} in ${trigger.file}. Read ${trigger.file} and address the findings, then run \`${next}\`.`
  },
  "factory-gate": (task, trigger) => {
    const note = trigger.remark ? ` Note: ${trigger.remark}` : ""
    return `Factory gate "${trigger.gateId}" on stage "${trigger.stageId}" for task ${task.slug} was settled (${trigger.decision}).${note} Run \`qualitylayer next --task ${task.slug} --json\` to continue.`
  },
  "factory-stage-ready": (task, trigger) =>
    `Factory stage "${trigger.stageLabel}" (${trigger.stageId}) is ready for task ${task.slug}${branchNoteOf(task)}. Run \`qualitylayer next --task ${task.slug} --json\` and proceed.`,
}

function capPrompt(text: string): string {
  if (Buffer.byteLength(text) <= WAKE_PROMPT_BYTES) return text
  const cut = Buffer.from(text)
    .subarray(0, WAKE_PROMPT_BYTES - 64)
    .toString("utf8")
  let end = cut.length
  while (end > 0 && cut.charCodeAt(end - 1) === 0xfffd) end -= 1
  return `${cut.slice(0, end)}\n[…shortened; read the rest with the command above]`
}

/** Concise, unambiguous instruction delivered to the task's agent when a human acts in the App. */
export function formatWakePrompt(task: WakeTask, trigger: WakeTrigger): string {
  const formatter = FORMATTERS[trigger.kind] as (t: WakeTask, tr: WakeTrigger) => string
  return capPrompt(formatter(task, trigger))
}
