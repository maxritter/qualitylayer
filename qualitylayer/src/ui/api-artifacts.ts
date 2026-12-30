import type {
  Artifact,
  ArtifactAnchor,
  ArtifactHistoryList,
  ArtifactsOverview,
  KeepResult,
  LastingLookup,
} from "../core/artifact/format.ts"
import type { LibraryMutation, LibraryResult } from "../core/artifact/library-manage.ts"
import type {
  ArtifactHistory,
  ArtifactMutation,
  ArtifactRevision,
  ArtifactSource,
} from "../core/artifact/workspace.ts"
import type { Comment } from "../core/gate/comments.ts"
import type { ArtifactAnnotationStatus, ArtifactRecordRef } from "../core/records/contract.ts"
import type { CommentThread } from "../interaction/contracts.ts"
import type { TaskArtifacts } from "../server/artifacts.ts"
import type {
  ArtifactWhere,
  DraftedOn,
  DraftOnRequest,
  InstructionsOutcome,
  InstructionsText,
  KeepRequest,
  NewArtifactRequest,
} from "./api.ts"
import { ApiError, call } from "./http.ts"

const enc = encodeURIComponent

const artifactBase = (where: ArtifactWhere) =>
  `/api/${where.scope === "task" ? "tasks" : "projects"}/${enc(where.id)}/artifacts`

const commentReview = (where: ArtifactWhere, file: string) =>
  `${artifactBase(where)}/${enc(file)}/feedback/review`

const annotationBase = (project: string, file: string) =>
  `/api/projects/${enc(project)}/artifacts/${enc(file)}/records/annotations-v1`

/** The address of an artifact's thumbnail; the key changes with each version of its file. */
export const artifactThumbUrl = (where: ArtifactWhere, file: string, key: string): string =>
  `${artifactBase(where)}/${enc(file)}/thumb?k=${enc(key)}`

function isValidAnnotationStatus(response: Response, value: ArtifactAnnotationStatus): boolean {
  if (!response.ok && response.status !== 409) return false
  if (!["absent", "preserved", "ready"].includes(value.state) || !Array.isArray(value.snapshots))
    return false
  return response.status !== 409 || value.state === "preserved"
}

async function annotationStatus(path: string, method: "GET" | "POST") {
  const response = await fetch(path, { method, signal: AbortSignal.timeout(15_000) })
  const value = (await response.json()) as ArtifactAnnotationStatus
  if (isValidAnnotationStatus(response, value)) return value
  throw new ApiError("Annotation history could not be read. Try again.", response.status, "history")
}

async function readInstructions(): Promise<InstructionsText> {
  const response = await fetch("/api/instructions", { cache: "no-store" })
  if (!response.ok) throw new Error("The App could not read your instructions. Try again.")
  return (await response.json()) as InstructionsText
}

async function saveInstructions(text: string, base: number): Promise<InstructionsOutcome> {
  const response = await fetch("/api/instructions", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, base }),
  })
  if (response.status === 409) return { conflict: await readInstructions() }
  if (!response.ok) {
    const said = await response.text()
    const message =
      response.status === 403
        ? "Only the App and browsers it opened may change your instructions."
        : said.includes("characters")
          ? "The text is over 12,000 characters."
          : "The App did not accept that. Try again."
    throw new Error(message)
  }
  return { saved: (await response.json()) as InstructionsText }
}

async function updateShownArtifacts(
  project: string,
  ref: string,
  mode: "add" | "remove",
): Promise<void> {
  const looks = await call<{ projects?: Record<string, { artifacts?: string[] }> }>(
    "/api/projects/look",
  )
  const current = looks.projects?.[project]?.artifacts ?? []
  const has = current.includes(ref)
  if ((mode === "add" && has) || (mode === "remove" && !has)) return
  const next = mode === "add" ? [...current, ref] : current.filter((entry) => entry !== ref)
  await call<Record<string, never>>(`/api/projects/look/${enc(project)}`, {
    method: "PUT",
    body: JSON.stringify({ artifacts: next }),
  })
}

export const artifactApi = {
  artifact: (id: string, name: string) =>
    call<{ html: string }>(`/api/tasks/${enc(id)}/artifact/${enc(name)}`).then((r) => r.html),
  taskArtifacts: (id: string, thumbnails = true) =>
    call<TaskArtifacts & { ok: true }>(
      `/api/tasks/${enc(id)}/artifacts${thumbnails ? "" : "?thumbnails=0"}`,
    ).then(({ task, projectId, projectName }) => ({ task, projectId, projectName })),
  projectArtifacts: (id: string, thumbnails = true) =>
    call<{ artifacts: Artifact[]; comments: Comment[] }>(
      `/api/projects/${enc(id)}/artifacts${thumbnails ? "" : "?thumbnails=0"}`,
    ).then(({ artifacts, comments }) => ({ artifacts, comments })),
  artifactPage: (where: ArtifactWhere, file: string) =>
    call<{ html: string }>(`${artifactBase(where)}/${enc(file)}`).then((r) => r.html),
  artifactContext: (where: ArtifactWhere, file: string) =>
    call<{ revision: string; prompt?: string; folder?: string }>(
      `${artifactBase(where)}/${enc(file)}/agent-context`,
    ),
  artifactAnnotationStatus: (project: string, file: string) =>
    annotationStatus(`${annotationBase(project, file)}/status`, "GET"),
  upgradeArtifactAnnotations: (project: string, file: string) =>
    annotationStatus(`${annotationBase(project, file)}/upgrade`, "POST"),
  artifactAnnotationUrl: (project: string, file: string, ref: ArtifactRecordRef) =>
    `${annotationBase(project, file)}/snapshots/${enc(ref.snapshot)}/${enc(ref.entry)}${ref.asset === undefined ? "" : `/assets/${enc(ref.asset)}`}`,
  artifactSource: (where: ArtifactWhere, file: string, whole = false) =>
    call<ArtifactSource>(`${artifactBase(where)}/${enc(file)}/source${whole ? "?whole=1" : ""}`),
  artifactHistory: (where: ArtifactWhere, file: string) =>
    call<{ revisions: ArtifactRevision[] }>(`${artifactBase(where)}/${enc(file)}/history`).then(
      (r) => r.revisions,
    ),
  artifactProvenance: (where: ArtifactWhere, file: string) =>
    call<ArtifactHistory>(`${artifactBase(where)}/${enc(file)}/history`),
  /** One kept revision of the page, drawn like the page itself. */
  artifactRevision: (where: ArtifactWhere, file: string, id: string) =>
    call<{ html: string }>(`${artifactBase(where)}/${enc(file)}/revision?id=${enc(id)}`).then(
      (r) => r.html,
    ),
  artifactMutate: (where: ArtifactWhere, file: string, change: ArtifactMutation) =>
    call<{ file: string; revision: string; deleted?: true }>(
      `${artifactBase(where)}/${enc(file)}/workspace`,
      { method: "POST", body: JSON.stringify(change) },
    ),
  artifactCommentReview: (where: ArtifactWhere, file: string, signal?: AbortSignal) =>
    call<{ threads: CommentThread[] }>(
      commentReview(where, file),
      signal ? { signal } : undefined,
    ).then((r) => r.threads),
  artifactCommentState: (where: ArtifactWhere, file: string, id: string, open: boolean) =>
    call<{ thread: CommentThread }>(commentReview(where, file), {
      method: "POST",
      body: JSON.stringify({ action: "state", id, open }),
    }).then((r) => r.thread),
  recordArtifactComment: (
    where: ArtifactWhere,
    file: string,
    input: {
      id: string
      remark: string
      revision: string
      spot: ArtifactAnchor
      edits?: string
      delivered: boolean
    },
    files: readonly File[],
  ) => {
    const data = JSON.stringify({ ...input, action: "add" })
    const body = files.length ? new FormData() : data
    if (body instanceof FormData) {
      body.set("comment", data)
      for (const file of files) body.append("file", file, file.name)
    }
    return call<{ thread: CommentThread }>(commentReview(where, file), {
      method: "POST",
      body,
    }).then((r) => r.thread)
  },
  artifactComment: (where: ArtifactWhere, file: string, remark: string, spot?: ArtifactAnchor) =>
    call<{ comment: Comment }>(`${artifactBase(where)}/${enc(file)}/comments`, {
      method: "POST",
      body: JSON.stringify({ remark, ...(spot !== undefined ? { spot } : {}) }),
    }).then((r) => r.comment),
  artifactResolve: (where: ArtifactWhere, file: string, comment: string) =>
    call<Record<string, never>>(`${artifactBase(where)}/${enc(file)}/resolve`, {
      method: "POST",
      body: JSON.stringify({ id: comment }),
    }).then(() => undefined),
  artifactOpen: (
    where: ArtifactWhere,
    file: string,
    how: "browser" | "reveal",
    options?: { viewer?: boolean; section?: string },
  ) =>
    call<Record<string, never>>(`${artifactBase(where)}/${enc(file)}/open`, {
      method: "POST",
      body: JSON.stringify({ how, ...options }),
    }).then(() => undefined),
  artifactsOverview: (thumbnails = true) =>
    call<ArtifactsOverview & { ok: true }>(
      `/api/artifacts${thumbnails ? "" : "?thumbnails=0"}`,
    ).then(({ projects }): ArtifactsOverview => ({ projects })),
  lastingArtifact: (project: string, name: string, thumbnails = true) =>
    call<LastingLookup & { ok: true }>(
      `/api/projects/${enc(project)}/artifacts/${enc(name)}/lasting${thumbnails ? "" : "?thumbnails=0"}`,
    ).then(({ project: owner, artifact }) => ({ project: owner, artifact })),
  lastingHistory: (project: string, name: string) =>
    call<ArtifactHistoryList & { ok: true }>(
      `/api/projects/${enc(project)}/artifacts/${enc(name)}/history`,
    ).then(({ entries, truncated }) => ({ entries, truncated })),
  manageLibraryArtifact: (project: string, name: string, request: LibraryMutation) =>
    call<LibraryResult & { ok: true }>(
      `/api/projects/${enc(project)}/artifacts/${enc(name)}/manage`,
      { method: "POST", body: JSON.stringify(request) },
    ).then(({ ok: _ok, ...result }) => result),
  keepArtifact: (project: string, request: KeepRequest) =>
    call<KeepResult & { ok: true }>(`/api/projects/${enc(project)}/artifacts/keep`, {
      method: "POST",
      body: JSON.stringify(request),
    }).then(({ name, where, path, files }): KeepResult => ({ name, where, path, files })),
  newArtifact: (project: string, request: NewArtifactRequest) =>
    call<KeepResult & { ok: true }>(`/api/projects/${enc(project)}/artifacts/new`, {
      method: "POST",
      body: JSON.stringify(request),
    }).then(({ name, where, path, files }): KeepResult => ({ name, where, path, files })),
  alsoShowArtifact: (project: string, ref: string) => updateShownArtifacts(project, ref, "add"),
  stopShowingArtifact: (project: string, ref: string) =>
    updateShownArtifacts(project, ref, "remove"),
  draftOnArtifact: (task: string, request: DraftOnRequest) =>
    call<DraftedOn & { ok: true }>(`/api/tasks/${enc(task)}/artifacts/draft-on`, {
      method: "POST",
      body: JSON.stringify(request),
    }).then(({ draft, file, draftOn, copied }): DraftedOn => ({ draft, file, draftOn, copied })),
  instructions: readInstructions,
  putInstructions: saveInstructions,
}

export function artifactCanvas(where: ArtifactWhere, file: string, operation?: unknown) {
  return call<import("../core/artifact/canvas-types.ts").CanvasDocument>(
    `${artifactBase(where)}/${enc(file)}/canvas`,
    operation ? { method: "POST", body: JSON.stringify(operation) } : undefined,
  )
}

export function canvasPicture(
  where: ArtifactWhere,
  file: string,
  options: Record<string, string>,
  signal: AbortSignal,
) {
  return call<{ image: string; digest: string }>(
    `${artifactBase(where)}/${enc(file)}/canvas-picture?${new URLSearchParams(options)}`,
    { signal },
  )
}

export function selectedDesign(
  where: ArtifactWhere,
  file: string,
  selection: {
    frame: string
    expected: string
    revision: string
    state?: string
    theme: "light" | "dark"
  },
) {
  return call<{ file: string; name: string; revision: string; marker: string | null }>(
    `${artifactBase(where)}/${enc(file)}/selection`,
    { method: "POST", body: JSON.stringify(selection) },
  )
}
