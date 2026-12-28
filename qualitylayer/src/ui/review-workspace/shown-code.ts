// From a drawn page to its code and back. A part of the page names a changed file (`data-ql-code`): a
// click on it opens Code there, and that file's header in Code leads back to the part. The page on
// screen says here which files of the change it names; for any other file there is no way back to offer.

import { useCallback, useEffect, useMemo, useRef } from "react"
import type { ArtifactCodePlace } from "../artifact/ArtifactPageFrame.tsx"
import { sharedValue } from "../hooks.ts"
import type { ShownAt } from "./FileHeader.tsx"
import { filesIn } from "./freshness.ts"
import { openReviewWorkspace } from "./open.ts"
import { useTaskCode } from "./useTaskCode.ts"

export type ShownCode = {
  /** The changed files the page on screen names. */
  files: readonly string[]
  /** Goes to the part of the page that names this one. */
  show: (path: string) => void
}

export const NOT_SHOWN: ShownCode = { files: [], show: () => undefined }
const onScreen = sharedValue(NOT_SHOWN)
export const useShownCode = onScreen.use

/** The way back from a file's header in Code to the part of the page that names it, if one does. */
export const wayBack =
  ({ files, show }: ShownCode, close: () => void) =>
  (path: string): ShownAt | undefined =>
    files.some((named) => changedFile([path], named) !== null)
      ? {
          words: "Shown on the page",
          open: () => {
            close()
            // After the layer gave the focus back to what opened it.
            const named = files.find((each) => changedFile([path], each) !== null)
            setTimeout(() => show(named ?? path), 0)
          },
        }
      : undefined

/** The changed file a page means: its path, or the end of it when only one file ends so (`src/main.ts`). */
export function changedFile(changed: readonly string[], named: string): string | null {
  if (changed.includes(named)) return named
  const [only, other] = changed.filter((path) => path.endsWith(`/${named}`))
  return other === undefined ? (only ?? null) : null
}

/** The page's side: the files it names that the change holds, which open, and how to go back to one. */
export function usePageCode(
  taskId: string,
  named: readonly ArtifactCodePlace[] | undefined,
  show: ShownCode["show"],
): { files: readonly string[]; open: (path: string) => void } {
  const change = useTaskCode(taskId)?.change ?? null
  const changed = useMemo(
    () => (change === null ? [] : filesIn(change).map(({ path }) => path)),
    [change],
  )
  const key = useMemo(
    () =>
      (named ?? [])
        .flatMap(({ path }) => (changedFile(changed, path) === null ? [] : [path]))
        .join("\n"),
    [changed, named],
  )
  // A stable array while the names are the same, or the page is told again on every draw.
  const files = useMemo(() => (key === "" ? NOT_SHOWN.files : key.split("\n")), [key])
  const latest = useRef(show)
  latest.current = show
  useEffect(() => {
    onScreen.set({ files, show: (path) => latest.current(path) })
    return () => onScreen.set(NOT_SHOWN)
  }, [files])
  const open = useCallback(
    (path: string) => openReviewWorkspace(taskId, { file: changedFile(changed, path) ?? path }),
    [taskId, changed],
  )
  return { files, open }
}
