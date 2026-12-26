// A task's artifacts as its page needs them: the list, the Files tab's groups and what the Plan's
// previews read and open through (ArtifactHost).

import { useMemo } from "react"
import type { Artifact } from "../../core/artifact/format.ts"
import { parseArtifactReference } from "../../core/artifact/reference.ts"
import { taskContextTarget } from "../agent-window/conversation/context-draft.ts"
import type { Api, ArtifactWhere, TaskArtifacts, TaskDetail } from "../api.ts"
import { type Query, useQuery } from "../hooks.ts"
import { agentInfo } from "../model-core.ts"
import { artifactMark } from "../quick-ask/task-marks.ts"
import { type ArtifactGroup, anyNew } from "./ArtifactsTab.tsx"
import type { ArtifactHostValue } from "./artifact-host.tsx"
import { planStillUrl } from "./artifact-preview-still.ts"
import { previewCache } from "./preview-cache.ts"
import { useSeenArtifacts } from "./seen.ts"
import type { PreviewAsk } from "./use-preview-ask.ts"

export type TaskArtifactState = {
  readOnly: boolean
  list: Query<TaskArtifacts | null>
  where: ArtifactWhere
  groups: ArtifactGroup[]
  fresh: boolean
  count: number
  host: ArtifactHostValue
  api?: Api
  task?: TaskDetail
  open?: (where: ArtifactWhere, artifact: Artifact) => void
}

/**
 * Annotate in a Plan preview: the places' quick field, as on the task's artifact page; the words go
 * to the task's session, else stay as the artifact's feedback. None for a closed task.
 */
function previewAsk(
  api: Pick<Api, "artifactComment">,
  task: TaskDetail,
  where: ArtifactWhere,
  readOnly: boolean,
): PreviewAsk | undefined {
  const target = readOnly ? undefined : taskContextTarget(window.location.href, task)
  if (!target) return undefined
  const whereOf = (file: string): ArtifactWhere =>
    parseArtifactReference(file)?.scope === "project"
      ? { scope: "project", id: task.project }
      : where
  return {
    task: task.id,
    agentName: agentInfo(task.session?.agent).name,
    mark: (file, title, mark) => artifactMark(task, target, title, file, mark),
    comment: (file, text, spot) => api.artifactComment(whereOf(file), file, text, spot),
  }
}

export function useTaskArtifacts(
  api: Api,
  task: TaskDetail,
  version: number,
  open: (where: ArtifactWhere, artifact: Pick<Artifact, "file">, section?: string) => void,
  theme?: "light" | "dark",
): TaskArtifactState {
  const list = useQuery(
    () => Promise.resolve().then(() => api.taskArtifacts(task.id, false)),
    [task.id, version],
  )
  const seen = useSeenArtifacts()
  const where: ArtifactWhere = useMemo(() => ({ scope: "task", id: task.id }), [task.id])
  const own = list.data?.task ?? []
  const groups: ArtifactGroup[] = [
    { key: "task", label: "This task", where, artifacts: own, first: 8 },
  ]
  const identity = `${task.id}:${task.me.email}:${task.me.name}`
  const cache = useMemo(() => previewCache(api, identity), [api, identity])
  const readOnly = task.archived || task.stage === "shipped" || task.stage === "abandoned"
  const ask = previewAsk(api, task, where, readOnly)
  const host: ArtifactHostValue = {
    artifacts: own,
    identity,
    cache,
    theme,
    version,
    planStill: api.artifactSource
      ? (reference) => planStillUrl(task.id, reference, version)
      : undefined,
    load: (file) =>
      cache.load(file, () =>
        api.artifactPage(
          parseArtifactReference(file)?.scope === "project"
            ? { scope: "project", id: task.project }
            : where,
          file,
        ),
      ),
    open: (file, section) => {
      if (parseArtifactReference(file)?.scope === "project") {
        open({ scope: "project", id: task.project }, { file }, section)
        return
      }
      const artifact = own.find(
        (d) => d.file === file || d.pages?.some((page) => page.file === file),
      )
      if (artifact !== undefined) {
        if (section) open(where, { file }, section)
        else open(where, artifact)
      }
    },
    ...(ask ? { ask } : {}),
  }
  return {
    readOnly,
    list,
    where,
    groups,
    fresh: anyNew(seen, groups),
    count: own.length,
    host,
    api,
    task,
    open,
  }
}
