// `qualitylayer artifact new <name> --on <artifact>[/<page>[,<page>…]]`.

import { dirname, join } from "node:path"
import { LASTING_ARTIFACTS } from "../../core/artifact/format.ts"
import { readLasting } from "../../core/artifact/lasting.ts"
import {
  copyLastingToProject,
  draftOnArtifact,
  parseOnPages,
} from "../../core/artifact/lasting-write.ts"
import { excludeArtifacts, findArtifact } from "../../core/artifact/store.ts"
import { keepArtifactStart } from "../../core/artifact/workspace.ts"
import { withWorkspace } from "../../core/artifact/workspace-lock.ts"
import { carryReceived, isReceivedAt } from "../../core/share/received.ts"
import { registerProject } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { copyProjectPage } from "./artifact-copy.ts"
import {
  type ArtifactFlags,
  AUTHORING_GUIDE,
  badArgs,
  closedTask,
  projectHome,
  registeredSource,
  taskHome,
  type Where,
  writeTaskOf,
} from "./artifact-shared.ts"
import { startCurrent } from "./artifact-tokens.ts"

async function copyLastingAsProject(
  ctx: Ctx,
  at: Where,
  input: {
    name: string
    asked: { artifact: string; page: string | undefined }
    several: { pages?: string[] }
    flags: ArtifactFlags
  },
): Promise<Result<unknown>> {
  const { name, asked, several, flags } = input
  const copied = await copyLastingToProject(at.repo.root, at.repo.id, {
    artifact: asked.artifact,
    ...(asked.page ? { page: asked.page } : {}),
    ...several,
    as: name.replace(/\.html$/, ""),
    ...(typeof flags.title === "string" ? { title: flags.title.trim() } : {}),
    ...(typeof flags.purpose === "string" ? { purpose: flags.purpose.trim() } : {}),
  })
  if (!copied.ok) return copied
  await carryReceived(
    ctx,
    join(at.repo.root, LASTING_ARTIFACTS, asked.artifact),
    join(at.repo.root, copied.data.file),
  )
  await excludeArtifacts(ctx, at.repo.commonDir, "project")
  await registerProject(ctx, at.repo)
  const found = await findArtifact(ctx, projectHome(at.repo), copied.data.draft)
  if (!found) return badArgs("The personal copy could not be read")
  const first = await registeredSource(ctx, found)
  if (!first.ok) return first
  const current = await startCurrent(
    ctx,
    projectHome(at.repo),
    at,
    copied.data.draft,
    first.data.revision,
  )
  const source = current.line === undefined ? first : await registeredSource(ctx, found)
  if (!source.ok) return source
  return ok({
    artifact: copied.data.draft,
    file: copied.data.file,
    copied: copied.data.copied,
    draft_on: {
      artifact: copied.data.draftOn.artifact,
      ...(copied.data.draftOn.page ? { page: copied.data.draftOn.page } : {}),
    },
    fence: `\`\`\`artifact\n${copied.data.file}\n\`\`\``,
    scope: "project",
    path: source.data.path,
    revision: source.data.revision,
    ...(current.line !== undefined ? { tokens: current.line } : {}),
    message: `${AUTHORING_GUIDE}This is a personal copy of the lasting artifact, kept out of Git. Its source is unchanged and no workflow task was started. Show it with qualitylayer artifact show.`,
  })
}

async function draftOnInTask(
  ctx: Ctx,
  at: Where & { task: NonNullable<Where["task"]> },
  input: {
    name: string
    asked: { artifact: string; page: string | undefined }
    several: { pages?: string[] }
    flags: ArtifactFlags
  },
): Promise<Result<unknown>> {
  const { name, asked, several, flags } = input
  const task = at.task
  if (await closedTask(ctx, task))
    return badArgs("This task is closed; its artifacts are read-only")
  const home = taskHome(task)
  const made = await withWorkspace(ctx, home, async () => {
    const copy = await draftOnArtifact(writeTaskOf(task), {
      artifact: asked.artifact,
      ...(asked.page !== undefined ? { page: asked.page } : {}),
      ...several,
      as: name.replace(/\.html$/, ""),
      ...(typeof flags.title === "string" ? { title: flags.title.trim() } : {}),
      ...(typeof flags.purpose === "string" ? { purpose: flags.purpose.trim() } : {}),
    })
    if (!copy.ok) return copy
    const initial = await keepArtifactStart(ctx, home, copy.data.file)
    return initial.ok ? ok({ ...copy.data, revision: initial.data.revision }) : initial
  })
  if (!made.ok) return made
  const { draft, file, draftOn, copied } = made.data
  const path = join(task.dir, file)
  await excludeArtifacts(ctx, at.repo.commonDir, "task")
  const from = join(task.repoRoot, LASTING_ARTIFACTS, asked.artifact)
  await carryReceived(ctx, from, path)
  const lasting = await readLasting(task.repoRoot, asked.artifact)
  const own = lasting.ok && !(await isReceivedAt(ctx, from))
  const title = own ? lasting.data.config.title : asked.artifact
  const label = `${title}${draftOn.page !== undefined ? ` (${draftOn.page})` : ""}`
  const current = await startCurrent(ctx, home, at, draft, made.data.revision)
  return ok({
    artifact: draft,
    scope: "task",
    task: task.slug,
    file,
    path,
    revision: current.revision,
    ...(current.line !== undefined ? { tokens: current.line } : {}),
    draft_on: {
      artifact: draftOn.artifact,
      ...(draftOn.page !== undefined ? { page: draftOn.page } : {}),
    },
    copied,
    fence: `\`\`\`artifact\n${file}\n\`\`\``,
    message:
      AUTHORING_GUIDE +
      `This is a copy of ${label} that remembers it: edit the pages in ${dirname(path)}/ and change only what this task changes. At Review the person can fold the changed pages back into ${draftOn.artifact}. ` +
      `Run \`qualitylayer artifact show ${draft}\` as soon as it renders (\`--page <page>\` for another page): the App lists it under Artifacts. It stays on this machine.`,
  })
}

async function tryProjectCopy(
  ctx: Ctx,
  at: Where,
  input: {
    name: string
    asked: { artifact: string; page: string | undefined }
    several: { pages?: string[] }
    flags: ArtifactFlags
  },
): Promise<Result<unknown> | null> {
  const { name, asked, several, flags } = input
  const lastingSource = await readLasting(at.repo.root, asked.artifact)
  if (lastingSource.ok) return null
  if (await ctx.fs.exists(join(at.repo.root, LASTING_ARTIFACTS, asked.artifact)))
    return lastingSource
  const source = await findArtifact(ctx, projectHome(at.repo), asked.artifact)
  if (source === null) return null
  if (several.pages !== undefined)
    return badArgs("A project artifact copies one page at a time: --on <artifact>/<page>")
  return copyProjectPage(ctx, at, { name, entry: source, page: asked.page, flags })
}

/** A task draft or personal copy starting from a Library artifact or project page. */
export async function draftOnCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const parsed = typeof flags.on === "string" ? parseOnPages(flags.on) : null
  if (parsed === null)
    return badArgs(
      "--on names a Library artifact or project page: --on <artifact>[/<page>[,<page>…]]",
    )
  if (flags.wire === true)
    return badArgs(
      "--on copies a lasting artifact's own pages; a wireframe (--wire) starts from none",
    )
  const asked = { artifact: parsed.artifact, page: parsed.pages[0] }
  const several = parsed.pages.length > 1 ? { pages: parsed.pages } : {}
  const copied = await tryProjectCopy(ctx, at, { name, asked, several, flags })
  if (copied !== null) return copied
  return flags.project === true || at.task === null
    ? copyLastingAsProject(ctx, at, { name, asked, several, flags })
    : draftOnInTask(ctx, { ...at, task: at.task }, { name, asked, several, flags })
}
