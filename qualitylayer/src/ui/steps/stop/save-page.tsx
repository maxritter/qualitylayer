// A page the person decides on, saved to the Library as an artifact of the project. The task keeps its
// own page; what is saved is a copy as it stands.

import { type ReactNode, useState } from "react"
import type { Artifact } from "../../../core/artifact/format.ts"
import type { StopPage } from "../../../core/stop/types.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { notifyKept } from "../../artifact/ArtifactMenuDialogs.tsx"
import { KeepDialog } from "../../artifact/KeepDialog.tsx"

const asArtifact = (task: TaskDetail, page: StopPage): Artifact => ({
  file: page.file,
  name: page.name,
  scope: "task",
  title: task.title,
  purpose: "",
  changed: null,
  updated: page.drawnAt,
  sections: [],
  width: null,
  thumb: null,
  comments: 0,
})

export function useSavePage(
  task: TaskDetail,
  api: Partial<Pick<Api, "keepArtifact" | "projects">> | undefined,
): { save: ((page: StopPage) => void) | undefined; dialog: ReactNode } {
  const [page, setPage] = useState<StopPage | null>(null)
  const keep = api?.keepArtifact
  if (keep === undefined) return { save: undefined, dialog: null }
  const projects = api?.projects
  return {
    save: setPage,
    dialog: (
      <KeepDialog
        api={{ keepArtifact: keep, ...(projects ? { projects } : {}) }}
        task={task}
        draft={page === null ? null : asArtifact(task, page)}
        linked={false}
        onClose={() => setPage(null)}
        onKept={(result, notShown, project) => {
          setPage(null)
          notifyKept(result, notShown, project)
        }}
      />
    ),
  }
}
