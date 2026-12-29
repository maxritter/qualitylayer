// A file of the task read in the page's place (the agent's version, a review, a record): the task's first
// row names it with the way back, and the ⋯ menu opens it on this computer.

import type { TaskFile } from "../../core/docs/names.ts"
import type { Api, TaskDetail } from "../api.ts"
import { MenuEntry } from "../shell/bar-menu.tsx"
import { BarMenu, type Reading, useBarReading } from "../shell/bar-slots.tsx"
import { fileActions } from "../sidebar/file-actions.tsx"

export function FileInBar({
  detail,
  name,
  file,
  step,
  back,
  api,
  onCopy,
}: Reading & {
  detail: Pick<TaskDetail, "id" | "dir">
  /** The file in view; a page the agent made has none to open or reveal. */
  file?: TaskFile | undefined
  api: Pick<Api, "openFile">
  onCopy: (text: string, note: string) => void
}) {
  useBarReading({ name, step, back })
  if (file === undefined) return null
  return (
    <BarMenu id="file" rank={1}>
      {fileActions({ detail, file, api, onCopy }).map(({ label, icon, run, disabled }) => (
        <MenuEntry key={label} icon={icon} disabled={disabled} onClick={run}>
          {label}
        </MenuEntry>
      ))}
    </BarMenu>
  )
}
