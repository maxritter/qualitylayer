// The Files tab's list of a task's artifacts: loading, unreadable, compact with their Library, or full.

import type { ReactNode } from "react"
import type { Artifact } from "../../core/artifact/format.ts"
import type { ArtifactWhere } from "../api.ts"
import { ArtifactsTab } from "./ArtifactsTab.tsx"
import { TaskFilesArtifacts } from "./TaskFilesArtifacts.tsx"
import type { TaskArtifactState } from "./task-artifacts.ts"

export function TaskArtifactsTab({
  state,
  current,
  onOpen,
  compact = true,
  planned = false,
  afterDrafts,
}: {
  state: TaskArtifactState
  current: { where: ArtifactWhere; file: string } | null
  onOpen: (where: ArtifactWhere, artifact: Artifact) => void
  compact?: boolean
  planned?: boolean
  afterDrafts?: ReactNode
}) {
  if (state.list.data === null && state.list.loading)
    return (
      <>
        <p className="muted">Loading artifacts…</p>
        {afterDrafts}
      </>
    )
  if (state.list.error !== null)
    return (
      <>
        <div role="alert">
          <p>Could not read artifacts. {state.list.error.message}</p>
          <button type="button" className="q-btn quiet sm" onClick={state.list.reload}>
            Try again
          </button>
        </div>
        {afterDrafts}
      </>
    )
  if (compact)
    return (
      <TaskFilesArtifacts
        state={state}
        current={current}
        onOpen={onOpen}
        planned={planned}
        afterDrafts={afterDrafts}
      />
    )
  return (
    <ArtifactsTab
      groups={state.groups}
      current={current}
      onOpen={onOpen}
      foot={<>Ask your agent to draw one: “mock up the settings page”.</>}
    />
  )
}
