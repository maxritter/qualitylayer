// Artifact and Library route handlers for the demo API (api.ts).

import { stopPageOfFile } from "../../core/stop/names.ts"
import { withBridge, withoutBridge } from "../../server/artifact-bridge.ts"
import type { Api, ArtifactWhere, Comment, TaskDetail } from "../api.ts"
import type { LookApi } from "../sidebar/look-api.ts"
import { PLAN_DESIGNS, PLAN_LIMITS_ARTIFACT } from "./api-config.ts"
import { demoArtifactSource } from "./artifact-source.ts"
import type { DemoArtifacts } from "./artifacts.ts"
import { PRODUCT_TALL_PAGE, PRODUCT_TASK, PRODUCT_WIREFRAME } from "./fixtures.ts"
import { FLAGSHIP_ARTIFACTS, planLimits } from "./flagship.ts"
import { editedDemoPage } from "./page-edit.ts"
import { switchPanel } from "./queue-console.ts"
import { demoKeptPage, demoStopHtml } from "./stop-pages.ts"
import { tellsBilling } from "./story-place.ts"

export type DemoArtifactDeps = {
  get: (id: string) => TaskDetail
  artifactsDemo: DemoArtifacts
  lastingNotes: Comment[]
  look: LookApi
  chatFixture: string | null
  onChange: () => void
  apiRef: () => Api
}

async function readArtifactHtml(deps: DemoArtifactDeps, id: string, name: string): Promise<string> {
  deps.get(id)
  await Promise.resolve()
  if (id === PRODUCT_TASK)
    return withBridge(name.endsWith("orders-page.html") ? PRODUCT_TALL_PAGE : PRODUCT_WIREFRAME)
  const drawn = await demoStopHtml(deps.get(id), name)
  if (drawn !== undefined) return drawn
  if (!tellsBilling(id)) return switchPanel()
  const page = name.replace(/^artifacts\//, "")
  return withBridge((FLAGSHIP_ARTIFACTS[`artifacts/${page}`] ?? planLimits)())
}

async function readTaskArtifacts(deps: DemoArtifactDeps, id: string) {
  const known = deps.get(id)
  await Promise.resolve()
  const drafts = deps.artifactsDemo.draftsOf(id)
  const own = tellsBilling(id) ? [...PLAN_DESIGNS, PLAN_LIMITS_ARTIFACT] : []
  const project = drafts.find((d) => d.draftOn?.project !== undefined)?.draftOn?.project ?? ""
  return {
    task: [...own, ...drafts],
    projectId: own.length ? known.project : project || "demo",
    projectName: own.length ? known.projectName : project || "demo",
  }
}

async function readLastingArtifact(deps: DemoArtifactDeps, project: string, name: string) {
  const owner = deps.artifactsDemo
    .overview(await deps.look.looks())
    .projects.find((p) => p.id === project)
  const found = owner?.lasting.find((item) => item.name === name)
  if (owner === undefined || found === undefined)
    throw new Error(`${name} is not a lasting artifact of this project`)
  return { project: { id: owner.id, name: owner.name }, artifact: found }
}

async function postArtifactComment(
  deps: DemoArtifactDeps,
  where: { scope: "project" | "task"; id: string },
  file: string,
  remark: string,
  spot?: Comment["spot"],
) {
  const task = where.scope === "task" ? deps.get(where.id) : undefined
  const comment: Comment = {
    id: `demo-artifact-${task ? `${task.id}-${task.comments.length + 1}` : deps.lastingNotes.length + 1}`,
    doc: file,
    quote: "",
    remark,
    created: Date.now(),
    ...(spot !== undefined ? { spot } : {}),
  }
  if (task) task.comments.push(comment)
  else deps.lastingNotes.push(comment)
  deps.onChange()
  return comment
}

async function toggleAlsoArtifact(
  look: LookApi,
  project: string,
  ref: string,
  show: boolean,
): Promise<undefined> {
  const current = (await look.looks()).projects[project]?.artifacts ?? []
  if (show && !current.includes(ref)) await look.setLook(project, { artifacts: [...current, ref] })
  if (!show && current.includes(ref))
    await look.setLook(project, { artifacts: current.filter((entry) => entry !== ref) })
  return undefined
}

function demoVersions(deps: DemoArtifactDeps) {
  const { get, artifactsDemo } = deps
  // Only versions drawn in this demo tab are available for comparison.
  const seen = new Map<string, { key: string; html: string; at: number; revision: string }>()
  const keyOf = (where: ArtifactWhere, file: string) =>
    JSON.stringify([where.scope, where.id, file])
  return {
    artifactPage: async (where: ArtifactWhere, file: string) => {
      const html =
        editedDemoPage(where, file) ??
        artifactsDemo.page(file) ??
        (where.scope === "task" ? await readArtifactHtml(deps, where.id, file) : "<p></p>")
      if (stopPageOfFile(file) || html.length > 2_000_000) return html
      const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(html))
      const revision = Array.from(new Uint8Array(hash), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("")
      const key = keyOf(where, file)
      const id = key + revision
      if (!seen.has(id)) seen.set(id, { key, html, at: Date.now(), revision })
      const oldest = seen.keys().next().value
      if (seen.size > 12 && oldest) seen.delete(oldest)
      return withBridge(withoutBridge(html), revision)
    },
    artifactHistory: async (where: ArtifactWhere, file: string) =>
      Array.from(seen.entries())
        .filter(([, v]) => v.key === keyOf(where, file))
        .reverse()
        .map(([id, { revision, at }]) => ({ id, revision, at, file, title: file, action: "seen" })),
    artifactRevision: async (where: ArtifactWhere, file: string, id: string) => {
      if (stopPageOfFile(file)) return demoKeptPage(get(where.id), file)
      const entry = seen.get(id)
      if (!entry || entry.key !== keyOf(where, file))
        throw new Error("This version is no longer in the demo.")
      return entry.html
    },
  }
}

export function buildArtifactRoutes(deps: DemoArtifactDeps) {
  const { get, artifactsDemo, lastingNotes, look, chatFixture, onChange } = deps
  return {
    artifact: (id: string, name: string) => readArtifactHtml(deps, id, name),
    taskArtifacts: (id: string) => readTaskArtifacts(deps, id),
    projectArtifacts: async () => ({ artifacts: [], comments: structuredClone(lastingNotes) }),
    ...demoVersions(deps),
    artifactContext: async (where: { scope: "project" | "task"; id: string }, file: string) => {
      const source = await demoArtifactSource(deps.apiRef(), { ...where, file })
      return {
        revision: source.revision,
        prompt: `Artifact: ${source.title}\nScope: ${where.scope}\nProject or task: ${where.id}\nSource: ${file}\nPages: ${source.pages.join(", ")}`,
      }
    },
    artifactsOverview: async () => artifactsDemo.overview(await look.looks()),
    lastingArtifact: (project: string, name: string) => readLastingArtifact(deps, project, name),
    lastingHistory: async (project: string, name: string) => artifactsDemo.history(project, name),
    keepArtifact: async (project: string, request: Parameters<Api["keepArtifact"]>[1]) => {
      const kept = artifactsDemo.keep(project, request)
      onChange()
      return kept
    },
    newArtifact: async (project: string, request: Parameters<Api["newArtifact"]>[1]) => {
      const made = artifactsDemo.create(project, request)
      onChange()
      return made
    },
    manageLibraryArtifact: async (
      project: string,
      name: string,
      request: Parameters<Api["manageLibraryArtifact"]>[2],
    ) => {
      const done = artifactsDemo.manage(project, name, request)
      onChange()
      return done
    },
    alsoShowArtifact: (project: string, ref: string) =>
      toggleAlsoArtifact(look, project, ref, true),
    stopShowingArtifact: (project: string, ref: string) =>
      toggleAlsoArtifact(look, project, ref, false),
    draftOnArtifact: async (task: string, request: Parameters<Api["draftOnArtifact"]>[1]) => {
      const made = artifactsDemo.draftOn(task, get(task).project, request)
      onChange()
      return made
    },
    artifactComment: (
      where: { scope: "project" | "task"; id: string },
      file: string,
      remark: string,
      spot?: Comment["spot"],
    ) => postArtifactComment(deps, where, file, remark, spot),
    artifactResolve: async (
      where: { scope: "project" | "task"; id: string },
      file: string,
      id: string,
    ): Promise<undefined> => {
      const found = lastingNotes.find((c) => c.id === id && c.doc === file)
      if (where.scope === "project" && found !== undefined) found.resolved = Date.now()
      if (where.scope === "task") {
        const task = get(where.id)
        task.comments = task.comments.filter((comment) => comment.id !== id)
      }
      onChange()
      return undefined
    },
    artifactOpen: async (
      where: { scope: "project" | "task"; id: string },
      file: string,
      _how?: unknown,
      options?: { viewer?: boolean },
    ): Promise<undefined> => {
      if (chatFixture && options?.viewer && where.scope === "project")
        location.hash = `#/artifact/${encodeURIComponent(where.id)}/${encodeURIComponent(file)}`
      return undefined
    },
  }
}
