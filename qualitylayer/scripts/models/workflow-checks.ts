export type ModelStep = {
  id: string
  name: string
  file: string
  approve: boolean
  approvedBy?: string | null
  approves?: string
  exit?: { event: string; to: string }
}
export type WorkflowCode = {
  steps: { id: string; label: string }[]
  approval: readonly string[]
  names: Record<string, string>
  transitions: Record<string, Record<string, unknown>>
}
export type RawIssue = { id: string; message: string }

export function checkWorkflowStep(step: ModelStep, code: WorkflowCode, raw: RawIssue[]): void {
  const flow = code.steps.find((item) => item.id === step.id)
  if (flow && flow.label !== step.name)
    raw.push({
      id: `workflow/${step.id}/name`,
      message: `${step.id} is "${step.name}" in the model, "${flow.label}" in core/flow.ts`,
    })
  const approves = code.approval.includes(step.id)
  if (Boolean(step.approve) !== approves)
    raw.push({
      id: `workflow/${step.id}/approve`,
      message: `${step.name}: the model says ${step.approve ? "the person approves" : "no approval"}, the workflow says ${approves ? "it is approved" : "it is not"}`,
    })
  const file = code.names[step.id]
  if (file !== undefined && file !== step.file)
    raw.push({
      id: `workflow/${step.id}/file`,
      message: `${step.name}'s document is ${step.file} in the model, ${file} in core/docs/names.ts`,
    })
  if (!step.exit) return
  const target = code.transitions[step.id]?.[step.exit.event]
  const wanted = step.exit.to.toLowerCase()
  if (target === undefined)
    raw.push({
      id: `workflow/${step.id}/exit`,
      message: `${step.name} exits on ${step.exit.event} in the model; core/task/stages.ts has no such transition from ${step.id}`,
    })
  else if (typeof target === "string" && target !== wanted)
    raw.push({
      id: `workflow/${step.id}/exit`,
      message: `${step.name}'s ${step.exit.event} leads to ${step.exit.to} in the model, to ${target} in core/task/stages.ts`,
    })
}
