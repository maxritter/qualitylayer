// New task and Start the build fold the agent's model and effort under one "Options" line. A check
// that picks a model or an effort opens it first with these helpers, whatever state it is in.

import type { Locator } from "@playwright/test"
import { agentName } from "../../src/core/live/liveness.ts"

const FOLD = "details.q-launch-options-fold, details.q-start-context"

export type PlanControlTask = {
  answers?: "app" | "terminal"
  outside?: { phase: string; waiting?: boolean; agent?: string } | null
}

export function planApprovalLabel(_task: PlanControlTask): string {
  return "Approve Plan"
}

/** Answer location and planner execution location are independent recorded fixture facts. */
export function planControlsScript(task: PlanControlTask, enabled?: boolean): string {
  if (task.outside?.phase === "planning")
    return terminalPlanControlsScript(
      enabled,
      task.outside.waiting ? agentName(task.outside.agent ?? "") : undefined,
    )
  const state = enabled === undefined ? "true" : `primary[0].disabled === ${!enabled}`
  const menuCount = task.answers === "app" ? 1 : 0
  return `(() => {
    const root = document.querySelector('[data-testid=plan-review-actions]');
    if (!root) return false;
    const primary = [...root.querySelectorAll('button')].filter(button => button.textContent.trim() === ${JSON.stringify(planApprovalLabel(task))});
    const ways = [...root.querySelectorAll('button')].filter(button => button.getAttribute('aria-label') === 'Other ways to build');
    return primary.length === 1 && ways.length === ${menuCount} && ${state}
      && ways.every(button=>primary[0].disabled === button.disabled);
  })()`
}

/** A question blocks both controls; Approve Plan is the unified primary label. */
export function terminalPlanControlsScript(enabled?: boolean, _waitingLead?: string): string {
  const state = enabled === undefined ? "true" : `primary[0].disabled === ${!enabled}`
  const label = "Approve Plan"
  return `(() => {
    const root = document.querySelector('[data-testid=plan-review-actions]');
    if (!root) return false;
    const primary = [...root.querySelectorAll('button')].filter(button => button.textContent.trim() === ${JSON.stringify(label)});
    const ways = [...root.querySelectorAll('button')].filter(button => button.getAttribute('aria-label') === 'Ways to build');
    return primary.length === 1 && ways.length === 1 && ${state}
      && primary[0].disabled === ways[0].disabled;
  })()`
}

/** Opens the Options line inside `root` unless it is open. */
export async function openOptions(root: Locator): Promise<void> {
  for (const fold of await root.locator(FOLD).all())
    if ((await fold.getAttribute("open")) === null) await fold.locator("summary").click()
}
