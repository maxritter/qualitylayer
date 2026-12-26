// Which page a share is about: an artifact, or a task's page at a stop. One name for each, so the
// App and a command find the same link.

import { basename, dirname, join } from "node:path"
import {
  DESIGN_ENTRY,
  folderArtifactOf,
  lastingDoc,
  lastingDocOf,
  TASK_ARTIFACTS,
} from "../core/artifact/format.ts"
import { readLasting } from "../core/artifact/lasting.ts"
import { lastingHome } from "../core/artifact/lasting-home.ts"
import { type ArtifactHome, findArtifact } from "../core/artifact/store.ts"
import type { SharedArtifact } from "../core/share/gather.ts"
import { planRoots, type SharedStop } from "../core/share/gather-stop.ts"
import { artifactPage, taskPage } from "../core/share/records.ts"
import { stopPageName } from "../core/stop/names.ts"
import { finalStop, planStop, type Stop, stopOfFile, taskStops } from "../core/stop/stops.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api-locate.ts"
import type { Project } from "./api-types.ts"
import { projectHomes, taskHome } from "./artifacts-list.ts"
import { locateArtifact } from "./artifacts-locate.ts"
import type { ShareTarget } from "./share-page.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

function kindOf(task: Task, stop: Stop): SharedStop["kind"] {
  if (task.type === "review") return "review"
  return stop.surface === "plan" || stop.surface === "verify" ? stop.surface : "stage"
}

export const stopTarget = (task: Task, stop: Stop): ShareTarget => ({
  repoId: task.repoId,
  page: taskPage(task.slug, stopPageName(stop.id)),
  roots: planRoots(task),
  stop: { task, stop, kind: kindOf(task, stop) },
})

export function artifactTarget(repoId: string, artifact: SharedArtifact): ShareTarget {
  const { home, entry, lasting } = artifact
  return {
    repoId,
    page:
      home.scope === "task"
        ? taskPage(basename(home.dir), entry.name)
        : artifactPage(entry.name, lasting !== undefined),
    roots: [home.scope === "task" ? (home.root ?? dirname(home.dir)) : home.root],
    artifact,
  }
}

async function lastingArtifact(
  home: Extract<ArtifactHome, { scope: "project" }>,
  name: string,
): Promise<SharedArtifact | null> {
  const read = await readLasting(home.root, name)
  if (!read.ok) return null
  const { dir, pages } = read.data
  const [first = DESIGN_ENTRY] = pages
  const path = join(dir, first)
  const file = lastingDoc(name, first)
  return {
    home: lastingHome(home, read.data),
    lasting: read.data,
    entry: { file, name, path, showMe: false, folder: { dir, pages } },
  }
}

/** The page an artifact's address names, as the App's routes give it. */
export async function targetOfFile(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
): Promise<Result<ShareTarget>> {
  const found = await locateArtifact(ctx, scope, id, file)
  if (!found.ok) return found
  const { home, repoId } = found.data
  if (scope === "task") {
    const task = await locate(ctx, id)
    const stop = task.ok ? await stopOfFile(ctx, task.data.task, file) : null
    if (task.ok && stop !== null) return ok(stopTarget(task.data.task, stop))
  }
  const lasting = lastingDocOf(file)
  if (lasting !== null && home.scope === "project") {
    const artifact = await lastingArtifact(home, lasting.name)
    if (artifact) return ok(artifactTarget(repoId, artifact))
  }
  const entry = await findArtifact(ctx, home, folderArtifactOf(file) ? file : basename(file))
  return entry === null
    ? bad(`${file} does not exist`)
    : ok(artifactTarget(repoId, { home, entry }))
}

/** A task's page by its step (`plan`, `verify`) or by its factory's own stage. */
export async function targetOfStop(
  ctx: Ctx,
  task: Task,
  step: string,
): Promise<Result<ShareTarget>> {
  const named = (await taskStops(ctx, task)).stops.find((stop) => stop.id === step)
  const stop =
    named ??
    (step === "plan" ? await planStop(ctx, task) : null) ??
    (step === "verify" ? await finalStop(ctx, task) : null)
  return stop === null ? bad(`This task has no page called "${step}".`) : ok(stopTarget(task, stop))
}

/** The page a record names, where it is now; null when it is no longer here. */
export async function targetOfRecord(
  ctx: Ctx,
  project: Project,
  page: string,
): Promise<{ target: ShareTarget; task?: Task } | null> {
  const [, scope, rest = ""] = /^(task|project|library):(.+)$/.exec(page) ?? []
  if (scope === "task") return taskRecord(ctx, project, rest)
  for (const home of await projectHomes(ctx, project)) {
    if (home.scope !== "project") continue
    const artifact = await projectArtifact(ctx, home, rest, scope === "library")
    if (artifact) return { target: artifactTarget(project.id, artifact) }
  }
  return null
}

async function projectArtifact(
  ctx: Ctx,
  home: Extract<ArtifactHome, { scope: "project" }>,
  name: string,
  library: boolean,
): Promise<SharedArtifact | null> {
  if (library) return lastingArtifact(home, name)
  const entry = await findArtifact(ctx, home, name)
  return entry === null ? null : { home, entry }
}

async function taskRecord(ctx: Ctx, project: Project, rest: string) {
  const [slug = "", name = ""] = rest.split("/")
  const found = await locate(ctx, `${project.id}~${slug}`)
  if (!found.ok) return null
  const { task } = found.data
  const stop = await stopOfFile(ctx, task, `${TASK_ARTIFACTS}/${name}.html`)
  if (stop !== null) return { target: stopTarget(task, stop) }
  const home = taskHome(task)
  const entry = await findArtifact(ctx, home, name)
  return entry === null ? null : { target: artifactTarget(project.id, { home, entry }), task }
}
