// Sends the person's decision on the Plan: the approval with where its build starts, or the changes asked for.

import type { TaskSurfaceProps } from "../interaction/props.ts"
import { seenAtGate } from "../steps/stop/seen-page.ts"
import { type DecisionRoute, resolveBuildHereOptions } from "./approve-card-state.ts"

type PlanDecisionInput = {
  decision: "approved" | "changes"
  remark?: string
  route: DecisionRoute
  here: boolean
  force?: boolean
}

function forcedHandoverOf(
  route: DecisionRoute,
  buildHere: TaskSurfaceProps["buildHere"],
): "fresh" | "manual" | "continue" | undefined {
  if (!buildHere) return undefined
  if (route === "fresh") return "fresh"
  if (route === "choose") return "manual"
  if (route === "here" && buildHere.route !== "terminal") return "continue"
  return undefined
}

async function dispatchPlanDecision(
  surface: TaskSurfaceProps,
  input: PlanDecisionInput,
): Promise<boolean | undefined> {
  const { decision, remark, route, here, force = false } = input
  if (force && decision === "approved") {
    const handover = forcedHandoverOf(route, surface.buildHere)
    await surface.api.gate(surface.task.id, decision, remark, surface.task.gate?.id, undefined, {
      force: true,
      ...(handover !== undefined ? { handover } : {}),
      ...seenAtGate(surface.task),
    })
    surface.reload()
    if (route === "choose" && surface.buildHere) {
      window.dispatchEvent(
        new CustomEvent("qualitylayer:build-options", { detail: surface.task.id }),
      )
    }
    return true
  }
  if (
    decision === "approved" &&
    route !== "choose" &&
    (route === "fresh" || here) &&
    surface.buildHere
  ) {
    const opts = resolveBuildHereOptions(surface.buildHere.route === "terminal", route)
    return surface.buildHere.start(remark, opts)
  }
  if (surface.onPlanDecision) return surface.onPlanDecision(decision, remark)
  if (remark === undefined) {
    await surface.live.decide(decision)
    return true
  }
  await surface.api.gate(
    surface.task.id,
    decision,
    remark,
    surface.task.gate?.id,
    undefined,
    seenAtGate(surface.task),
  )
  surface.reload()
  return true
}

export async function submitPlanDecision(
  surface: TaskSurfaceProps,
  input: PlanDecisionInput,
): Promise<string | null> {
  try {
    if (input.decision === "approved" && input.route === "schedule") {
      window.dispatchEvent(
        new CustomEvent("qualitylayer:build-schedule", { detail: surface.task.id }),
      )
      return null
    }
    const saved = await dispatchPlanDecision(surface, input)
    return saved === false ? "Could not send your decision. Your draft is kept; try again." : null
  } catch (cause) {
    // Refused because the page moved: the new version is what the person decides on next.
    surface.reload()
    return cause instanceof Error ? cause.message : "Could not send your decision. Try again."
  }
}
