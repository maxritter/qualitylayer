import type { Outline } from "../docs/outline-types.ts"
import { lineTotal } from "../review/line-counts.ts"
import type { ChangeHistory, ChangePart, WalkFile, Walkthrough } from "../review/walkthrough.ts"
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
      tasks: [],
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

export function workflowPatch(projection: WorkflowProjection, path: string): string | null {
  const file = projection.files.find((file) => file.path === path)
  return file
    ? (file.parts ?? []).map((part) => projection.parts.get(part.stamp)?.patch ?? "").join("\n")
    : null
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

/** Each task card's slice and Files, for placing a file the walkthrough's own diff could not see. */
type SliceFiles = { n: number; id: string; files: string[] }[]

const under = (path: string, entry: string) => {
  const name = entry.replace(/^\.\//, "")
  return path === name || path.startsWith(name.endsWith("/") ? name : `${name}/`)
}

export const sliceFilesOf = (outline: Outline | null): SliceFiles =>
  (outline?.slices ?? []).flatMap((slice) =>
    slice.tasks.map((task) => ({ n: slice.n, id: task.id, files: task.files })),
  )

/** Keep build evidence and approvals intact; replace only the App's file inventory and totals. */
export function scopeWalkthrough(
  view: Walkthrough,
  all: WorkflowProjection,
  cards: SliceFiles = [],
): Walkthrough {
  // An untraced file joins no slice and no total, even where a card names it.
  const untraced = all.files.filter((file) => file.untraced)
  const projection = { ...all, files: all.files.filter((file) => !file.untraced) }
  if (projection.candidate) {
    return {
      ...view,
      counted: true,
      slices: [],
      fixes: [],
      decided: projection.files,
      planDecisions: [],
      changeScope: { candidate: true, pending: [], workingFiles: [] },
      totals: {
        ...view.totals,
        commits: projection.commits.length,
        files: projection.files.length,
        additions: null,
        deletions: null,
      },
    }
  }
  const left = new Map(projection.files.map((file) => [file.path, file]))
  const ownPaths = new Set(left.keys())
  const replace = (files: WalkFile[]) =>
    projection.history
      ? []
      : files.flatMap((old) => {
          const own = left.get(old.path)
          if (!own?.parts?.length) return []
          left.delete(old.path)
          return [{ ...own, tasks: old.tasks }]
        })
  const placed = view.slices.map((slice) => replace(slice.files))
  const fixes = replace(view.fixes)
  const decided = replace(view.decided)
  // A file the walkthrough's diff never saw (an approved second checkout) joins the slice whose
  // card Files name it.
  for (const [path, file] of projection.history ? [] : left) {
    const named = cards.filter((card) => card.files.some((entry) => under(path, entry)))
    const index = view.slices.findIndex((slice) => slice.n === named[0]?.n)
    if (index < 0) continue
    const tasks = named.filter((card) => card.n === named[0]?.n).map((card) => card.id)
    placed[index]?.push({ ...file, tasks })
    left.delete(path)
  }
  decided.push(...left.values())
  const slices = view.slices.map((slice, index) => {
    const files = placed[index] ?? []
    return {
      ...slice,
      files,
      additions: lineTotal(files, "additions"),
      deletions: lineTotal(files, "deletions"),
    }
  })
  return {
    ...view,
    ...(view.risk
      ? {
          risk: {
            ...view.risk,
            outside: view.risk.outside.filter((path) => ownPaths.has(path)),
            dependencies: view.risk.dependencies.filter((path) => ownPaths.has(path)),
          },
        }
      : {}),
    counted: true,
    slices,
    fixes,
    decided,
    ...(untraced.length > 0 ? { untraced } : {}),
    documents: [],
    notDoing: { plan: view.notDoing.plan, otherFiles: [], otherCommits: [] },
    changeScope: {
      ...(projection.history ? { history: projection.history } : {}),
      pending: projection.pending,
      workingFiles: projection.workingFiles,
      localOnlyFiles: projection.localOnlyFiles,
    },
    totals: {
      ...view.totals,
      commits: projection.commits.length,
      files: projection.files.length,
      additions: lineTotal(projection.files, "additions"),
      deletions: lineTotal(projection.files, "deletions"),
    },
  }
}
