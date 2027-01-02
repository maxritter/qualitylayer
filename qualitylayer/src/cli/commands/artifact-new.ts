// `qualitylayer artifact new`.

import { writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { templateText } from "#workflow"
import { createFolderArtifact } from "../../core/artifact/folder-new.ts"
import { wireframePage } from "../../core/artifact/format.ts"
import {
  type ArtifactHome,
  artifactFolder,
  createArtifact,
  excludeArtifacts,
} from "../../core/artifact/store.ts"
import { taskTokens } from "../../core/artifact/tokens.ts"
import { failure, keepArtifactStart } from "../../core/artifact/workspace.ts"
import { withWorkspace } from "../../core/artifact/workspace-lock.ts"
import { stopPageOfFile } from "../../core/stop/names.ts"
import { reservedPages } from "../../core/stop/stops.ts"
import { isTerminal, listTasks, registerProject } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { workflowUnavailable } from "../../workflow/errors.ts"
import { draftOnCmd } from "./artifact-draft.ts"
import {
  type ArtifactFlags,
  AUTHORING_GUIDE,
  badArgs,
  closedTask,
  projectHome,
  taskHome,
  type Where,
} from "./artifact-shared.ts"
import { follow, followedBy } from "./artifact-versions.ts"

/** Why a draft asked for without `--project` became a project draft: this session is bound to no
 * task. Open tasks are not guessed; the agent names one with `--task`. */
async function unboundDraftNote(ctx: Ctx, at: Where, base: string, file: string): Promise<string> {
  const open = (await listTasks(ctx, at.repo))
    .filter(({ stage }) => !isTerminal(stage))
    .map(({ slug }) => slug)
  const shown = open.slice(0, 3).join(", ") + (open.length > 3 ? ", …" : "")
  const which =
    open.length === 0
      ? ""
      : ` Open task${open.length === 1 ? "" : "s"} in this repository: ${shown}.`
  return (
    `This session is bound to no task, so this is a project draft in ${file}.${which} ` +
    `To draft for a task, run \`qualitylayer artifact new ${base} --task <slug>\`; pass --project to make a project draft on purpose. `
  )
}

function newArtifactMessage(
  base: string,
  path: string,
  folder: boolean,
  wire: boolean,
  lead: string,
): string {
  if (folder) {
    return (
      lead +
      `This artifact is a folder: start in ${path}. Its pages are the .html files at the top of ${dirname(path)}/ (index.html first); scripts (JSX allowed, React is provided), styles, fonts and pictures sit beside them, and nothing loads from the network. ` +
      `Run \`qualitylayer artifact show ${base}\` as soon as it renders (\`--page <page>\` for another page): the App lists it under Artifacts. It stays on this machine.`
    )
  }
  if (wire) {
    return (
      lead +
      `This is a wireframe: grey boxes and real labels in ${path}. ` +
      "Use it only to answer an unresolved placement question; what the person approves shows the real product's look. " +
      `Run \`qualitylayer artifact show ${base}\` as soon as it renders: the App lists it under Artifacts. It stays on this machine.`
    )
  }
  return (
    lead +
    `Draw it in ${path}: one self-contained page (inline CSS and JS, data: images, no network), in the project's own design system. ` +
    `Run \`qualitylayer artifact show ${base}\` as soon as it renders: the App lists it under Artifacts. It stays on this machine.`
  )
}

/** Whether this is the page the person reads at one of the task's stops. */
const isStopPage = async (ctx: Ctx, home: ArtifactHome, name: string): Promise<boolean> =>
  home.scope === "task" && (await reservedPages(ctx, home)).has(stopPageOfFile(name) ?? "")

/** A stop's page: the task's one text says what belongs on it, and the App shows it at the stop. */
const stopPageMessage = (name: string, folder: boolean): string =>
  `Draw it there, over the start it holds: ${folder ? "scripts, styles, fonts and pictures sit beside it, and nothing loads from the network" : "one self-contained page (inline CSS and JS, data: images)"}. \`qualitylayer artifact check ${name} --render\` shows it.`

async function resolveNewTemplate(
  ctx: Ctx,
  home: ArtifactHome,
  name: string,
  flags: ArtifactFlags,
  stopPage: boolean,
): Promise<Result<{ template: string; folder: boolean; wire: boolean }>> {
  const wire = flags.wire === true
  const folder = flags.folder === true
  if (folder && wire)
    return badArgs("--folder starts a multi-file artifact; a wireframe (--wire) is one page")
  const wireframe = templateText("wireframe")
  if (wire && wireframe === undefined)
    return workflowUnavailable(
      "the wireframe template is missing from this workflow; run qualitylayer update",
    )
  // A page and a folder of one name would hide each other: the name is taken either way.
  const taken = join(artifactFolder(home), name.replace(/\.html$/, ""))
  if (!folder && (await ctx.fs.exists(taken))) {
    const rel = taken.slice(home.scope === "task" ? home.dir.length + 1 : home.root.length + 1)
    return badArgs(
      `${rel} already exists as a folder: change it, then run qualitylayer artifact show ${name.replace(/\.html$/, "")}`,
    )
  }
  const raw = wire
    ? wireframePage(wireframe ?? "", name.replace(/\.html$/, "").endsWith("-options"))
    : (templateText(stopPage ? "page" : "artifact") ?? "")
  const template = folder
    ? raw.replace(
        "Self-contained: inline CSS and JS, data: images and fonts, nothing from the network.",
        "Local assets: scripts, styles, fonts and images sit beside the page; nothing loads from the network.",
      )
    : raw
  return ok({ template, folder, wire })
}

export async function newCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  if (flags.on !== undefined) return draftOnCmd(ctx, at, name, flags)
  const home = flags.project === true || at.task === null ? projectHome(at.repo) : taskHome(at.task)
  if (home.scope === "task" && at.task !== null && (await closedTask(ctx, at.task)))
    return badArgs("This task is closed; its artifacts are read-only")
  const stopPage = await isStopPage(ctx, home, name)
  const resolved = await resolveNewTemplate(ctx, home, name, flags, stopPage)
  if (!resolved.ok) return resolved
  return createNewArtifact(ctx, at, home, { name, flags, stopPage, ...resolved.data })
}

type NewInput = {
  name: string
  flags: ArtifactFlags
  stopPage: boolean
  template: string
  folder: boolean
  wire: boolean
}

/** The files of a new artifact, its start kept, and the one it follows noted: in one go, under the lock. */
async function writeNewArtifact(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  input: NewInput & { purpose: string; tokens: Awaited<ReturnType<typeof taskTokens>> },
) {
  const { name, flags, template, folder, purpose, tokens } = input
  const older = await followedBy(ctx, at, home, flags)
  if (!older.ok) return older
  const made = await (folder ? createFolderArtifact : createArtifact)(
    ctx,
    home,
    name,
    template,
    purpose,
    tokens,
  )
  if (!made.ok) return made
  for (const font of tokens?.fontFiles ?? [])
    await writeFile(join(dirname(made.data.path), font.name), font.bytes, { flag: "wx" })
  const initial = await keepArtifactStart(ctx, home, made.data.file)
  if (!initial.ok) return initial
  const place = folder ? dirname(made.data.path) : made.data.path
  const following = await follow(ctx, home, { file: made.data.file, made: place }, older.data)
  if (!following.ok) return following
  return ok({ ...made.data, revision: initial.data.revision })
}

async function createNewArtifact(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  input: NewInput,
): Promise<Result<unknown>> {
  const { flags, stopPage, folder, wire } = input
  const given = typeof flags.purpose === "string" ? flags.purpose.trim() : ""
  const purpose = given === "" && stopPage ? (at.task?.title ?? "") : given
  // A wireframe is structure only: the product's colours and fonts wait for the finished artifact.
  const tokens = wire
    ? null
    : await taskTokens(ctx, at.repo.root, at.task, { fontMode: folder ? "files" : "inline" })
  const made = await withWorkspace(ctx, home, () =>
    writeNewArtifact(ctx, at, home, { ...input, purpose, tokens }),
  ).catch(failure)
  if (!made.ok) return made
  await excludeArtifacts(ctx, at.repo.commonDir, home.scope)
  const { name: base, file, path } = made.data
  if (stopPage) return ok({ artifact: base, path, message: stopPageMessage(base, folder) })
  const about = {
    artifact: base,
    scope: home.scope,
    file,
    path,
    revision: made.data.revision,
    ...(wire ? { wireframe: true } : {}),
    ...(folder ? { folder: true } : {}),
  }
  const message = (lead: string) => newArtifactMessage(base, path, folder, wire, lead)
  // Inside a task its one text says how to draw; the guide is for work on an artifact alone.
  if (home.scope === "task")
    return ok({
      ...about,
      task: at.task?.slug,
      ...(wire ? {} : { fence: `\`\`\`artifact\n${file}\n\`\`\`` }),
      message: message(""),
    })
  await registerProject(ctx, at.repo)
  const unbound = flags.project === true ? "" : await unboundDraftNote(ctx, at, base, file)
  return ok({ ...about, message: message(`${AUTHORING_GUIDE}${unbound}`) })
}
