// What Edit on a stop's page opens beside it: its source and history, and its variations, with the page as
// the parts of the artifact viewer take it.

import { type RefObject, useMemo } from "react"
import type { ArtifactManager } from "../../artifact/ArtifactManage.tsx"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"
import { askForVersion } from "./ask-version.ts"
import type { DrawnPageHandle } from "./DrawnPage.tsx"
import type { StopPageProps } from "./StopPage.tsx"
import { StopSource, StopVariations } from "./StopSource.tsx"

/** The page as the parts of the artifact viewer take it: its source, versions and variations. */
export function usePageManager(
  { task, api, reload }: Pick<StopPageProps, "task" | "api" | "reload">,
  file: string | null,
  handle: RefObject<DrawnPageHandle | null>,
): ArtifactManager | null {
  return useMemo(
    () =>
      api === undefined || file === null
        ? null
        : {
            api,
            where: { scope: "task", id: task.id },
            file,
            readOnly: false,
            // The person's own save shows at once, whatever they were reading.
            onChanged: () => {
              handle.current?.refresh()
              reload?.()
            },
          },
    [api, task.id, file, handle, reload],
  )
}

/** Source and history, and the variations, of a page that is being edited. */
export function EditViews({
  drawn,
  manager,
  host,
  title,
  sourcing,
  onSourced,
  onCount,
}: {
  drawn: DrawnPageHandle | null
  manager: ArtifactManager | null
  host: ArtifactHostValue
  title: string
  sourcing: boolean
  onSourced: () => void
  onCount: (count: number) => void
}) {
  const editor = drawn?.editor
  if (manager === null || !editor?.on) return null
  return (
    <>
      <StopSource open={sourcing} manager={manager} title={title} onClose={onSourced} />
      {editor.view === "variations" && drawn?.html !== undefined ? (
        <StopVariations
          manager={manager}
          html={drawn.html}
          theme={host.theme ?? "light"}
          ask={askForVersion(host.ask, manager.file, title, drawn.html)}
          onCount={onCount}
          onClose={() => editor.setView("page")}
        />
      ) : null}
    </>
  )
}
