import type { Artifact, ArtifactPageInfo } from "../../core/artifact/format.ts"
import { stateName } from "../../core/artifact/states.ts"
import { artifactExportInput, preparePages } from "../../core/export/prepare.ts"
import type { Api } from "../api.ts"
import type { SharePlace } from "../api-share.ts"
import { ShareCard } from "./ShareCard.tsx"

/** The state a page opens in; showing that one is showing the page itself. */
const firstState = (html: string | null) =>
  stateName(/\sdata-ql-state\s*=\s*["']([^"']*)["']/i.exec(html ?? "")?.[1])

/** Share for a drawn page: an artifact, a design or a stop's page. */
export function ArtifactExport({
  api,
  artifact,
  title,
  html,
  pages,
  currentFile,
  place,
  partial = false,
  held = false,
  section,
  state,
  loadPage,
}: {
  api?: Pick<Api, "exportFile">
  artifact: Artifact | null
  title: string
  html: string | null
  pages: ArtifactPageInfo[]
  currentFile: string | null
  /** Where the page is, for a link and a file that opens again; none for one the App only shows. */
  place?: SharePlace
  /** A variation is on the screen instead of the page itself. */
  partial?: boolean
  /** The version on the screen is held while a newer one waits. */
  held?: boolean
  section?: string
  state?: string
  loadPage?: (file: string) => Promise<string>
}) {
  const shownPage = {
    file: currentFile ?? artifact?.file ?? "",
    title: pages.find((page) => page.file === currentFile)?.title ?? title,
  }
  return (
    <ShareCard
      title={title}
      kind="artifact"
      pages={Math.max(1, pages.length)}
      disabled={!html}
      write={api?.exportFile}
      {...(place ? { place } : {})}
      held={held}
      partial={
        partial ||
        held ||
        section !== undefined ||
        (state !== undefined && state !== firstState(html))
      }
      prepare={async (format, scope, signal) => {
        if (!html) throw new Error("The artifact is still loading. Try again in a moment.")
        const width = artifact?.width ?? 1280
        // Only a real multi-page "All" leaves the shown section and state behind.
        const whole = scope === "all" && pages.length > 1
        const prepared = whole
          ? await preparePages(
              pages,
              async (file) => (file === currentFile ? html : await loadPage?.(file)),
              { width },
              signal,
            )
          : await preparePages(
              [shownPage],
              async () => html,
              { width, ...(section ? { section } : {}), ...(state ? { state } : {}) },
              signal,
            )
        return artifactExportInput(title, format, prepared)
      }}
    />
  )
}
