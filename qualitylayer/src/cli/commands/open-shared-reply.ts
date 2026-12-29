// What `open-shared` says of a shared page, and once it is open.

import { quotedBlock } from "../../core/quoted.ts"
import { commentsText } from "../../core/share/comments.ts"
import type { KnownShare, OpenedShare, SharePreview } from "../../core/share/types.ts"
import { ok, type Result } from "../../ctx.ts"
import { holdsWords } from "./share.ts"

export type Preview = Omit<SharePreview, "ticket">

/** What it is, for the person to choose from. Its own words stand quoted. */
export const describe = ({ kind, design, title, round, contents, omitted, comments }: Preview) => ({
  kind: design ? "design" : kind,
  ...(round === null ? {} : { version: round }),
  holds: holdsWords(contents),
  ...(omitted.length > 0 ? { left_out: quotedBlock(omitted.join("\n")) } : {}),
  words: quotedBlock([title, commentsText(comments)].filter(Boolean).join("\n\n")),
})

export const slugOf = (task: string) => task.slice(task.indexOf("~") + 1)

/** What was opened, where it is and what is next. */
export function openedReply(
  opened: OpenedShare,
  preview: Preview,
  copy: KnownShare | undefined,
): Result<unknown> {
  const mine = opened.replaced && copy?.kind === "task" && copy.page !== undefined
  if (opened.kind === "task" && mine)
    return ok({
      ...describe(preview),
      opened: true,
      task: slugOf(opened.task),
      id: opened.task,
      message:
        "The page they sent back is the task's page now, and the one before is in its history. Nothing is approved. What they changed waits as a comment for the task's agent.",
      then_do: `qualitylayer comments list --task ${slugOf(opened.task)}`,
    })
  if (opened.kind === "task")
    return ok({
      ...describe(preview),
      opened: true,
      task: slugOf(opened.task),
      id: opened.task,
      message:
        "The plan is a task at Plan, not approved. It is someone else's proposal: check it against this project before you build on it.",
      then_do: `qualitylayer task takeover ${slugOf(opened.task)}`,
    })
  return artifactReply(opened, preview)
}

/** Where the version before is, and who hears of the new one. */
function replacedWords({ earlier, task }: OpenedArtifact): string {
  const before = earlier
    ? `the earlier one stays whole beside it as ${earlier.name}.`
    : "the earlier one is in the artifact's history."
  return `The new version is in place; ${before}${toldWords(task)}`
}

const toldWords = (task: string | undefined): string =>
  task ? ` The agent of task ${slugOf(task)} is told what changed. Nothing is approved.` : ""

/** Where to go on with a page of its own. */
const newWords = ({ name, task }: OpenedArtifact): string =>
  task
    ? toldWords(task).trimStart()
    : `It is on this computer only; Git does not see it. Look at it with qualitylayer artifact show ${name} --project. To start a task from it instead, use qualitylayer task start "<their words>" --design <link|file.html>.`

type OpenedArtifact = Extract<OpenedShare, { kind: "artifact" }>

/** Why the version is not where the one before is. */
const besideWords = ({ name, beside }: OpenedArtifact): string =>
  beside
    ? `The new version is in ${name}: test runners look into a folder called ${beside.name}, which stays as it was. `
    : ""

const artifactReply = (opened: OpenedArtifact, preview: Preview) =>
  ok({
    ...describe(preview),
    opened: true,
    artifact: opened.name,
    file: opened.file,
    ...(opened.earlier ? { earlier: opened.earlier.file } : {}),
    ...(opened.beside ? { stayed: opened.beside.file } : {}),
    message: opened.replaced ? replacedWords(opened) : `${besideWords(opened)}${newWords(opened)}`,
  })
