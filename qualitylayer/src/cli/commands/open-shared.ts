// `open-shared <link|file>`: the App's Open shared, by command. What it holds comes first; where the
// person has a choice, the command says so and writes nothing until it is made.

import type { KnownShare, ShareOver } from "../../core/share/types.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { openShared, previewShared, type ReadShare, readShared } from "../../server/open-shared.ts"
import { afterWrite } from "./artifact-shared.ts"
import { stdinBytes } from "./next.ts"
import { type Asked, bad, placeOf, readAsked, readSource } from "./open-shared-args.ts"
import { describe, openedReply, type Preview, slugOf } from "./open-shared-reply.ts"

/** The copy in this project a new version can be put over: a task that takes it, else an artifact. */
function copyFor({ known, kind }: Preview, project: string, as: "plan" | "page") {
  const here = known.filter((each) => each.project === project)
  const task = here.find((each) => each.kind === "task" && each.replace)
  if (as === "plan") return task
  const artifact = here.find((each) => each.kind === "artifact" && each.why === undefined)
  return (kind === "plan" ? undefined : task) ?? artifact
}

function overCopy(copy: KnownShare): ShareOver {
  if (copy.kind === "artifact")
    return { artifact: copy.file, ...(copy.task ? { task: copy.task } : {}) }
  return copy.page ? { page: copy.page, task: copy.task } : { plan: copy.task }
}

/** What happens to the version that is here. */
function keptWords(copy: KnownShare): string {
  if (copy.kind === "artifact" && copy.earlier === "stays")
    return "puts this one into a folder of its own and leaves the old one where it is, for the name of its folder"
  return `puts this one over it and keeps the old one ${keptIn(copy)}`
}
function keptIn(copy: KnownShare): string {
  if (copy.kind === "artifact" && copy.earlier === "copy") return "whole beside it"
  return copy.kind === "task" && !copy.page ? "beside it in the task" : "in its history"
}

/** The copy of a design a task has, and whether it takes this version. */
function designWords(copy: KnownShare | undefined): string {
  if (copy?.kind !== "artifact" || copy.why === undefined) return ""
  const whose = copy.task
    ? `Task ${slugOf(copy.task)} has an earlier version`
    : `${copy.file} is here`
  return ` ${whose} and does not take this one: ${copy.why}`
}

/** The task of this project the page belongs to, and whether it takes this version. */
function taskWords({ known, kind }: Preview, project: string): string {
  const here = known.filter((each) => each.project === project)
  const task = here.find((each) => each.kind === "task")
  if (task?.kind !== "task") return designWords(here.find((each) => each.kind === "artifact"))
  if (task.replace)
    return ` It is a version of the page of task ${slugOf(task.task)}: --new-version puts it there.`
  return task.why
    ? ` Task ${slugOf(task.task)} ${kind === "plan" ? "shared this plan" : "shared this page"} and does not take it: ${task.why}`
    : ""
}

const nothingYet = (preview: Preview, message: string) =>
  ok({ ...describe(preview), opened: false, message: `Nothing was written yet. ${message}` })

/** The question that is still open, or null when the command says everything. */
function openQuestion(
  { as, version }: Asked,
  preview: Preview,
  copy: KnownShare | undefined,
  project: string,
): Result<unknown> | null {
  if (as === undefined && version !== "new" && preview.ways.length > 1)
    return nothingYet(
      preview,
      `Ask the person: --as plan starts a new task at Plan from it, --as page only keeps the page.${taskWords(preview, project)}`,
    )
  if (version === "new" && copy === undefined)
    return bad(
      `There is no copy of this page here to put a new version over. Leave the option out.${taskWords(preview, project)}`,
    )
  if (version !== undefined || copy === undefined) return null
  const { round, relation, changedHere } = copy
  const same =
    relation === "same" ? `This version is here already` : `Version ${round} is here already`
  const changed = changedHere ? " and was changed here since" : ""
  const owner = copy.kind === "artifact" && copy.task ? ` in task ${slugOf(copy.task)}` : ""
  return nothingYet(
    preview,
    `${same}${owner}${changed}. Ask the person: --new-version ${keptWords(copy)}, --copy makes a separate one.`,
  )
}

async function openRead(ctx: Ctx, asked: Asked, read: ReadShare): Promise<Result<unknown>> {
  const place = await placeOf(ctx, asked.project)
  if (!place.ok) return place
  const preview = await previewShared(ctx, read)
  const { id } = place.data.repo
  const as = asked.as ?? (asked.version === "new" && copyFor(preview, id, "plan") ? "plan" : "page")
  const copy = copyFor(preview, id, as)
  const question = openQuestion(asked, preview, copy, id)
  if (question !== null) return question
  const over = asked.version === "new" && copy ? { over: overCopy(copy) } : {}
  const opened = await openShared(ctx, place.data, read, { as, ...over })
  if (!opened.ok) return opened
  if (opened.data.kind === "artifact")
    await afterWrite(ctx, { repo: place.data.repo, task: null }, place.data.home, opened.data.file)
  return openedReply(opened.data, preview, copy)
}

export async function openSharedCmd(
  ctx: Ctx,
  args: string[],
  readStdin: () => Promise<Uint8Array> = stdinBytes,
): Promise<Result<unknown>> {
  const asked = readAsked(args)
  if (!asked.ok) return asked
  const html = await readSource(ctx, asked.data, readStdin)
  if (!html.ok) return html
  const read = await readShared(html.data)
  return read.ok ? openRead(ctx, asked.data, read.data) : read
}
