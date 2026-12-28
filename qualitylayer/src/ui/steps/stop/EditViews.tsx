// What stands beside a stop's page: its source and history, and its variations, with the page as the
// parts of the artifact viewer take it.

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

/** What is open beside the page. */
export type Beside = "compare" | "source" | "variations"

export function EditViews({
  html,
  manager,
  host,
  title,
  beside,
  onClose,
  onCount,
}: {
  html: string | undefined
  manager: ArtifactManager | null
  host: ArtifactHostValue
  title: string
  beside: Beside | null
  onClose: () => void
  onCount: (count: number) => void
}) {
  if (manager === null) return null
  return (
    <>
      <StopSource open={beside === "source"} manager={manager} title={title} onClose={onClose} />
      {beside === "variations" && html !== undefined ? (
        <StopVariations
          manager={manager}
          html={html}
          theme={host.theme ?? "light"}
          ask={askForVersion(host.ask, manager.file, title, html)}
          onCount={onCount}
          onClose={onClose}
        />
      ) : null}
    </>
  )
}
