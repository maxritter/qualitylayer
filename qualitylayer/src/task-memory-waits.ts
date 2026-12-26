// Whether a step reply only waits: it hands the agent no new work, so no lesson is looked up for it.

const NON_EMPTY_ARRAY_KEYS = [
  "helpers",
  "commit_carried",
  "checks_waiting",
  "check_open",
  "errors",
  "gaps",
  "fixed_gaps",
  "comments",
  "artifact_comments",
]
const WORK_TRIGGER_KEYS = ["action", "actions", "helper", "task_card", "stop"]

function hasActiveFix(fix: unknown): boolean {
  if (fix === null || typeof fix !== "object" || !("id" in fix)) return false
  return typeof fix.id === "string" && fix.id.length > 0
}

function hasPendingWork(data: Record<string, unknown>): boolean {
  if (WORK_TRIGGER_KEYS.some((key) => data[key] !== undefined)) return true
  if (data.app_answers !== undefined && data.app_answers !== 0) return true
  return NON_EMPTY_ARRAY_KEYS.some(
    (key) => data[key] !== undefined && (!Array.isArray(data[key]) || data[key].length > 0),
  )
}

/** Running helpers need no lesson lookup until this reply hands the coordinator new work. */
export function waitsOnly(data: Record<string, unknown>): boolean {
  if (hasPendingWork(data)) return false
  if (data.build_waiting === true)
    return typeof data.wait === "string" && (data.phase === undefined || data.phase === "plan")
  if (data.phase !== "implement" || data.next_task !== null) return false
  return hasActiveFix(data.fix_running)
}
