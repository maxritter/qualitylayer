import type { Artifact, ArtifactPageInfo } from "../../core/artifact/format.ts"
import type { Api } from "../api.ts"
import { ExportCard } from "./ExportCard.tsx"
import { exportName, exportRevision } from "./filename.ts"

type ExportedPage = {
  title: string
  html: string
  width: number
  section?: string
  state?: string
  file?: string
}

/** Reads each selected page in turn, so a cancelled export stops before the next one. */
async function preparePages(
  selected: readonly Pick<ArtifactPageInfo, "file" | "title">[],
  sourceOf: (file: string) => Promise<string | undefined>,
  view: Omit<ExportedPage, "title" | "html" | "file">,
  signal: AbortSignal,
): Promise<ExportedPage[]> {
  const prepared: ExportedPage[] = []
  for (const page of selected) {
    if (signal.aborted) throw new DOMException("Export cancelled", "AbortError")
    const html = await sourceOf(page.file)
    if (!html) throw new Error(`Could not include “${page.title}”. Open the page and try again.`)
    const file = /[\w.-]{1,160}\.html?$/i.exec(page.file)?.[0]
    prepared.push({ title: page.title, html, ...(file ? { file } : {}), ...view })
  }
  return prepared
}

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
        return {
          format,
          title,
          name: exportName(title),
          pages: prepared,
          revision: await exportRevision(JSON.stringify(prepared)),
        }
      }}
    />
  )
}
