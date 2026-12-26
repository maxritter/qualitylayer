// `artifact list --all` and `--deleted`: the App's Library across projects, and its Recently deleted.

import type { DeletedDraft, LastingArtifact, ProjectArtifacts } from "../../core/artifact/format.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { artifactsOverview } from "../../server/artifact-library.ts"
import { withTheirsQuoted } from "./artifact-list-received.ts"
import { type ArtifactFlags, badArgs, type Where } from "./artifact-shared.ts"

type Matches = (row: { name: string; title?: string }) => boolean

const slugOf = (task: string) => task.slice(task.indexOf("~") + 1)

const lastingRow = (each: LastingArtifact) => ({
  name: each.name,
  scope: "lasting",
  file: `${each.folder}/${each.entry}`,
  title: each.title,
  purpose: each.purpose,
  ...(each.archivedAt !== undefined ? { archived: true } : {}),
})

type Row = { name: string; scope: string; title?: string }

function projectRows(project: ProjectArtifacts, lastingOnly: boolean): Row[] {
  const lasting = project.lasting.flatMap((each): Row[] => {
    if ("broken" in each) return [{ ...each, scope: "lasting" }]
    return each.deletedAt === undefined ? [lastingRow(each)] : []
  })
  const shown = project.also.map((each) => ({
    ...lastingRow(each.artifact),
    from_project: each.project,
  }))
  if (lastingOnly) return [...lasting, ...shown]
  const personal = project.personal.map(({ name, file, title, purpose }) => ({
    name,
    scope: "project",
    file,
    title,
    purpose,
  }))
  const drafts = project.drafts.map(({ name, file, title, purpose, task }) => ({
    name,
    scope: "task",
    task: slugOf(task.id),
    file,
    title,
    purpose,
  }))
  return [...lasting, ...shown, ...personal, ...drafts]
}

const deletedDraft = ({ name, title, file, deletedAt, managerRevision, task }: DeletedDraft) => ({
  name,
  scope: task ? "task" : "project",
  ...(task ? { task: slugOf(task) } : {}),
  title,
  file,
  deleted_at: deletedAt,
  restore: `qualitylayer artifact restore ${name} ${task ? `--task ${slugOf(task)}` : "--project"} --if-match ${managerRevision}`,
})

/** Recently deleted, newest first, each with the command that brings it back from its own project. */
function deletedRows(project: ProjectArtifacts, lastingOnly: boolean) {
  const lasting = project.lasting.flatMap((each) =>
    "broken" in each || each.deletedAt === undefined
      ? []
      : [
          {
            name: each.name,
            scope: "lasting",
            title: each.title,
            file: `${each.folder}/${each.entry}`,
            deleted_at: each.deletedAt,
            restore: `qualitylayer artifact library restore ${each.name} --if-match ${each.managerRevision ?? "<revision from artifact library inspect>"}`,
          },
        ],
  )
  const drafts = lastingOnly ? [] : (project.deletedDrafts ?? []).map(deletedDraft)
  return [...lasting, ...drafts].sort((a, b) => b.deleted_at - a.deleted_at)
}

export async function inventoryCmd(
  ctx: Ctx,
  at: Where,
  flags: ArtifactFlags,
  matches: Matches,
): Promise<Result<unknown>> {
  const all = flags.all === true
  const deleted = flags.deleted === true
  const picked = [flags.all, flags.deleted].filter((flag) => flag !== undefined)
  if (picked.some((flag) => flag !== true) || (all && (flags.project || ctx.invocationTask)))
    return badArgs("--all lists every project; use it without --project and --task")
  const overview = await artifactsOverview(ctx)
  if (!overview.ok) return overview
  const projects = overview.data.projects.filter(({ id }) => all || id === at.repo.id)
  const rowsOf = (project: ProjectArtifacts) =>
    deleted
      ? deletedRows(project, flags.lasting === true).filter(
          (row) =>
            (!flags.project || row.scope === "project") &&
            (!ctx.invocationTask || ("task" in row && row.task === ctx.invocationTask)),
        )
      : projectRows(project, flags.lasting === true)
  return ok({
    projects: await Promise.all(
      projects.map(async (project) => ({
        id: project.id,
        name: project.name,
        [deleted ? "deleted" : "artifacts"]: await withTheirsQuoted<Row>(
          ctx,
          project.id,
          rowsOf(project).filter(matches),
        ),
      })),
    ),
  })
}
