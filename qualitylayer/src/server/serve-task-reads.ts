import { ownValue } from "../core/own-value.ts"
import type { Walkthrough } from "../core/review/walkthrough.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import * as api from "./api.ts"
import type { ArtifactBrowser } from "./artifacts.ts"
import { docSections } from "./doc-sections.ts"
import { json } from "./http-result.ts"
import { interactionRoute, readInteraction } from "./interaction.ts"
import type { Opener } from "./open-file.ts"
import { reviewedCode } from "./reviewed-code.ts"
import { runtimeRecordRoute } from "./runtime-records.ts"
import { artifactRoute } from "./serve-artifacts.ts"
import { taskScreens } from "./task-screens.ts"
import type { Thumbs } from "./thumbs.ts"

export type TaskReadDeps = {
  ctx: Ctx
  thumbs: Thumbs
  opener: Opener
  details: (
    key: string,
    fn: () => Promise<Result<api.TaskDetail>>,
  ) => Promise<Result<api.TaskDetail>>
  changes: (
    key: string,
    fn: () => Promise<Result<api.TaskChanges>>,
  ) => Promise<Result<api.TaskChanges>>
  walkthroughs: (
    key: string,
    fn: () => Promise<Result<Walkthrough>>,
  ) => Promise<Result<Walkthrough>>
  openArtifactBrowser: (request: Request) => ArtifactBrowser
}

async function handleTaskChangesGet(
  deps: TaskReadDeps,
  id: string,
  parts: string[],
  url: URL,
): Promise<Response> {
  if (parts[4] === "source") {
    return json(
      await api.taskReviewFileSource(
        deps.ctx,
        id,
        {
          path: url.searchParams.get("path") ?? "",
          stamp: url.searchParams.get("stamp") ?? "",
          side: url.searchParams.get("side") as "old" | "new",
        },
        url.searchParams.get("checked") ?? undefined,
      ),
    )
  }
  if (parts[4] === "file") {
    const params = url.searchParams
    return json(
      await api.taskFileDiff(deps.ctx, id, params.get("path") ?? "", {
        ...(params.has("after") ? { after: params.get("after") ?? "" } : {}),
        ...(params.has("revision") ? { revision: params.get("revision") ?? "" } : {}),
        ...(params.has("checked") ? { checked: params.get("checked") ?? "" } : {}),
        ...(params.has("since") ? { since: params.get("since") ?? "" } : {}),
      }),
    )
  }
  const withDiff = url.searchParams.get("preview") !== "0"
  const changed = await deps.changes(`${id}:${withDiff}`, () =>
    api.taskChanges(deps.ctx, id, { withDiff }),
  )
  return json(changed.ok ? ok({ changes: changed.data }) : changed)
}

type TaskGetHandler = (
  deps: TaskReadDeps,
  id: string,
  parts: string[],
  url: URL,
) => Promise<Response | null>

const TASK_GET_HANDLERS: Record<string, TaskGetHandler> = {
  "": async (deps, id) => {
    const detail = await deps.details(`shell:${id}`, () =>
      api.taskDetail(deps.ctx, id, { proofFiles: false, shown: true }),
    )
    return json(detail.ok ? ok({ task: detail.data }) : detail)
  },
  screens: async (deps, id, parts) =>
    parts.length === 4 ? json(await taskScreens(deps.ctx, id)) : null,
  doc: async (deps, id, parts) =>
    parts[4] !== undefined ? json(await api.docContent(deps.ctx, id, parts[4])) : null,
  sections: async (deps, id, parts) =>
    parts[4] !== undefined ? json(await docSections(deps.ctx, id, parts[4])) : null,
  artifact: async (deps, id, parts) =>
    parts[4] !== undefined ? json(await api.artifactContent(deps.ctx, id, parts[4])) : null,
  evidence: async (deps, id, parts) => {
    if (parts[4] === undefined) return null
    const evidence = await api.evidenceContent(deps.ctx, id, parts[4])
    return json(evidence.ok ? ok({ evidence: evidence.data }) : evidence)
  },
  cost: async (deps, id) => {
    const cost = await api.taskCostOf(deps.ctx, id)
    return json(cost.ok ? ok({ cost: cost.data }) : cost)
  },
  changes: handleTaskChangesGet,
  walkthrough: async (deps, id, _parts, url) => {
    const checked = url.searchParams.get("checked") ?? undefined
    // Every open page of a task reads it as agents write: one computation serves them all.
    const view = await deps.walkthroughs(`${id}:${checked ?? ""}`, () =>
      api.taskWalkthrough(deps.ctx, id, checked),
    )
    return json(view.ok ? ok({ walkthrough: view.data }) : view)
  },
  "plan-revisions": async (deps, id) => {
    const history = await api.taskPlanRevisions(deps.ctx, id)
    return json(history.ok ? ok({ revisions: history.data }) : history)
  },
  landing: async (deps, id, parts) =>
    parts[4] === "diff" ? json(await api.getLandingDiff(deps.ctx, id)) : null,
  branch: async (deps, id) => json(await api.taskBranch(deps.ctx, id)),
  "reviewed-code": async (deps, id, _parts, { searchParams }) => {
    const line = Number(searchParams.get("line"))
    const end = Number(searchParams.get("end") ?? line)
    return json(
      await reviewedCode(deps.ctx, id, { path: searchParams.get("path") ?? "", line, end }),
    )
  },
}

async function handleTaskInteraction(
  deps: TaskReadDeps,
  id: string,
  parts: string[],
  request: Request,
): Promise<Response | null> {
  if (parts.length === 4 && request.method === "GET") {
    return json(
      await readInteraction(deps.ctx, id, () =>
        deps.details(id, () => api.taskDetail(deps.ctx, id, { shown: true })),
      ),
    )
  }
  return interactionRoute(deps.ctx, id, parts.slice(4), request)
}

async function handleTaskScopedSubsystem(
  deps: TaskReadDeps,
  id: string,
  parts: string[],
  request: Request,
  options: { url: URL; mayChange: boolean },
): Promise<Response | null> {
  const sub = parts[3]
  if (sub === "records")
    return runtimeRecordRoute(deps.ctx, { scope: "task", id }, parts.slice(4), request.method)
  if (sub === "interaction") return handleTaskInteraction(deps, id, parts, request)
  if (sub === "artifacts") {
    return artifactRoute({
      ctx: deps.ctx,
      thumbs: deps.thumbs,
      opener: deps.opener,
      scope: "task",
      id,
      rest: parts.slice(4),
      method: request.method,
      request,
      url: options.url,
      mayChange: options.mayChange,
      browser: deps.openArtifactBrowser(request),
    })
  }
  return null
}

export async function handleTaskSharedAndReadRoute(
  deps: TaskReadDeps,
  id: string,
  parts: string[],
  request: Request,
  options: { url: URL; mayChange: boolean },
): Promise<Response | null> {
  const subsystem = await handleTaskScopedSubsystem(deps, id, parts, request, options)
  if (subsystem !== null) return subsystem
  const sub = parts[3]
  if (request.method === "GET") {
    const handler = ownValue(TASK_GET_HANDLERS, sub ?? "")
    return handler ? handler(deps, id, parts, options.url) : null
  }
  if (request.method === "DELETE" && sub === "changes" && parts.length === 4)
    return json(await api.clearTaskChanges(deps.ctx, id))
  if (request.method === "DELETE" && sub === undefined)
    return json(await api.removeTask(deps.ctx, id))
  return null
}
