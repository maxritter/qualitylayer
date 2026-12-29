import type { ChangeHistory, ChangePart, WalkFile } from "../review/walkthrough.ts"
import type { Changes } from "./changes.ts"
import type { WorkflowProjection } from "./workflow-changes.ts"
import type { OwnedPart } from "./workflow-parts.ts"
import { digest } from "./working-records.ts"

export function groupFiles(parts: OwnedPart[], history?: ChangeHistory): WalkFile[] {
  const files = new Map<string, WalkFile>()
  for (const part of parts) {
    const { view } = part
    let file = files.get(view.path)
    if (view.from && files.has(view.from)) {
      file = files.get(view.from)
      files.delete(view.from)
    }
    file ??= {
      path: view.path,
      status: view.status,
      additions: 0,
      deletions: 0,
      parts: [],
    }
    file.path = view.path
    file.status = view.status
    if (view.from) file.from ??= view.from
    file.additions =
      file.additions === null || view.additions === null ? null : file.additions + view.additions
    file.deletions =
      file.deletions === null || view.deletions === null ? null : file.deletions + view.deletions
    file.parts ??= []
    file.parts.push(view)
    files.set(view.path, file)
  }
  for (const file of files.values()) {
    const stamps = (file.parts ?? []).map((part) => part.stamp)
    file.stamp = digest(JSON.stringify(history === undefined ? stamps : [history, ...stamps]))
  }
  return [...files.values()]
}

/** An outer renamed file owns each historical path; an opaque stamp alone grants nothing. */
export function ownedPartOf(
  projection: WorkflowProjection,
  path: string,
  stamp: string,
): OwnedPart | null {
  const file = projection.files.find((file) => file.path === path)
  const part = projection.parts.get(stamp)
  if (!file || !part || part.unavailable) return null
  // A joined part stands for each of its versions: a comment made on one keeps its place.
  const versions = file.parts?.flatMap((row) => [
    row.stamp,
    ...(projection.parts.get(row.stamp)?.net?.map((each) => each.view.stamp) ?? []),
  ])
  if (versions?.includes(stamp)) return part
  if (part.before?.kind !== "working" && part.after?.kind !== "working") return null
  const paths = new Set([
    file.path,
    file.from,
    ...(file.parts ?? []).flatMap((row) => [row.path, row.from]),
  ])
  return paths.has(part.view.path) || (part.view.from && paths.has(part.view.from)) ? part : null
}

/** Whether a commit wrote this part, on its own or as one of the versions it joins. */
function heldBy(projection: WorkflowProjection, view: ChangePart, sha: string): boolean {
  const part = projection.parts.get(view.stamp)
  if (part?.net) return part.net.some((each) => heldBy(projection, each.view, sha))
  return view.kind === "commit" && (part?.commit === sha || view.label === sha.slice(0, 8))
}

export function workflowChangesView(
  projection: WorkflowProjection,
): Omit<Changes, "files"> & { files: WalkFile[] } {
  return {
    changeScope: {
      ...(projection.history ? { history: projection.history } : {}),
      pending: projection.pending,
      workingFiles: projection.workingFiles,
      localOnlyFiles: projection.localOnlyFiles,
    },
    base: null,
    head: null,
    files: projection.files,
    commits: projection.commits.map((sha) => ({
      sha,
      subject: "",
      files: projection.files
        .filter((file) => file.parts?.some((part) => heldBy(projection, part, sha)))
        .map((file) => file.path),
    })),
    uncommitted: projection.workingFiles,
    diff: "",
    revision: digest(JSON.stringify(projection.files.map((file) => file.stamp))),
  }
}
