// The server's side of Edit on a page: what can change there, and one change at a time.

import type { PageEditState } from "../../../core/artifact/page-edit.ts"
import type { InlineRun } from "../../../core/artifact/page-text.ts"
import type { PageStyle } from "../../../core/artifact/source-style.ts"
import type { ArtifactWhere } from "../../api.ts"
import { call } from "../../http.ts"

export type PageEditReply = PageEditState & {
  /** The page as it is served after the change: the App's own save, never someone else's. */
  html?: string
}

export type PageEditOp =
  | { kind: "text"; unit: string; was: string; runs: InlineRun[] }
  | { kind: "style"; unit: string; was: string; property: PageStyle; value: string }
  | { kind: "undo" | "redo" }
  | { kind: "told"; revision: string }

const address = ({ scope, id }: ArtifactWhere, file: string) =>
  `/api/${scope === "task" ? "tasks" : "projects"}/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(file)}/edit`

export const readPageEdit = (where: ArtifactWhere, file: string) =>
  call<PageEditReply>(address(where, file))

export const changePage = (where: ArtifactWhere, file: string, op: PageEditOp) =>
  call<PageEditReply>(address(where, file), { method: "POST", body: JSON.stringify(op) })
