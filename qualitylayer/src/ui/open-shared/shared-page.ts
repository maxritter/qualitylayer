// What somebody shared, once it was read: the page as Open shared shows it, and the file a task takes
// along. Whoever has it can go back to Open shared without reading the link or asking its password again.

import {
  SHARED_DESIGN_FILE,
  SHARED_PLAN_FILE,
} from "../../core/interaction-docs/attachment-rules.ts"
import { linkText } from "../../core/share/link.ts"
import type { SharePreview } from "../../core/share/types.ts"
import type { OpenSharedApi, SharedSource } from "./use-reading.ts"

export type SharedPage = {
  /** The page whole, under the name a start knows it by. */
  file: File
  preview: SharePreview
  source: SharedSource
}

export const isPlan = ({ ways }: SharePreview): boolean => ways.includes("plan")

/** The page with its file: a link's comes from the server that read it, a chosen file is it already. */
export async function sharedPage(
  api: Pick<OpenSharedApi, "pageFile">,
  preview: SharePreview,
  source: SharedSource,
): Promise<SharedPage> {
  const name = isPlan(preview) ? SHARED_PLAN_FILE : SHARED_DESIGN_FILE
  const file =
    "file" in source
      ? new File([source.file], name, { type: "text/html" })
      : await api.pageFile(preview.ticket, name)
  return { file, preview, source }
}

/** What stands in the link field of Open shared for it. */
export const sourceText = (source: SharedSource): string =>
  "link" in source ? linkText(source.link, source.password) : ""
