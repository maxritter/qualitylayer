// `qualitylayer artifact keep`.

import { artifactMeta, type KeepResult } from "../../core/artifact/format.ts"
import type { KeepInput } from "../../core/artifact/lasting-keep.ts"
import { keepArtifact } from "../../core/artifact/lasting-write.ts"
import type { ArtifactFile } from "../../core/artifact/store.ts"
import { keepFromTask } from "../../core/stop/keep-page.ts"
import { stopOfFile } from "../../core/stop/stops.ts"
import { registerProject, type Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import {
  type ArtifactFlags,
  badArgs,
  closedTask,
  locateArtifact,
  type Where,
} from "./artifact-shared.ts"

/** Its name in the Library, and the pages and link the App's dialog also asks for. */
function keepOptions(
  entry: ArtifactFile,
  { to, pages, link }: ArtifactFlags,
): Result<Pick<KeepInput, "name" | "pages" | "claudeDesign">> {
  if (to === true || pages === true || link === true)
    return badArgs("--to names the lasting artifact, --pages its pages, --link its Claude Design")
  if (pages && !entry.folder) return badArgs(`${entry.name} is one page; leave out --pages`)
  const files = pages?.split(",").map((page) => page.trim().replace(/(\.html)?$/, ".html"))
  return ok({
    name: to ?? entry.name,
    ...(files ? { pages: files } : {}),
    ...(link ? { claudeDesign: link } : {}),
  })
}

/** As the App does after Save to library: a draft that builds on nothing yet drafts on what it became. */
async function linkDraft(ctx: Ctx, task: Task, entry: ArtifactFile, artifact: string) {
  const { draftOnOfTask } = await import("../../server/artifact-library.ts")
  const linked = await draftOnOfTask(ctx, `${task.repoId}~${task.slug}`, {
    draft: entry.name,
    artifact,
    ...(entry.folder ? {} : { page: "index.html" }),
  }).catch(() => null)
  return linked?.ok === true
}

/** What is kept, in words: the page's own title and purpose unless the call names others. */
async function describedAs(ctx: Ctx, entry: ArtifactFile, { title, purpose }: ArtifactFlags) {
  const read = artifactMeta(await ctx.fs.readFile(entry.path), entry.name)
  return {
    title: typeof title === "string" && title.trim() !== "" ? title : read.title,
    purpose: typeof purpose === "string" ? purpose : read.purpose,
  }
}

type Kept = { kept: KeepResult; linked: boolean }

async function keepOfTask(
  ctx: Ctx,
  task: Task,
  entry: ArtifactFile,
  input: KeepInput,
): Promise<Result<Kept>> {
  const from = entry.folder?.dir ?? entry.path
  const kept = await keepFromTask(ctx, task, task.repoRoot, { file: entry.file, from }, input)
  if (!kept.ok) return kept
  // A page the person decides on stays the task's own: only a copy of it goes to the Library.
  const drafts =
    kept.data.where === "repository" && (await stopOfFile(ctx, task, entry.file)) === null
  const linked = drafts && (await linkDraft(ctx, task, entry, input.name))
  return ok({ kept: kept.data, linked })
}

async function keepOfProject(
  ctx: Ctx,
  at: Where,
  root: string,
  entry: ArtifactFile,
  input: KeepInput,
): Promise<Result<Kept>> {
  const kept = await keepArtifact(ctx, root, entry.folder?.dir ?? entry.path, input)
  if (!kept.ok) return kept
  await registerProject(ctx, at.repo)
  return ok({ kept: kept.data, linked: false })
}

function keptWords({ kept, linked }: Kept, name: string, ofTask: boolean): string {
  if (kept.where !== "repository")
    return `Kept only on this computer in ${kept.path}: git does not see it, and it is not a lasting artifact of the project.`
  // A project draft has no task: its lasting copy reaches Git only when the person commits it.
  const travels = ofTask
    ? "it goes into this task's changes and pull request"
    : "it reaches Git when the person commits it"
  const draft = linked
    ? "The task's draft now drafts on it, so its later changes go into it at Verify."
    : `${ofTask ? "The draft in the task" : "The project draft"} stays as it is.`
  return `Kept as ${kept.path}: ${travels}, and every task of the project can draft on it (qualitylayer artifact new <name> --on ${name}). ${draft}`
}

/** `artifact keep <name>`: a draft, or an artifact only on this computer, becomes a lasting artifact of the project. */
export async function keepCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  const { home, entry } = found.data
  const ofTask = home.scope === "task"
  if (ofTask && at.task !== null && (await closedTask(ctx, at.task)))
    return badArgs("This task is closed; its artifacts are read-only")
  const chosen = keepOptions(entry, flags)
  if (!chosen.ok) return chosen
  const input: KeepInput = {
    ...chosen.data,
    ...(await describedAs(ctx, entry, flags)),
    where: flags["only-here"] === true ? "mac" : "repository",
  }
  const done =
    home.scope === "task"
      ? await keepOfTask(ctx, at.task as Task, entry, input)
      : await keepOfProject(ctx, at, home.root, entry, input)
  if (!done.ok) return done
  return ok({ ...done.data.kept, message: keptWords(done.data, input.name, ofTask) })
}
