// Where a Library artifact was opened from inside a task: the task's address as it was (its document or
// artifact, so the Files tab and the page come back as they were) and its title. The artifact's viewer
// reads it to offer "Back to <task>" next to "Artifacts". One note at a time, in memory: a reload, or
// opening another artifact, forgets it.

import { lastingDocOf } from "../../core/artifact/format.ts"

export type ArtifactOrigin = { hash: string; title: string; project: string; artifact: string }

let origin: ArtifactOrigin | null = null

/** Opening a Library artifact from a task: remember the task's address for the way back. */
export function noteOrigin(title: string, project: string, artifact: string): void {
  if (typeof window === "undefined") return
  const hash = window.location.hash
  origin = hash.startsWith("#/task/") ? { hash, title, project, artifact } : null
}

/** The task this artifact was opened from, when it is the artifact open now. */
export function originOf(project: string, file: string): ArtifactOrigin | null {
  const named = lastingDocOf(file)
  return origin !== null && origin.project === project && named?.name === origin.artifact
    ? origin
    : null
}
