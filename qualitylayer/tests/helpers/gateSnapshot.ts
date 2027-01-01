import type { TaskDetail } from "../../src/server/api.ts"

/** The existing App decision wire fields, copied from the snapshot the fixture actually read. */
export function displayedGate(task: Pick<TaskDetail, "gate">): {
  gateId: string
  revision?: string
} {
  const gate = task.gate
  if (!gate) throw new Error("The fixture has no displayed approval gate")
  const gateId = gate.id ?? String(gate.opened)
  if (gate.target !== "final") return { gateId }
  if (!gate.revision) throw new Error("The fixture has no displayed final source revision")
  return { gateId, revision: gate.revision }
}

export async function readDisplayedGate(
  read: (path: string) => Promise<Record<string, unknown>>,
  taskId: string,
) {
  const detail = await read(`/api/tasks/${encodeURIComponent(taskId)}`)
  if (!detail.task) throw new Error(`The server showed no task: ${JSON.stringify(detail)}`)
  return displayedGate(detail.task as TaskDetail)
}
