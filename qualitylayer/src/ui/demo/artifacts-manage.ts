// Keep, create, and library-management mutations for demo artifacts (artifacts.ts).

import type { KeepResult } from "../../core/artifact/format.ts"
import type { LibraryMutation, LibraryResult } from "../../core/artifact/library-manage.ts"
import { ApiError, type KeepRequest, type NewArtifactRequest } from "../api.ts"
import { assertArtifactName, refuseBadArgs } from "./artifacts-draft-on.ts"
import type { DemoArtifactsStore, DemoDraft, DemoLasting, DemoPersonal } from "./artifacts-seed.ts"
import { changingFor, findLasting, revisionOf } from "./artifacts-views.ts"

function resolveKeepSource(
  store: DemoArtifactsStore,
  request: KeepRequest,
): {
  draft: DemoDraft | undefined
  old: DemoPersonal | undefined
} {
  const from = request.from
  const draft =
    "task" in from
      ? store.state.drafts.find((x) => x.task === from.task && x.name === from.draft)
      : undefined
  const old = "personal" in from ? store.personal.find((p) => p.name === from.personal) : undefined
  if (draft === undefined && old === undefined) refuseBadArgs("the artifact to keep does not exist")
  if (request.where === "mac" && old !== undefined)
    refuseBadArgs("this artifact is already on this computer")
  return { draft, old }
}

export function keepArtifact(
  store: DemoArtifactsStore,
  project: string,
  request: KeepRequest,
): KeepResult {
  const name = request.name.trim()
  assertArtifactName(name)
  if (request.title.trim() === "") refuseBadArgs("a title has 1 to 120 characters")
  if (request.claudeDesign !== undefined && !request.claudeDesign.startsWith("https://"))
    refuseBadArgs("Claude Design link: the link must be https")
  const { draft, old } = resolveKeepSource(store, request)
  const exists =
    findLasting(store, project, name) !== undefined ||
    store.personal.some((p) => p.project === project && p.name === name)
  if (exists) {
    refuseBadArgs(
      request.where === "mac"
        ? `docs/artifacts/${name} already exists: choose another name`
        : `.qualitylayer/artifacts/${name} already exists: choose another name`,
    )
  }
  if (request.where === "mac") {
    store.personal.push({
      project,
      name,
      title: request.title.trim(),
      purpose: request.purpose.trim(),
    })
    return { name, where: "mac", path: `docs/artifacts/${name}`, files: 2 }
  }
  const chosen =
    draft !== undefined && request.pages !== undefined
      ? draft.pages.filter((p) => request.pages?.includes(p.page))
      : draft?.pages
  if (chosen !== undefined && chosen.length === 0) refuseBadArgs("Choose at least one page to save")
  store.kept.push({
    project,
    name,
    title: request.title.trim(),
    purpose: request.purpose.trim(),
    ...(request.claudeDesign !== undefined ? { claudeDesign: request.claudeDesign } : {}),
    pages: chosen ?? [{ page: "index.html", title: old?.title ?? name }],
    history: [],
    ...(draft !== undefined ? { from: `${draft.task}/${draft.name}` } : {}),
  })
  return { name, where: "repository", path: `.qualitylayer/artifacts/${name}`, files: 3 }
}

const bumpRevision = (artifact: DemoLasting): LibraryResult => {
  artifact.rev = (artifact.rev ?? 0) + 1
  return { name: artifact.name, revision: revisionOf(artifact) }
}

function copyArtifact(
  store: DemoArtifactsStore,
  artifact: DemoLasting,
  request: Extract<LibraryMutation, { action: "copy" }>,
): LibraryResult {
  const copyName = request.name.trim()
  assertArtifactName(copyName)
  if (findLasting(store, request.project, copyName) !== undefined)
    refuseBadArgs(
      `.qualitylayer/artifacts/${copyName} already exists in that project: choose another name`,
    )
  store.kept.push({
    project: request.project,
    name: copyName,
    title: request.title.trim() || artifact.title,
    purpose: request.purpose.trim(),
    pages: artifact.pages.map((p) => ({ ...p })),
    history: [],
  })
  return {
    name: copyName,
    revision: revisionOf(artifact),
    result: {
      name: copyName,
      where: "repository",
      path: `.qualitylayer/artifacts/${copyName}`,
      files: artifact.pages.length + 1,
    },
  }
}

function applyManageMutation(
  store: DemoArtifactsStore,
  artifact: DemoLasting,
  request: LibraryMutation,
): LibraryResult {
  if (request.action === "rename") {
    if (request.title.trim() === "") refuseBadArgs("a title has 1 to 120 characters")
    artifact.title = request.title.trim()
    artifact.purpose = request.purpose.trim()
    return bumpRevision(artifact)
  }
  if (request.action === "copy") return copyArtifact(store, artifact, request)
  if (request.action === "archive") {
    artifact.archivedAt = store.now()
    return bumpRevision(artifact)
  }
  if (request.action === "restore") {
    delete artifact.archivedAt
    delete artifact.deletedAt
    return bumpRevision(artifact)
  }
  const users = changingFor(store, artifact)
  if (users.length > 0 && request.confirmInUse !== true) {
    throw new ApiError(
      `${users.map((c) => c.task.title).join(", ")} still drafts on it: confirm to delete it anyway`,
      409,
      "conflict",
    )
  }
  artifact.deletedAt = store.now()
  return bumpRevision(artifact)
}

export function manageArtifact(
  store: DemoArtifactsStore,
  project: string,
  name: string,
  request: LibraryMutation,
): LibraryResult {
  const artifact = findLasting(store, project, name)
  if (artifact === undefined)
    throw new ApiError(`${name} is not a Library artifact of this project`, 404, "no_task")
  if (request.expected !== revisionOf(artifact)) {
    throw new ApiError(
      "This artifact changed since you opened it. Read it again, then try once more.",
      409,
      "conflict",
    )
  }
  return applyManageMutation(store, artifact, request)
}

export function createArtifact(
  store: DemoArtifactsStore,
  project: string,
  request: NewArtifactRequest,
): KeepResult {
  const name = request.name.trim()
  assertArtifactName(name)
  if (request.title.trim() === "") refuseBadArgs("a title has 1 to 120 characters")
  if (findLasting(store, project, name) !== undefined)
    refuseBadArgs(`.qualitylayer/artifacts/${name} already exists: choose another name`)
  store.kept.push({
    project,
    name,
    title: request.title.trim(),
    purpose: request.purpose.trim(),
    pages: [{ page: "index.html", title: request.title.trim() }],
    history: [],
  })
  return { name, where: "repository", path: `.qualitylayer/artifacts/${name}`, files: 2 }
}
