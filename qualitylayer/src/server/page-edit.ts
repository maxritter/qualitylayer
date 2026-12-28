// A person's own change of a page, as the App sends it: the texts it can name, one change, Undo, Redo. The
// answer brings the page as the frame gets it, so the App knows its own save from anyone else's.

import { applyPageEdit, type PageEditState, readPageEdit } from "../core/artifact/page-edit.ts"
import { byHand } from "../core/stop/hand-edit.ts"
import { shownVersion } from "../core/stop/page-stamp.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { artifactPage, workspaceHome } from "./artifacts-locate.ts"
import { resolveWritableHome } from "./artifacts-workspace.ts"

type Where = { scope: "task" | "project"; id: string; file: string }

/**
 * The edit's state, with the page as it is served now after a change. `from`: the version of a stop's
 * page that differs from it by this change alone; null when somebody else wrote on it too.
 */
export type PageEditReply = PageEditState & { html?: string; from?: string | null }

export async function pageEditState(
  ctx: Ctx,
  where: Where,
  session?: string | null,
): Promise<Result<PageEditReply>> {
  const home = await workspaceHome(ctx, where.scope, where.id, where.file)
  return home.ok ? readPageEdit({ ctx, home: home.data, file: where.file }, session) : home
}

export async function editPage(
  ctx: Ctx,
  where: Where,
  op: Record<string, unknown>,
): Promise<Result<PageEditReply>> {
  const { scope, id, file } = where
  const home = await resolveWritableHome(ctx, scope, id, file)
  if (!home.ok) return home
  const state = await byHand(ctx, home.data, file, () =>
    applyPageEdit({ ctx, home: home.data, file }, op),
  )
  if (!state.ok || op.kind === "told") return state
  const page = await artifactPage(ctx, scope, id, file)
  if (!page.ok) return page
  const { made, ...reply } = state.data
  const { html } = page.data
  const served = shownVersion(html)
  if (served === undefined) return ok({ ...reply, html })
  // The page may have been written again since: then it holds more than this change.
  return ok({ ...reply, html, from: made?.to === served ? made.from : null })
}
