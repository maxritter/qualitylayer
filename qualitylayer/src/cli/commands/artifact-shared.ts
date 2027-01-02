// Shared types, usage strings, home/location resolution, and page helpers for `qualitylayer artifact`.

import { basename, join } from "node:path"
import {
  ARTIFACT_NAME,
  artifactMeta,
  LASTING_ARTIFACTS,
  lastingDoc,
} from "../../core/artifact/format.ts"
import { type LastingRead, readLasting } from "../../core/artifact/lasting.ts"
import { changedDraftPages } from "../../core/artifact/lasting-changed.ts"
import { lastingHome } from "../../core/artifact/lasting-home.ts"
import type { WriteTask } from "../../core/artifact/lasting-write.ts"
import {
  type ArtifactFile,
  type ArtifactHome,
  excludeArtifacts,
  findArtifact,
  projectArtifactsRuntime,
} from "../../core/artifact/store.ts"
import { sourceRevision } from "../../core/artifact/workspace.ts"
import { ARTIFACT_SOURCE_MAX_BYTES, ARTIFACT_SOURCE_TOO_LARGE } from "../../core/home-caps.ts"
import { type RepoRef, resolveRepo } from "../../core/paths.ts"
import { isArchived } from "../../core/task/archive.ts"
import { boundSlug, sessionKey } from "../../core/task/binding.ts"
import { loadTask, registerProject, type Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"

export type Where = { repo: RepoRef; task: Task | null }
export type ArtifactFlags = Record<string, string | true>

export const AUTHORING_GUIDE =
  "Read `qualitylayer artifact guide` once per artifact assignment before the first artifact or edit; reuse it across revisions. For a requested audit, read `qualitylayer artifact guide review` once. "

export const ADOPTION_USAGE =
  "artifact adopt <draft> --into <lasting> --if-match <adoption_revision> --target-revision <library_revision> [--project] (records an implemented standalone draft; changes neither source)"

export const WORKSPACE_USAGE =
  ADOPTION_USAGE +
  " · " +
  "artifact inspect <name> [--project] · artifact push <name> --from <html> --if-match <revision|0> · artifact pull <name> --out <html> · artifact copy|rename <name> --to <name> --if-match <revision> · artifact delete <name> [--project] [--task <slug>] [--page <page>] [--if-match <revision>] · artifact retire <name> [--project] [--if-match <revision>] (a superseded artifact leaves the task's Artifacts list and the checks; artifact restore brings it back) · artifact history <name> [--project] · artifact compare <name> [--from v1] [--to v2] · artifact join <name> <older>… · artifact restore <name> [--project | --task <slug>] · artifact restore <name> --revision <v2|id> · artifact metadata <name> [--title <title>] [--purpose <purpose>] --if-match <revision>"

export const TOKENS_USAGE =
  "artifact tokens <name> [--project] [--page <page>] [--refresh --if-match <revision>] (the design tokens that differ from the design file; --refresh rewrites exactly those values in a task or project draft)"

export const REVIEW_USAGE =
  'artifact review <name> [--project] [--page <page>] [--request "<what was asked for>"] · artifact review <name> [--project] [--page <page>] --done --report <file> (a fresh check of a finished design, for you to hand to a fresh subagent; --done records its report)'

export const badArgs = (message: string): Result<never> => err({ code: "bad_args", message })

export const taskHome = (task: Task): ArtifactHome => ({
  scope: "task",
  root: task.repoRoot,
  dir: task.dir,
  runtimeDir: task.runtimeDir,
  provenance: {
    task: { id: `${task.repoId}~${task.slug}`, title: task.title },
    captureSession: true,
  },
})

export const projectHome = (repo: RepoRef): Extract<ArtifactHome, { scope: "project" }> => ({
  scope: "project",
  root: repo.root,
  repoId: repo.id,
  provenance: { captureSession: true },
})

export const writeTaskOf = (task: Task): WriteTask => ({
  slug: task.slug,
  title: task.title,
  dir: task.dir,
  repoRoot: task.repoRoot,
  repoId: task.repoId,
  runtimeDir: task.runtimeDir,
})

export const closedTask = async (ctx: Ctx, task: Task): Promise<boolean> =>
  (await isArchived(ctx, task)) || ["shipped", "abandoned"].includes(task.stage)

/** What a write to an artifact leaves behind: its folder kept out of git, the project known, the App told. */
export async function afterWrite(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  file: string,
): Promise<void> {
  await excludeArtifacts(ctx, at.repo.commonDir, home.scope)
  if (home.scope === "project") await registerProject(ctx, at.repo)
  const runtime = projectArtifactsRuntime(ctx, at.repo.id)
  await ctx.fs.mkdir(runtime)
  await ctx.fs.atomicWrite(
    join(runtime, "shown.json"),
    `${JSON.stringify({ file, at: ctx.clock.now() })}\n`,
  )
}

export async function registeredSource(ctx: Ctx, entry: ArtifactFile) {
  if (((await ctx.fs.stat?.(entry.path))?.size ?? 0) > ARTIFACT_SOURCE_MAX_BYTES)
    return badArgs(ARTIFACT_SOURCE_TOO_LARGE)
  const html = await ctx.fs.readFile(entry.path)
  if (Buffer.byteLength(html) > ARTIFACT_SOURCE_MAX_BYTES) return badArgs(ARTIFACT_SOURCE_TOO_LARGE)
  return ok({
    file: entry.file,
    path: entry.path,
    html,
    revision: sourceRevision(html),
    meta: artifactMeta(html),
  })
}

export async function whereArtifact(ctx: Ctx, project: boolean): Promise<Result<Where>> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  if (project) return ok({ repo: repo.data, task: null })
  const key = sessionKey(ctx.env)
  const explicit = ctx.env.get("QUALITYLAYER_TASK")?.trim()
  const slug = explicit || (key === null ? null : boundSlug(ctx, repo.data.id, key))
  const task = slug ? await loadTask(ctx, repo.data, slug) : null
  if (explicit && task === null)
    return err({ code: "no_task", message: `no task "${explicit}" in this repository` })
  return ok({ repo: repo.data, task })
}

export type Located = { home: ArtifactHome; entry: ArtifactFile; lasting?: LastingRead }

/** The artifact a name points at: the open task's, else the project's; `--project` asks for the project's. */
export async function locateArtifact(
  ctx: Ctx,
  at: Where,
  name: string,
  project: boolean,
): Promise<Result<Located>> {
  const homes = [...(at.task !== null && !project ? [taskHome(at.task)] : []), projectHome(at.repo)]
  // By its path, a lasting artifact is found beside a draft of the same name.
  const named = name.replace(`${LASTING_ARTIFACTS}/`, "")
  for (const home of named === name ? homes : []) {
    const entry = await findArtifact(ctx, home, name)
    if (entry !== null) return ok({ home, entry })
  }
  const base = named.replace(/\.html$/, "")
  const lasting = await readLasting(at.repo.root, base)
  if (lasting.ok) {
    const first = lasting.data.pages[0] as string
    return ok({
      home: lastingHome(projectHome(at.repo), lasting.data),
      lasting: lasting.data,
      entry: {
        name: lasting.data.name,
        file: lastingDoc(lasting.data.name, first),
        path: join(lasting.data.dir, first),
        showMe: false,
        folder: { dir: lasting.data.dir, pages: lasting.data.pages },
      },
    })
  }
  if (
    ARTIFACT_NAME.test(base) &&
    (await ctx.fs.exists(join(at.repo.root, LASTING_ARTIFACTS, base)))
  )
    return lasting
  return err({
    code: "bad_args",
    message: `no artifact "${name}" ${at.task !== null && !project ? `in ${at.task.slug} or ` : ""}in docs/artifacts; make one with qualitylayer artifact new ${name}`,
  })
}

/** Which artifact a name was taken for, where a draft and a lasting one bear it; null where only one does. */
async function lastingTwin(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<string | null> {
  const base = name.replace(/\.html$/, "")
  const other = `${LASTING_ARTIFACTS}/${base}`
  if (!ARTIFACT_NAME.test(base) || !(await ctx.fs.exists(join(at.repo.root, other)))) return null
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  return !found.ok || found.data.lasting !== undefined
    ? null
    : `Here "${base}" is the draft ${found.data.entry.file}. The lasting artifact of the same name is ${other}: use that path as its name.`
}

/** One name for a draft and a lasting artifact takes the draft: the reply says so, a refusal too. */
export async function withTwinNamed(
  ctx: Ctx,
  at: Where,
  { name, flags }: { name: string | undefined; flags: ArtifactFlags },
  reply: Result<unknown>,
): Promise<Result<unknown>> {
  const twin = name === undefined ? null : await lastingTwin(ctx, at, name, flags)
  if (twin === null) return reply
  if (!reply.ok)
    return {
      ...reply,
      error: { ...reply.error, message: `${reply.error.message.replace(/\.$/, "")}. ${twin}` },
    }
  const { data, terminalText } = reply
  if (data === null || typeof data !== "object" || Array.isArray(data)) return reply
  const { note } = data as { note?: unknown }
  return {
    ...reply,
    data: { ...data, note: typeof note === "string" ? `${note} ${twin}` : twin },
    ...(terminalText === undefined ? {} : { terminalText: `${terminalText}\n${twin}` }),
  }
}

/** `--page` on a folder artifact: the entry for that page; the artifact's own entry without the flag. */
export function pageOf(entry: ArtifactFile, page: string | true | undefined): Result<ArtifactFile> {
  if (page === undefined) return ok(entry)
  if (page === true) return badArgs("--page names a page of the artifact: --page <page>")
  if (entry.folder === undefined)
    return badArgs(`${entry.name} is one page; --page is for an artifact that is a folder`)
  const file = page.endsWith(".html") ? page : `${page}.html`
  if (!entry.folder.pages.includes(file))
    return badArgs(`${entry.name} has no page ${file} (it has ${entry.folder.pages.join(", ")})`)
  return ok({
    ...entry,
    file: `${entry.file.slice(0, entry.file.lastIndexOf("/"))}/${file}`,
    path: join(entry.folder.dir, file),
  })
}

function collectPages(entry: ArtifactFile, names: readonly string[]): ArtifactFile[] {
  const out: ArtifactFile[] = []
  for (const name of names) {
    const file = pageOf(entry, name)
    if (file.ok) out.push(file.data)
  }
  return out
}

async function changedTaskPages(task: Task, entry: ArtifactFile): Promise<ArtifactFile[] | null> {
  const names = await changedDraftPages(writeTaskOf(task), entry.name)
  return names === null ? null : collectPages(entry, names)
}

/**
 * What `artifact check` checks: the page `--page` names; without it every page a task's draft changed
 * against the lasting artifact it began from, every page of a non-lasting folder artifact, else the entry page.
 */
export async function pagesToCheck(
  at: Where,
  found: Located,
  page: string | true | undefined,
): Promise<Result<ArtifactFile[]>> {
  const one = pageOf(found.entry, page)
  if (!one.ok) return one
  if (page !== undefined || found.entry.folder === undefined) return ok([one.data])
  if (at.task !== null && found.home.scope === "task") {
    const changed = await changedTaskPages(at.task, found.entry)
    if (changed !== null) return ok(changed.length > 0 ? changed : [one.data])
  }
  if (found.lasting !== undefined) return ok([one.data])
  const all = collectPages(found.entry, found.entry.folder.pages)
  return ok(all.length > 0 ? all : [one.data])
}

/** The page file a check-style result names: a registered artifact's page in its source folder, else the entry's own file. */
export function checkedFile(lasting: LastingRead | undefined, entry: ArtifactFile): string {
  return lasting === undefined ? entry.file : `${lasting.folder}/${basename(entry.path)}`
}
