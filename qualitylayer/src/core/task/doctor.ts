import type { Ctx } from "../../ctx.ts"
import type { Stage } from "./machine.ts"
import { AMEND_HINT, ELSEWHERE_HINT, inspect } from "./reconcile.ts"
import {
  appendEvent,
  EARLIER_LAYOUT_REASON,
  isCurrentLayout,
  patchReadme,
  type Task,
} from "./store.ts"

export type DoctorReport = {
  task: string
  consistent: boolean
  stored: Stage
  found?: string
  implied?: Stage
  repaired: boolean
  message: string
}

async function doctorStage(ctx: Ctx, task: Task, repair: boolean): Promise<DoctorReport> {
  const finding = await inspect(ctx, task)
  if (finding === null) {
    return {
      task: task.slug,
      consistent: true,
      stored: task.stage,
      repaired: false,
      message: `${task.slug} is consistent at stage "${task.stage}"; nothing to repair.`,
    }
  }
  // Another home's build is never repaired from here: its stage is right where it was approved.
  if (finding.elsewhere === true)
    return {
      task: task.slug,
      consistent: false,
      ...finding,
      repaired: false,
      message: `${task.slug}: ${finding.found}. ${ELSEWHERE_HINT}`,
    }
  // A plan amended during the build keeps its stage: the amendment rebinds the approval.
  if (finding.amend === true) {
    return {
      task: task.slug,
      consistent: false,
      ...finding,
      repaired: false,
      message: `${task.slug} is building, but ${finding.found}. ${AMEND_HINT}`,
    }
  }
  if (!repair) {
    return {
      task: task.slug,
      consistent: false,
      ...finding,
      repaired: false,
      message:
        `${task.slug} is stored at "${finding.stored}", but ${finding.found}. ` +
        `The documents imply stage "${finding.implied}". Run \`qualitylayer doctor --repair\` to set it.`,
    }
  }
  // The one sanctioned stage write outside advance(): a repair is not a transition.
  await patchReadme(ctx, task, { stage: finding.implied, gate: null })
  await appendEvent(ctx, task, {
    event: "doctor_repaired",
    from: finding.stored,
    to: finding.implied,
  })
  return {
    task: task.slug,
    consistent: false,
    ...finding,
    repaired: true,
    message: `${task.slug} was moved from "${finding.stored}" to "${finding.implied}".`,
  }
}

/** Explain a mismatch; with `repair`, set the stage the documents imply. */
export async function doctor(ctx: Ctx, task: Task, repair: boolean): Promise<DoctorReport> {
  // An earlier task is read, never repaired.
  if (!isCurrentLayout(task))
    return {
      task: task.slug,
      consistent: true,
      stored: task.stage,
      repaired: false,
      message: `${task.slug}: ${EARLIER_LAYOUT_REASON}`,
    }
  return doctorStage(ctx, task, repair)
}
