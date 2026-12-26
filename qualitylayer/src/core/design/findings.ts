// What a design check reports.

export type DesignFindingSeverity = "problem" | "warning" | "idea"

export type DesignFinding = {
  id: string
  rule: string
  severity: DesignFindingSeverity
  screenId?: string
  nodeId?: string
  message: string
  suggestedFix?: string
}

/** A finding before the report numbers it. */
export type NewFinding = Omit<DesignFinding, "id">
