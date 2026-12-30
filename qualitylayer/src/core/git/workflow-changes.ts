import type { Ctx } from "../../ctx.ts"
import type { ChangeHistory, WalkFile } from "../review/walkthrough.ts"
import type { Task } from "../task/store.ts"
import { type LeftOut, leftOutReason } from "./left-out.ts"
import { taskFiles } from "./task-change.ts"
import type { VerifyRange } from "./verify-range.ts"
import {
  applyCoverageRelation,
  collectWorkingParts,
  materializeNet,
  recordCommitWarnings,
  withUntraced,
} from "./workflow-collect.ts"
import { nativeCoverage, type SourceReads } from "./workflow-coverage.ts"
import { netFiles } from "./workflow-net.ts"
import { type PageRequest, type WorkflowPage, workflowPage } from "./workflow-pages.ts"
import { candidateParts, committedParts, type OwnedPart } from "./workflow-parts.ts"
import { partReader } from "./workflow-recent.ts"
import { materializeWorkingParts, WORKFLOW_BYTE_BUDGET } from "./workflow-saved.ts"
import { markCurrent } from "./workflow-unattributed.ts"
import { groupFiles } from "./workflow-view.ts"
import { WORKING_VIEW_DIFFS_MAX } from "./working-limits.ts"

export { ownedPartOf, workflowChangesView } from "./workflow-view.ts"

export type WorkflowProjection = {
  history?: ChangeHistory
  candidate?: true
  tracked?: boolean
  files: WalkFile[]
  parts: Map<string, OwnedPart>
  commits: string[]
  pending: { path: string; reason: string }[]
  workingFiles: string[]
  localOnlyFiles: string[]
  page?: WorkflowPage
}

type WorkflowOptions = {
  metadata?: boolean
  browse?: boolean
  page?: PageRequest
  current?: boolean
  /** One diff per file where its versions follow each other (the App); each version on its own without. */
  net?: boolean
  /** Committed sources an earlier pass of this same request read; set by a page's own recheck. */
  reads?: SourceReads
  range?: VerifyRange
}

async function readRequestedPage(
  ctx: Ctx,
  task: Task,
  state: {
    files: WalkFile[]
    parts: Map<string, OwnedPart>
    options: WorkflowOptions
    reads: SourceReads
  },
): Promise<WorkflowPage | undefined> {
  const { files, parts, options, reads } = state
  if (!options.page) return undefined
  const requested = files.find((file) => file.path === options.page?.path)
  if (!requested) throw new Error("This path is not part of this workflow’s change.")
  const page = await workflowPage(ctx, requested, parts, options.page, partReader(ctx, task))
  const current = await workflowChanges(ctx, task, {
    metadata: true,
    current: false,
    browse: options.browse === true,
    net: options.net === true,
    reads,
  })
  if (current.files.find((file) => file.path === options.page?.path)?.stamp !== page.revision)
    throw new Error("The file revision changed while reading. Refresh Review.")
  return page
}

/** What a change without a current registered commit is known from; undefined for a current one. */
function historyOf(
  committed: Awaited<ReturnType<typeof committedParts>>,
): ChangeHistory | undefined {
  if (committed.historical) return "registered"
  const lost = committed.commits.length === 0 && committed.unavailableCommits?.length
  return lost ? "unavailable" : undefined
}

/** Without the uncommitted files that stay out of the change, each named with its reason instead. */
function withoutLeftOut(
  files: WalkFile[],
  out: readonly LeftOut[],
  pending: Map<string, string>,
): WalkFile[] {
  for (const each of out) pending.set(each.path, leftOutReason(each))
  const gone = new Set(out.map(({ path }) => path))
  return files.filter(
    ({ path, parts }) => !gone.has(path) || parts?.some(({ kind }) => kind !== "working"),
  )
}

const workingFilesOf = (files: WalkFile[]): string[] =>
  files
    .filter((file) => file.parts?.some((part) => part.kind === "working"))
    .map((file) => file.path)

/** The files with a side only this computer's saved edits hold. */
const localOnlyFilesOf = (files: WalkFile[], parts: Map<string, OwnedPart>): string[] =>
  files
    .filter((file) =>
      file.parts?.some((part) => {
        const source = parts.get(part.stamp)
        return source?.before?.kind === "working" || source?.after?.kind === "working"
      }),
    )
    .map((file) => file.path)

/** One authoritative inventory for Files, the global entry and workflow Code Review. */
export async function workflowChanges(
  ctx: Ctx,
  task: Task,
  options: WorkflowOptions = {},
): Promise<WorkflowProjection> {
  if (options.range) return candidateChanges(ctx, task, options.range, options.page)
  const reads: SourceReads = options.reads ?? new Map()
  const patches = !options.metadata && !options.page
  const committed = await committedParts(ctx, task, {
    metadata: options.metadata === true || options.page !== undefined,
    browse: options.browse === true,
  })
  const history = historyOf(committed)
  const parts = new Map(committed.parts.map((part) => [part.view.stamp, part]))
  const pending = new Map<string, string>()
  recordCommitWarnings(committed, pending)
  const { working, live, recordCount } = await collectWorkingParts(
    ctx,
    task,
    { history, parts, pending },
    patches,
  )
  const relation = await nativeCoverage(ctx, task, committed.parts, working, {
    left: WORKFLOW_BYTE_BUDGET,
    reads,
  })
  applyCoverageRelation(relation, working, parts, pending)
  const remaining = working.filter(
    (part) => !part.unavailable && !relation.covered.has(part.view.stamp),
  )
  const native =
    patches && remaining.length <= WORKING_VIEW_DIFFS_MAX
      ? await materializeWorkingParts(ctx, task, remaining, parts, pending)
      : remaining
  const traced = groupFiles(
    [
      ...committed.parts.filter((part) => !relation.withheld.has(part.view.stamp)),
      ...native,
      ...live,
    ],
    history,
  )
  // Every file the approval takes along is shown, also one no edit hook saw.
  const { out } = await taskFiles(ctx, task)
  const inChange = history ? traced : withoutLeftOut(traced, out, pending)
  const all = history
    ? traced
    : await withUntraced(ctx, task, inChange, { parts, pending }, patches)
  // Registered history is shown as it was recorded, commit by commit.
  const files = options.net && !history ? await netFiles(ctx, task, all, parts) : all
  if (options.net && patches) await materializeNet(ctx, task, files, parts, pending)
  if (options.current !== false) await markCurrent(ctx, task, files, parts)
  const page = await readRequestedPage(ctx, task, { files, parts, options, reads })
  return {
    ...(history ? { history } : {}),
    files,
    tracked: committed.recorded || recordCount > 0 || live.length > 0,
    parts,
    commits: committed.commits,
    ...(page ? { page } : {}),
    pending: [...pending].slice(0, 200).map(([path, reason]) => ({ path, reason })),
    workingFiles: workingFilesOf(files),
    localOnlyFiles: localOnlyFilesOf(files, parts),
  }
}

async function candidateChanges(
  ctx: Ctx,
  task: Task,
  range: VerifyRange,
  request?: PageRequest,
): Promise<WorkflowProjection> {
  const original = await candidateParts(ctx, task, range)
  const files = groupFiles(original)
  const parts = new Map(original.map((part) => [part.view.stamp, part]))
  const file = request ? files.find((file) => file.path === request.path) : undefined
  if (request && !file) throw new Error("This path is not part of the reviewed commit.")
  const page =
    request && file
      ? await workflowPage(ctx, file, parts, request, partReader(ctx, task))
      : undefined
  return {
    candidate: true,
    files,
    parts,
    commits: range.commits,
    pending: [],
    workingFiles: [],
    localOnlyFiles: [],
    ...(page ? { page } : {}),
  }
}
