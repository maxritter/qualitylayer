// Read projections (overview, drafts, rendered pages) for demo artifacts (artifacts.ts).

import {
  type AlsoArtifact,
  type Artifact,
  type ArtifactsOverview,
  type DraftEntry,
  folderArtifactOf,
  type LastingArtifact,
  lastingDoc,
  lastingDocOf,
  type ProjectArtifacts,
} from "../../core/artifact/format.ts"
import type { ProjectLooks } from "../../core/project-look.ts"
import { withBridge } from "../../server/artifact-bridge.ts"
import {
  DAY,
  type DemoArtifactsStore,
  type DemoDraft,
  type DemoLasting,
  type Page,
  pageHtml,
  stamp,
  storyPage,
  thumbFor,
} from "./artifacts-seed.ts"

export const revisionOf = (d: DemoLasting) =>
  stamp(
    `${d.project}:${d.name}:${d.rev ?? 0}:${d.title}:${d.purpose}:${d.archivedAt ?? ""}:${d.deletedAt ?? ""}`,
  )

export const findLasting = (store: DemoArtifactsStore, project: string, name: string) =>
  [...store.state.lasting, ...store.kept].find((d) => d.project === project && d.name === name)

export function changingFor(store: DemoArtifactsStore, d: DemoLasting) {
  return store.state.drafts
    .filter((x) => x.draftOn?.artifact === d.name && (x.draftOn.project ?? x.project) === d.project)
    .flatMap((x) => {
      const mark = store.options.markOf(x.task)
      const pages = x.changes.map((c) => c.page)
      return mark === undefined || (pages.length === 0 && x.changes.length > 0)
        ? []
        : [
            {
              task: mark,
              draft: x.name,
              file: `artifacts/${x.name}/${(x.pages[0] as Page).page}`,
              pages,
            },
          ]
    })
}

function describeLasting(store: DemoArtifactsStore, d: DemoLasting): LastingArtifact {
  return {
    name: d.name,
    title: d.title,
    purpose: d.purpose,
    entry: (d.pages[0] as Page).page,
    folder: `.qualitylayer/artifacts/${d.name}`,
    ...(d.claudeDesign !== undefined ? { claudeDesign: d.claudeDesign } : {}),
    pages: d.pages.map((p) => ({
      file: lastingDoc(d.name, p.page),
      page: p.page,
      title: p.title,
      thumb: thumbFor(d.name, p.page),
    })),
    thumb: thumbFor(d.name),
    // The one design the demo's agent showed in rounds (versions.ts).
    version: d.name === "support-admin" ? 3 : 1,
    updated: d.history[0]?.at ?? store.now(),
    lastChange: d.history[0] ?? null,
    changing: changingFor(store, d),
    alsoIn: [],
    managerRevision: revisionOf(d),
    ...(d.archivedAt !== undefined ? { archivedAt: d.archivedAt } : {}),
    ...(d.deletedAt !== undefined ? { deletedAt: d.deletedAt } : {}),
  }
}

function draftEntry(store: DemoArtifactsStore, x: DemoDraft): DraftEntry | null {
  const mark = store.options.markOf(x.task)
  if (mark === undefined) return null
  return {
    task: mark,
    name: x.name,
    file: `artifacts/${x.name}/${(x.pages[0] as Page).page}`,
    title: x.title,
    purpose: x.purpose,
    updated: store.opened - 2 * 3_600_000,
    thumb: thumbFor(x.name, (x.pages[0] as Page).page),
    pages: x.pages.map((p) => ({
      file: `artifacts/${x.name}/${p.page}`,
      page: p.page,
      title: p.title,
      thumb: thumbFor(x.name, p.page),
    })),
    ...(x.draftOn !== undefined ? { draftOn: x.draftOn } : {}),
  }
}

function collectAlsoArtifacts(
  projectId: string,
  looks: ProjectLooks,
  lasting: Map<string, LastingArtifact[]>,
): AlsoArtifact[] {
  const also: AlsoArtifact[] = []
  for (const ref of looks.projects[projectId]?.artifacts ?? []) {
    const at = ref.indexOf(":")
    const artifact = lasting.get(ref.slice(0, at))?.find((d) => d.name === ref.slice(at + 1))
    if (artifact !== undefined) {
      artifact.alsoIn.push(projectId)
      also.push({ project: ref.slice(0, at), artifact })
    }
  }
  return also
}

export function buildOverview(store: DemoArtifactsStore, looks: ProjectLooks): ArtifactsOverview {
  const lasting = new Map(
    store.options.projects().map((p) => [
      p.id,
      [...store.state.lasting, ...store.kept]
        .filter((d) => d.project === p.id)
        .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
        .map((d) => describeLasting(store, d)),
    ]),
  )
  const out: ProjectArtifacts[] = store.options.projects().map((project) => ({
    id: project.id,
    name: project.name,
    lasting: lasting.get(project.id) ?? [],
    also: collectAlsoArtifacts(project.id, looks, lasting),
    personal: store.personal
      .filter((p) => p.project === project.id)
      .map((p) => ({
        file: `docs/artifacts/${p.name}.html`,
        name: p.name,
        scope: "project" as const,
        title: p.title,
        purpose: p.purpose,
        changed: null,
        updated: store.opened - 20 * DAY,
        sections: [],
        width: null,
        thumb: thumbFor(p.name),
        comments: p.comments ?? 0,
        version: p.version ?? 1,
      })),
    drafts: store.state.drafts
      .filter((x) => x.project === project.id)
      .flatMap((x) => draftEntry(store, x) ?? []),
  }))
  return { projects: structuredClone(out) }
}

export function buildDraftsOf(store: DemoArtifactsStore, task: string): Artifact[] {
  return store.state.drafts
    .filter((x) => x.task === task)
    .map((x) => ({
      file: `artifacts/${x.name}/${(x.pages[0] as Page).page}`,
      name: x.name,
      scope: "task" as const,
      title: x.title,
      purpose: x.purpose,
      changed: null,
      updated: store.opened - 2 * 3_600_000,
      sections: [],
      width: null,
      thumb: thumbFor(x.name, (x.pages[0] as Page).page),
      comments: 0,
      pages: x.pages.map((p) => ({
        file: `artifacts/${x.name}/${p.page}`,
        page: p.page,
        title: p.title,
        thumb: thumbFor(x.name, p.page),
      })),
      ...(x.draftOn !== undefined ? { draftOn: structuredClone(x.draftOn) } : {}),
    }))
}

function renderLastingPage(
  store: DemoArtifactsStore,
  name: string,
  pageName: string,
): string | null {
  const artifact = [...store.state.lasting, ...store.kept].find((d) => d.name === name)
  const page = artifact?.pages.find((p) => p.page === pageName)
  if (artifact === undefined || page === undefined) return null
  const real = store.options.story
    ? storyPage(artifact.name, page.page, store.lastAskedShown)
    : null
  return withBridge(real ?? pageHtml(artifact.title, page.title, page.page, artifact.pages, false))
}

function renderDraftPage(store: DemoArtifactsStore, name: string, pageName: string): string | null {
  const draft = store.state.drafts.find((x) => x.name === name)
  const page = draft?.pages.find((p) => p.page === pageName)
  if (draft === undefined || page === undefined) return null
  const real = store.options.story
    ? storyPage(draft.draftOn?.artifact ?? draft.name, page.page, store.lastAskedShown)
    : null
  return withBridge(real ?? pageHtml(draft.title, page.title, page.page, draft.pages, true))
}

export function renderArtifactPage(store: DemoArtifactsStore, file: string): string | null {
  const lasting = lastingDocOf(file)
  if (lasting !== null) return renderLastingPage(store, lasting.name, lasting.page)
  const named = folderArtifactOf(file)
  if (named !== null && named.root === "artifacts")
    return renderDraftPage(store, named.name, named.page)
  return null
}
