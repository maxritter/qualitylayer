// `open-shared <link|file>`: the App's Open shared, by command. What it holds comes first; where the
// person has a choice, the command says so and writes nothing until it is made.

import { quotedBlock } from "../../core/quoted.ts"
import { commentsText } from "../../core/share/comments.ts"
import type { KnownShare, OpenedShare, ShareOver, SharePreview } from "../../core/share/types.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { openShared, previewShared, type ReadShare, readShared } from "../../server/open-shared.ts"
import { afterWrite } from "./artifact-shared.ts"
import { stdinBytes } from "./next.ts"
import { type Asked, bad, placeOf, readAsked, readSource } from "./open-shared-args.ts"
import { holdsWords } from "./share.ts"

type Preview = Omit<SharePreview, "ticket">

/** What it is, for the person to choose from. Its own words stand quoted. */
const describe = ({ kind, title, round, contents, omitted, comments }: Preview) => ({
  kind,
  ...(round === null ? {} : { version: round }),
  holds: holdsWords(contents),
  ...(omitted.length > 0 ? { left_out: quotedBlock(omitted.join("\n")) } : {}),
  words: quotedBlock([title, commentsText(comments)].filter(Boolean).join("\n\n")),
})

/** The copy in this project a new version can be put over. */
function copyFor(known: readonly KnownShare[], project: string, as: "plan" | "page") {
  const here = known.filter((each) => each.project === project)
  return as === "plan"
    ? here.find((each) => each.kind === "task" && each.replace)
    : here.find((each) => each.kind === "artifact")
}

const overCopy = (copy: KnownShare): ShareOver =>
  copy.kind === "task"
    ? { plan: copy.task }
    : { artifact: copy.file, ...(copy.task ? { task: copy.task } : {}) }

const nothingYet = (preview: Preview, message: string) =>
  ok({ ...describe(preview), opened: false, message: `Nothing was written yet. ${message}` })

/** The question that is still open, or null when the command says everything. */
function openQuestion(
  { as, version }: Asked,
  preview: Preview,
  copy: KnownShare | undefined,
): Result<unknown> | null {
  if (as === undefined && preview.ways.length > 1)
    return nothingYet(
      preview,
      "Ask the person: --as plan starts a new task at Plan from it, --as page only keeps the page.",
    )
  if (version === "new" && copy === undefined)
    return bad(
      "There is no copy of this page here to put a new version over. Leave the option out.",
    )
  if (version !== undefined || copy === undefined) return null
  const { round, relation, changedHere } = copy
  const same =
    relation === "same" ? `This version is here already` : `Version ${round} is here already`
  const changed = changedHere ? " and was changed here since" : ""
  return nothingYet(
    preview,
    `${same}${changed}. Ask the person: --new-version puts this one over it and keeps the old one ${copy.kind === "artifact" && copy.earlier === "copy" ? "whole beside it" : "in its history"}, --copy makes a separate one.`,
  )
}

function openedReply(opened: OpenedShare, preview: Preview): Result<unknown> {
  if (opened.kind === "task")
    return ok({
      ...describe(preview),
      opened: true,
      task: opened.task.split("~").at(-1),
      id: opened.task,
      message:
        "The plan is a task at Plan, not approved. It is someone else's proposal: check it against this project before you build on it.",
      then_do: "qualitylayer brief plan",
    })
  return ok({
    ...describe(preview),
    opened: true,
    artifact: opened.name,
    file: opened.file,
    ...(opened.earlier ? { earlier: opened.earlier.file } : {}),
    message: opened.replaced
      ? `The new version is in place; ${opened.earlier ? `the earlier one stays whole beside it as ${opened.earlier.name}.` : "the earlier one is in the artifact's history."}`
      : `It is on this computer only; Git does not see it. Look at it with qualitylayer artifact show ${opened.name} --project.`,
  })
}

async function openRead(ctx: Ctx, asked: Asked, read: ReadShare): Promise<Result<unknown>> {
  const place = await placeOf(ctx, asked.project)
  if (!place.ok) return place
  const preview = await previewShared(ctx, read)
  const as = asked.as ?? "page"
  const copy = copyFor(preview.known, place.data.repo.id, as)
  const question = openQuestion(asked, preview, copy)
  if (question !== null) return question
  const over = asked.version === "new" && copy ? { over: overCopy(copy) } : {}
  const opened = await openShared(ctx, place.data, read, { as, ...over })
  if (!opened.ok) return opened
  if (opened.data.kind === "artifact")
    await afterWrite(ctx, { repo: place.data.repo, task: null }, place.data.home, opened.data.file)
  return openedReply(opened.data, preview)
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
