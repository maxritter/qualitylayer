import type { Artifact, ArtifactPageInfo } from "../../core/artifact/format.ts"
import { artifactExportInput, preparePages } from "../../core/export/prepare.ts"
import type { Api } from "../api.ts"
import { ExportCard } from "./ExportCard.tsx"

export function ArtifactExport({
  api,
  artifact,
  title,
  html,
  pages,
  currentFile,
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
  section?: string
  state?: string
  loadPage?: (file: string) => Promise<string>
}) {
  const shownPage = {
    file: currentFile ?? artifact?.file ?? "",
    title: pages.find((page) => page.file === currentFile)?.title ?? title,
  }
  return (
    <ExportCard
      title={title}
      kind="artifact"
      pages={Math.max(1, pages.length)}
      disabled={!html}
      write={api?.exportFile}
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
