// Quiet Brain memory pill shown on any stage with memory activity, opening the task MemoryRecord.

import { BrainIcon } from "lucide-react"
import { type ReactElement, useEffect, useState } from "react"
import type { Api, TaskDetail } from "../../api.ts"
import { setDocumentRecord } from "../../docs/mode.ts"
import "./factory-stages.css"

type MemoryActivity = Awaited<ReturnType<NonNullable<NonNullable<Api["memory"]>["activity"]>>>

function countStageMemory(
  task: TaskDetail,
  stageId: string,
  activity: MemoryActivity | null,
): { used: number; saved: number } {
  if (activity?.attempts && activity.attempts.length > 0) {
    const matching = activity.attempts.filter((entry) => entry.stageId === stageId)
    if (matching.length > 0) {
      const used = new Set(matching.flatMap((entry) => entry.used)).size
      const saved = new Set(matching.flatMap((entry) => entry.saved)).size
      return { used, saved }
    }
  }
  const bucket = activity?.steps[stageId]
  if (bucket) {
    return { used: bucket.used.length, saved: bucket.saved.length }
  }
  const attemptHits =
    task.factoryRun?.attempts
      ?.filter((attempt) => attempt.stageId === stageId)
      .flatMap((attempt) => attempt.telemetry.memoryLessonHits) ?? []
  return { used: new Set(attemptHits).size, saved: 0 }
}

export function StageMemoryPill({
  task,
  stageId,
  api,
}: {
  task: TaskDetail
  stageId: string
  api?: Api
}): ReactElement | null {
  const fetchActivity = api?.memory?.activity
  const [activity, setActivity] = useState<MemoryActivity | null>(null)

  useEffect(() => {
    if (!fetchActivity) {
      setActivity(null)
      return
    }
    let active = true
    void fetchActivity(task.project, task.slug).then(
      (res) => {
        if (active) setActivity(res)
      },
      () => {
        if (active) setActivity(null)
      },
    )
    return () => {
      active = false
    }
  }, [fetchActivity, task.project, task.slug])

  const counts = countStageMemory(task, stageId, activity)
  if (counts.used === 0 && counts.saved === 0) return null

  const parts = [
    counts.used > 0 ? `${counts.used} used` : null,
    counts.saved > 0 ? `${counts.saved} saved` : null,
  ].filter(Boolean)

  // Where the room is short only the number stays (stage-frame.css); the name still says the rest.
  return (
    <button
      type="button"
      className="fs-mem-pill"
      data-count={counts.used + counts.saved}
      aria-label={`Memory: ${parts.join(", ")}`}
      data-testid="stage-memory-pill"
      data-stage={stageId}
      title={`Memory: ${parts.join(", ")}. Open what this task read and saved.`}
      onClick={() => setDocumentRecord({ taskId: task.id, path: "memory-activity.md" })}
    >
      <BrainIcon size={13} aria-hidden="true" />
      <span className="fs-mem-words">Memory · {parts.join(" · ")}</span>
    </button>
  )
}
