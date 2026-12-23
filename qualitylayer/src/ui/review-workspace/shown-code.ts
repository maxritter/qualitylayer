// From a drawn page to its code and back. A part of the page names a changed file (`data-ql-code`): a
// click on it opens Code there, and that file's header in Code leads back to the part. The page on
// screen says here which files of the change it names; for any other file there is no way back to offer.

import { useCallback, useEffect, useMemo, useRef } from "react"
import type { ArtifactCodePlace } from "../artifact/ArtifactPageFrame.tsx"
import { sharedValue } from "../hooks.ts"
import type { SwitchWord } from "./CodeSwitch.tsx"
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
  ({ files, show }: ShownCode, word: SwitchWord | undefined, close: () => void) =>
  (path: string): ShownAt | undefined =>
    files.includes(path)
      ? {
          words: word === "Result" ? "Shown in the result" : "Shown on the page",
          open: () => {
            close()
            // After the layer gave the focus back to what opened it.
            setTimeout(() => show(path), 0)
          },
        }
      : undefined

/** The page's side: the files it names that the change holds, which open, and how to go back to one. */
export function usePageCode(
  taskId: string,
  named: readonly ArtifactCodePlace[] | undefined,
  show: ShownCode["show"],
): { files: readonly string[]; open: (path: string) => void } {
  const change = useTaskCode(taskId)?.change ?? null
  const key = useMemo(() => {
    const changed = new Set(change === null ? [] : filesIn(change).map(({ path }) => path))
    return (named ?? []).flatMap(({ path }) => (changed.has(path) ? [path] : [])).join("\n")
  }, [change, named])
  // A stable array while the names are the same, or the page is told again on every draw.
  const files = useMemo(() => (key === "" ? NOT_SHOWN.files : key.split("\n")), [key])
  const latest = useRef(show)
  latest.current = show
  useEffect(() => {
    onScreen.set({ files, show: (path) => latest.current(path) })
    return () => onScreen.set(NOT_SHOWN)
  }, [files])
  const open = useCallback((file: string) => openReviewWorkspace(taskId, { file }), [taskId])
  return { files, open }
}
