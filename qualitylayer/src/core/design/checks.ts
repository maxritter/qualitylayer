// Deterministic Design Rule, Principle, dead-end, and missing-state checks on a DesignModel.

import { screenFindings } from "./check-screen.ts"
import type { DesignFinding } from "./findings.ts"
import { inspectDefinition } from "./project-components.ts"
import type { DesignModel } from "./schema.ts"

export type { DesignFinding } from "./findings.ts"

export type DesignCheckReport = {
  ok: boolean
  findings: DesignFinding[]
  checkedScreens: number
  checkedFlows: number
  passedRules: number
}

/** Answers once per component: a model uses the same few on every screen. */
function supportLookup(model: DesignModel): (componentId: string) => boolean {
  const known = new Map<string, boolean>()
  return (id) => {
    const supported = known.get(id) ?? inspectDefinition(model, id).status === "supported"
    known.set(id, supported)
    return supported
  }
}

/** Run deterministic checks across all screens and flows in a DesignModel. */
export function checkDesignModel(model: DesignModel): DesignCheckReport {
  const screens = Object.values(model.screens).filter((s) => s.master !== true)
  const flows = Object.values(model.flows)
  const flowScreenIds = new Set(flows.flatMap((fl) => fl.steps.map((st) => st.screenId)))
  const isSupported = supportLookup(model)
  const findings = screens
    .flatMap((screen) =>
      screenFindings(screen, { model, isSupported, isInFlow: flowScreenIds.has(screen.id) }),
    )
    .map((finding, index): DesignFinding => ({ id: `df_${index + 1}`, ...finding }))

  const totalRuleCategories = 5
  const failedRules = new Set(findings.map((f) => f.rule)).size
  return {
    ok: findings.every((f) => f.severity !== "problem" && f.severity !== "warning"),
    findings,
    checkedScreens: screens.length,
    checkedFlows: flows.length,
    passedRules: Math.max(0, totalRuleCategories - failedRules),
  }
}
