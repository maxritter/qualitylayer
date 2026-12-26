// The page of a task's artifact open full size: its HTML, title, the page chosen in a folder artifact,
// and whether the draft left the task while its viewer stayed open.

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { Api, TaskDetail } from "../api.ts"
import { useQuery } from "../hooks.ts"
import type { ArtifactFeedbackAddress } from "./feedback-api.ts"
import { markSeen } from "./seen.ts"
import { defaultArtifactTitle } from "./TaskArtifactHeader.tsx"
import type { TaskArtifactState } from "./task-artifacts.ts"

export function useTaskArtifactPageData(args: {
  api: Api
  task: TaskDetail
  state: TaskArtifactState
  file: string
  version: number
  onArtifactContext?: (address: ArtifactFeedbackAddress, title: string) => void
}) {
  const { api, task, state, file, version, onArtifactContext } = args
  const artifact = state.list.data?.task.find((d) => d.file === file) ?? null
  const visible =
    artifact !== null ||
    state.list.data?.task.some((d) => d.pages?.some((page) => page.file === file))
  const listed = useRef<{ task: string; file: string } | null>(null)
  if (visible) listed.current = { task: task.id, file }
  const removed =
    state.list.data !== null &&
    !visible &&
    listed.current?.task === task.id &&
    listed.current.file === file
  const html = useQuery(
    () => (removed ? Promise.resolve(null) : api.artifactPage(state.where, file)),
    [
      task.id,
      file,
      artifact?.updated ?? 0,
      artifact?.revision,
      artifact === null ? version : 0,
      removed,
    ],
  )
  useEffect(() => {
    if (artifact !== null) markSeen(state.where, artifact)
  }, [artifact, state.where])
  const title = defaultArtifactTitle(artifact, file)
  const [selectedPage, setSelectedPage] = useState<string | null>(null)
  const selectedFile = artifact?.pages?.some((page) => page.file === selectedPage)
    ? (selectedPage as string)
    : file
  useLayoutEffect(() => {
    onArtifactContext?.({ scope: "task", id: task.id, file: selectedFile }, title)
  }, [onArtifactContext, task.id, selectedFile, title])
  return { artifact, html, title, selectedFile, setSelectedPage, removed }
}
