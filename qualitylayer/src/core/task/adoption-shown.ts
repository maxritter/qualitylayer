// Whether the person had a page in front of them before they said "build it". Nothing records that they
// looked, and `artifact show` alone only lists a page. What is on record is the agent's own chat: the
// reply of an `artifact open` or `artifact show --open` that brought the page to their screen.
// A chat whose record does not say so proves nothing, and the approval is asked as always.

import type { Ctx } from "../../ctx.ts"
import { stampFolder } from "../artifact/pack.ts"
import type { RepoRef } from "../paths.ts"
import type { CallerSession } from "../run/session-caller.ts"
import { type PlanArtifact, planArtifact } from "./adoption-page.ts"
import type { OriginalSource } from "./adoption-source.ts"
import { answersTo } from "./session-commands.ts"

/** What `artifact open` and `artifact show --open` answer once the page came to the front. */
const OPENED = /Opened the (?:requested|latest) artifact/
const PAGE = /(?:docs|\.qualitylayer)\/artifacts\/[\w./-]+/g
const OPENS = /\bartifact (?:open|show)\b/

/** Whether one output says that this page was opened. */
const opened = (text: string, file: string): boolean =>
  [...text.matchAll(new RegExp(OPENED, "g"))].some(
    ({ index }) => text.slice(0, index).match(PAGE)?.at(-1) === file,
  )

/** When this page was last opened from the chat before `before`; null where it was not by then. */
async function lastOpenedAt(
  ctx: Ctx,
  chat: CallerSession,
  file: string,
  before: number,
): Promise<number | null> {
  const answers = await answersTo(ctx, chat, { asks: OPENS, says: OPENED })
  const times = answers.flatMap(({ at, text }) => (at < before && opened(text, file) ? [at] : []))
  return times.length > 0 ? Math.max(...times) : null
}

/** When the page or a file beside it last changed; never, as far as anyone can say, is later than all. */
async function changedAt(ctx: Ctx, { path, folder }: PlanArtifact): Promise<number> {
  const stamp = folder === undefined ? null : await stampFolder(folder)
  if (stamp !== null) return stamp.ok ? stamp.data.mtimeMs : Number.POSITIVE_INFINITY
  return (await ctx.fs.stat?.(path))?.mtimeMs ?? Number.POSITIVE_INFINITY
}

/** Why words typed at `before` approve no version of this page; null when it is the one they were shown. */
export async function notShown(
  ctx: Ctx,
  repo: RepoRef,
  source: OriginalSource,
  { chat, before }: { chat: CallerSession; before: number },
): Promise<string | null> {
  if (source.kind !== "artifact") return "only an artifact of this project is known to be shown"
  const page = await planArtifact(ctx, repo, source.name)
  if (!page.ok) return page.error.message
  const shown = await lastOpenedAt(ctx, chat, page.data.file, before)
  if (shown === null) return "this chat does not say that the page was opened for them before that"
  return Math.floor(await changedAt(ctx, page.data)) > shown
    ? "the page changed after it was last opened for them"
    : null
}
