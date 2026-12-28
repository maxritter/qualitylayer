// Memory in the ⋯ menu of every stage: how many lessons it read and saved; a click opens which.

import { BrainIcon } from "lucide-react"
import { type ReactElement, useEffect, useState } from "react"
import type { Api, TaskDetail } from "../../api.ts"
import { setDocumentRecord } from "../../docs/mode.ts"
import { MenuEntry } from "../../shell/bar-menu.tsx"
import { BarMenu } from "../../shell/bar-slots.tsx"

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

export function StageMemory({
  task,
  stageId,
  api,
}: {
  task: TaskDetail
  stageId: string
  api?: Api
}): ReactElement {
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
  const parts = [
    counts.used > 0 ? `${counts.used} used` : null,
    counts.saved > 0 ? `${counts.saved} saved` : null,
  ].filter(Boolean)
  return (
    <BarMenu id="memory" rank={3}>
      <MenuEntry
        icon={<BrainIcon aria-hidden="true" />}
        note={parts.join(", ") || "none used"}
        title="What this task read and saved"
        data-testid="stage-memory"
        onClick={() => setDocumentRecord({ taskId: task.id, path: "memory-activity.md" })}
      >
        Memory
      </MenuEntry>
    </BarMenu>
  )
}
