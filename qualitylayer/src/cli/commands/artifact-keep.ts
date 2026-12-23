// `qualitylayer artifact keep`.

import { artifactMeta } from "../../core/artifact/format.ts"
import type { KeepInput } from "../../core/artifact/lasting-keep.ts"
import { keepArtifact } from "../../core/artifact/lasting-write.ts"
import type { ArtifactFile } from "../../core/artifact/store.ts"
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
  if (home.scope === "task" && at.task !== null && (await closedTask(ctx, at.task)))
    return badArgs("This task is closed; its artifacts are read-only")
  const chosen = keepOptions(entry, flags)
  if (!chosen.ok) return chosen
  const read = artifactMeta(await ctx.fs.readFile(entry.path), entry.name)
  const title =
    typeof flags.title === "string" && flags.title.trim() !== "" ? flags.title : read.title
  const purpose = typeof flags.purpose === "string" ? flags.purpose : read.purpose
  const where = flags["only-here"] === true ? "mac" : "repository"
  const root = home.scope === "task" ? (at.task as Task).repoRoot : home.root
  const kept = await keepArtifact(ctx, root, entry.folder?.dir ?? entry.path, {
    ...chosen.data,
    title,
    purpose,
    where,
  })
  if (!kept.ok) return kept
  if (home.scope === "project") await registerProject(ctx, at.repo)
  const linked =
    home.scope === "task" && kept.data.where === "repository"
      ? await linkDraft(ctx, at.task as Task, entry, kept.data.name)
      : false
  // A project draft has no task: its lasting copy reaches Git only when the person commits it.
  const travels =
    home.scope === "task"
      ? "it goes into this task's changes and pull request"
      : "it reaches Git when the person commits it"
  const draft = linked
    ? "The task's draft now drafts on it, so its later changes go into it at Verify."
    : `${home.scope === "task" ? "The draft in the task" : "The project draft"} stays as it is.`
  return ok({
    ...kept.data,
    message:
      kept.data.where === "repository"
        ? `Kept as ${kept.data.path}: ${travels}, and every task of the project can draft on it (qualitylayer artifact new <name> --on ${kept.data.name}). ${draft}`
        : `Kept only on this computer in ${kept.data.path}: git does not see it, and it is not a lasting artifact of the project.`,
  })
}
