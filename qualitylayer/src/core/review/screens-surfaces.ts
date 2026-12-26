// Discovering planned screen surfaces from a task's Plan Interface section.

import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { packFolderPage } from "../../server/artifact-pack.ts"
import { artifactMeta } from "../artifact/format.ts"
import { type ArtifactReference, parseArtifactReference } from "../artifact/reference.ts"
import { artifactReferenceSource } from "../artifact/reference-source.ts"
import { artifactsInPlan } from "../artifact/store.ts"
import { safeArtifactPath } from "../artifact/workspace.ts"
import { parseMarkers } from "../docs/markers.ts"
import { folderDoc } from "../docs/names.ts"
import { stopPageOfFile } from "../stop/names.ts"
import { reservedPages } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"
import { namedPlanFences } from "./mockup-shots.ts"
import { safeScreenKey } from "./screen-evidence.ts"
import type { ScreenSurface } from "./screens.ts"
import { digestBytes } from "./screens-png.ts"

/** The name the Plan's marker gives an artifact, and `currentPlanAsset` looks its picture up by. */
const referenceName = (reference: { file: string; section?: string }): string =>
  `${reference.file}${reference.section ? `#${reference.section}` : ""}`

function collectPlanReferences(source: string): ArtifactReference[] {
  const references = parseMarkers(source).markers.flatMap((marker) => {
    const reference =
      marker.name === "artifact" ? parseArtifactReference(marker.args[0] ?? "") : null
    return reference ? [reference] : []
  })
  for (const file of artifactsInPlan(source)) {
    const reference = parseArtifactReference(file)
    if (reference && !references.some((kept) => kept.file === file)) references.push(reference)
  }
  return references
}

async function loadProjectSurfaces(
  ctx: Ctx,
  task: Task,
  references: readonly ArtifactReference[],
): Promise<ScreenSurface[]> {
  const out: ScreenSurface[] = []
  for (const reference of references) {
    if (reference.scope !== "project") continue
    const read = await artifactReferenceSource(
      ctx,
      { taskDir: task.dir, repoRoot: task.repoRoot },
      reference,
    ).catch(() => null)
    if (!read) continue
    out.push({
      key: reference.key,
      width: artifactMeta(read.html).width ?? 1280,
      artifactDigest: digestBytes(read.html),
      artifact: { kind: "html", source: read.html },
      reference: referenceName(reference),
    })
  }
  return out
}

async function loadTaskSurfaceHtml(ctx: Ctx, task: Task, key: string): Promise<string | null> {
  const relative = key.endsWith(".html") ? key : `${key}.html`
  const candidates = [
    join(task.dir, "artifacts", relative),
    join(task.repoRoot, "docs", "artifacts", relative),
  ]
  const file = await Promise.all(
    candidates.map(async (path) => ((await ctx.fs.exists(path)) ? path : null)),
  )
  const found = file.find((path) => path !== null)
  if (!found) return null
  let html = await ctx.fs.readFile(found)
  if (key.includes("/")) {
    const page = key.split("/").at(-1) ?? "index.html"
    await safeArtifactPath(ctx, task.repoRoot, dirname(found))
    const packed = await packFolderPage(dirname(found), page)
    if (packed.ok) html = packed.data.html
  }
  return html
}

function collectTaskArtifactNames(
  source: string,
  references: readonly ArtifactReference[],
): Set<string> {
  const names = new Set(
    references
      .filter((reference) => reference.scope === "task")
      .map((reference) => reference.file.replace(/^artifacts\//, "")),
  )
  const markerPattern =
    /^[^\S\r\n\u2028\u2029]*<!--\s*ql:artifact\s+([a-z0-9-]+\/[A-Za-z0-9_.-]+\.html)\s*-->/gm
  for (const match of source.matchAll(markerPattern)) {
    names.add(match[1] ?? "")
  }
  return names
}

/** One page of the task as the surfaces the Plan refers to it by: its sections, or the page itself. */
function taskSurfaces(
  key: string,
  html: string,
  references: readonly ArtifactReference[],
): ScreenSurface[] {
  const file = `artifacts/${key.endsWith(".html") ? key : `${key}.html`}`
  const identities = references.filter(
    (reference) => reference.scope === "task" && reference.file === file,
  )
  return (identities.length > 0 ? identities : [{ key, file }]).map((identity) => ({
    key: identity.key,
    width: artifactMeta(html).width ?? 1280,
    artifactDigest: digestBytes(html),
    artifact: { kind: "html", source: html },
    reference: referenceName(identity),
  }))
}

async function loadTaskSurfaces(
  ctx: Ctx,
  task: Task,
  source: string,
  references: readonly ArtifactReference[],
): Promise<ScreenSurface[]> {
  const out: ScreenSurface[] = []
  // A stop's page is what the person reads, no screen the build has to show.
  const reserved = await reservedPages(ctx, task)
  for (const name of collectTaskArtifactNames(source, references)) {
    if (reserved.has(stopPageOfFile(name) ?? "")) continue
    const key = name.includes("/") ? name : name.replace(/\.html$/, "")
    if (!safeScreenKey(key)) continue
    const html = await loadTaskSurfaceHtml(ctx, task, key)
    if (html === null) continue
    out.push(...taskSurfaces(key, html, references))
  }
  return out
}

/** Identity comes from Interface's named fences and artifact pages, never its titles. */
export async function screenSurfaces(ctx: Ctx, task: Task): Promise<ScreenSurface[]> {
  const path = join(task.dir, folderDoc("plan"))
  if (!(await ctx.fs.exists(path))) return []
  const plan = await ctx.fs.readFile(path)
  const source = /^## Interface\s*$/m.test(plan)
    ? (plan.split(/^## Interface\s*$/m)[1]?.split(/^## /m)[0] ?? "")
    : plan
  const wireframes: ScreenSurface[] = namedPlanFences(task, source).map((fence) => ({
    key: fence.name,
    width: fence.width,
    artifactDigest: digestBytes(fence.source),
    artifact: { kind: "wireframe" as const, source: fence.source },
  }))
  const references = collectPlanReferences(source)
  const surfaces = [
    ...wireframes,
    ...(await loadProjectSurfaces(ctx, task, references)),
    ...(await loadTaskSurfaces(ctx, task, source, references)),
  ]
  const keys = new Set<string>()
  for (const surface of surfaces) {
    if (keys.has(surface.key)) throw new Error(`Duplicate screen surface: ${surface.key}`)
    keys.add(surface.key)
  }
  return surfaces
}
