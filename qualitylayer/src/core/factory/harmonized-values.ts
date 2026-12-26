// One choice under two names: the approvals and the session handover are each set by an older
// parameter and by a newer one, and both must say the same.

export type Values = Record<string, string | boolean | number>

function cadenceOf(planApproval: Values[string], finalApproval: Values[string] | undefined) {
  if (planApproval !== "skip") return "two-gates"
  return finalApproval === "skip" ? "autonomous" : "verify-only"
}

function harmonizeApprovals(result: Values, cadence: Values[string] | undefined): void {
  if (cadence !== undefined) {
    result.planApproval ??= cadence === "two-gates" ? "ask" : "skip"
    result.finalApproval ??= cadence === "autonomous" ? "skip" : "ask"
  }
  // Final approval Skip runs end to end: the Plan gate cannot stop it either (the final review
  // still opens; the reducer never skips the final gate).
  if (result.finalApproval === "skip") result.planApproval = "skip"
  if (result.planApproval !== undefined)
    result.approvalCadence = cadenceOf(result.planApproval, result.finalApproval)
}

export function harmonize(values: Values): Values {
  const result = { ...values }
  harmonizeApprovals(result, values.approvalCadence)
  if (values.sessionMode !== undefined)
    result.planHandover = values.sessionMode === "same" ? "continue" : "fresh"
  else if (values.planHandover !== undefined)
    result.sessionMode = values.planHandover === "continue" ? "same" : "fresh"
  return result
}
