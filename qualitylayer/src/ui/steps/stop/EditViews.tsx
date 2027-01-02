// What stands beside a stop's page, its variations, with the page as the
// parts of the artifact viewer take it.

import { type RefObject, useMemo } from "react"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"
import type { ArtifactManager } from "../../artifact/artifact-manager.ts"
import { askForVersion } from "./ask-version.ts"
import type { DrawnPageHandle } from "./DrawnPage.tsx"
import type { StopPageProps } from "./StopPage.tsx"
import { StopVariations } from "./StopVariations.tsx"

/** The page as the parts of the artifact viewer take it: its source and variations. */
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
export type Beside = "compare" | "variations"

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
  if (beside !== "variations" || html === undefined) return null
  return (
    <StopVariations
      manager={manager}
      html={html}
      theme={host.theme ?? "light"}
      ask={askForVersion(host.ask, manager.file, title, html)}
      onCount={onCount}
      onClose={onClose}
    />
  )
}
