// A person's own change of a page, as the App sends it: the texts it can name, one change, Undo, Redo. The
// answer brings the page as the frame gets it, so the App knows its own save from anyone else's.

import { applyPageEdit, type PageEditState, readPageEdit } from "../core/artifact/page-edit.ts"
import { byHand } from "../core/stop/hand-edit.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { artifactPage, workspaceHome } from "./artifacts-locate.ts"
import { resolveWritableHome } from "./artifacts-workspace.ts"

type Where = { scope: "task" | "project"; id: string; file: string }

/** The edit's state, with the page as it is served now after a change. */
export type PageEditReply = PageEditState & { html?: string }

export async function pageEditState(ctx: Ctx, where: Where): Promise<Result<PageEditReply>> {
  const home = await workspaceHome(ctx, where.scope, where.id, where.file)
  return home.ok ? readPageEdit({ ctx, home: home.data, file: where.file }) : home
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
  return page.ok ? ok({ ...state.data, html: page.data.html }) : page
}
