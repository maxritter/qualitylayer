import type { Artifact, ArtifactPageInfo } from "../../core/artifact/format.ts"
import { stateName } from "../../core/artifact/states.ts"
import { artifactExportInput, preparePages } from "../../core/export/prepare.ts"
import type { Api } from "../api.ts"
import type { SharePlace } from "../api-share.ts"
import { type ExportScope, ShareCard, type ShareCardProps } from "./ShareCard.tsx"

/** The state a page opens in; showing that one is showing the page itself. */
const firstState = (html: string | null) =>
  stateName(/\sdata-ql-state\s*=\s*["']([^"']*)["']/i.exec(html ?? "")?.[1])

type Shown = { section: string | undefined; state: string | undefined; html: string | null }

/** Only a section or another state of the page is on the screen. */
const showsPart = ({ section, state, html }: Shown): boolean =>
  section !== undefined || (state !== undefined && state !== firstState(html))

type Source = Shown & {
  artifact: Artifact | null
  title: string
  pages: ArtifactPageInfo[]
  currentFile: string | null
  loadPage: ((file: string) => Promise<string>) | undefined
}

/** The pages an export takes: all of them as they open, or the one on the screen as it is shown. */
async function prepared(source: Source, scope: ExportScope, signal: AbortSignal) {
  const { artifact, title, html, pages, currentFile, section, state, loadPage } = source
  if (!html) throw new Error("The artifact is still loading. Try again in a moment.")
  const width = artifact?.width ?? 1280
  // Only a real multi-page "All" leaves the shown section and state behind.
  if (scope === "all" && pages.length > 1)
    return preparePages(
      pages,
      async (file) => (file === currentFile ? html : await loadPage?.(file)),
      { width },
      signal,
    )
  const shown = {
    file: currentFile ?? artifact?.file ?? "",
    title: pages.find((page) => page.file === currentFile)?.title ?? title,
  }
  const view = { width, ...(section ? { section } : {}), ...(state ? { state } : {}) }
  return preparePages([shown], async () => html, view, signal)
}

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
  openRef,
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
  /** Opens the card from elsewhere. */
  openRef?: ShareCardProps["openRef"]
}) {
  return (
    <ShareCard
      title={title}
      kind="artifact"
      pages={Math.max(1, pages.length)}
      disabled={!html}
      write={api?.exportFile}
      {...(place ? { place } : {})}
      {...(openRef ? { openRef } : {})}
      held={held}
      partial={partial || held || showsPart({ section, state, html })}
      prepare={(format, scope, signal) =>
        prepared(
          { artifact, title, html, pages, currentFile, section, state, loadPage },
          scope,
          signal,
        ).then((ready) => artifactExportInput(title, format, ready))
      }
    />
  )
}
