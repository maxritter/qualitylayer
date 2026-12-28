// Draft-on operations for the demo's lasting artifacts (artifacts.ts).

import type { DraftOn } from "../../core/artifact/format.ts"
import { ApiError, type DraftedOn, type DraftOnRequest } from "../api.ts"
import type { DemoArtifactsStore, DemoLasting, Page } from "./artifacts-seed.ts"
import { findLasting } from "./artifacts-views.ts"

export const refuseBadArgs = (message: string): never => {
  throw new ApiError(message, 400, "bad_args")
}

export function assertArtifactName(name: string): void {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name) || name.length > 60)
    refuseBadArgs(`"${name}" is not an artifact name (lower-case letters, digits and dashes)`)
}

type DraftOnCall = {
  store: DemoArtifactsStore
  task: string
  project: string
  artifact: DemoLasting
  request: DraftOnRequest
  page: string | undefined
}

function attachExistingDraft(call: DraftOnCall): DraftedOn {
  const { store, task, project, artifact, request, page } = call
  const own = store.state.drafts.find((x) => x.task === task && x.name === request.draft)
  if (own === undefined) return refuseBadArgs(`this task has no draft named ${request.draft}`)
  if (own.draftOn !== undefined)
    return refuseBadArgs(`${own.name} already drafts on ${own.draftOn.artifact}`)
  if (page !== undefined && !/^[A-Za-z0-9_][A-Za-z0-9._-]*\.html$/.test(page))
    return refuseBadArgs(`"${request.page}" is not a page name`)
  const only = own.pages.length === 1 ? (own.pages[0] as Page) : undefined
  if (only !== undefined && page !== undefined) only.page = page
  const recorded: DraftOn = {
    artifact: artifact.name,
    project,
    ...(own.pages.length > 1 && page !== undefined ? { page } : {}),
  }
  own.draftOn = recorded
  own.changes = own.pages
    .filter(() => artifact.from !== `${task}/${own.name}`)
    .filter((p) => recorded.page === undefined || p.page === recorded.page)
    .map((p) => ({
      page: p.page,
      status: artifact.pages.some((d) => d.page === p.page)
        ? ("changed" as const)
        : ("new" as const),
    }))
  return {
    draft: own.name,
    file: `artifacts/${own.name}/${(own.pages[0] as Page).page}`,
    draftOn: structuredClone(recorded),
    copied: [],
  }
}

function createNewDraftOn(call: DraftOnCall): DraftedOn {
  const { store, task, project, artifact, request, page } = call
  if (page !== undefined && !artifact.pages.some((p) => p.page === page))
    return refuseBadArgs(
      `${artifact.name} has no page ${page} (it has ${artifact.pages.map((p) => p.page).join(", ")})`,
    )
  const name =
    request.as ??
    (page === undefined
      ? artifact.name
      : `${artifact.name}-${page.replace(/\.html$/, "").replace(/[^a-z0-9]+/g, "-")}`)
  assertArtifactName(name)
  if (store.state.drafts.some((x) => x.task === task && x.name === name))
    return refuseBadArgs(
      `artifacts/${name} already exists in this task: draft on it under another name`,
    )
  const pages = page === undefined ? artifact.pages : artifact.pages.filter((p) => p.page === page)
  const draftOn: DraftOn = {
    artifact: artifact.name,
    project,
    ...(page !== undefined ? { page } : {}),
  }
  store.state.drafts.push({
    project,
    task,
    name,
    title: artifact.title,
    purpose: artifact.purpose,
    pages: structuredClone(pages),
    draftOn,
    changes: [],
  })
  return {
    draft: name,
    file: `artifacts/${name}/${(pages[0] as Page).page}`,
    draftOn: structuredClone(draftOn),
    copied: pages.map((p) => p.page),
  }
}

export function draftOnArtifact(
  store: DemoArtifactsStore,
  task: string,
  project: string,
  request: DraftOnRequest,
): DraftedOn {
  const artifact = findLasting(store, project, request.artifact)
  if (artifact === undefined) return refuseBadArgs(`${request.artifact}: artifact.json is missing`)
  const page =
    request.page === undefined
      ? undefined
      : request.page.endsWith(".html")
        ? request.page
        : `${request.page}.html`
  const call: DraftOnCall = { store, task, project, artifact, request, page }
  if (request.draft !== undefined) return attachExistingDraft(call)
  return createNewDraftOn(call)
}
