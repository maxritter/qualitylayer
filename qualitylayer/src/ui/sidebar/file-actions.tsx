// What can be done with a file of the task on this computer; each place draws it its own way.

import { CopyIcon, ExternalLinkIcon, FolderOpenIcon } from "lucide-react"
import type { ReactNode } from "react"
import { toast } from "sonner"
import type { TaskFile } from "../../core/docs/names.ts"
import type { Api, TaskDetail } from "../api.ts"
import { fullPathOf } from "../DocPathChip.tsx"
import { showFileInFolderLabel } from "../file-action-labels.ts"
import { offersHostActions } from "../machines/framed.ts"

export type FileActionsOf = {
  detail: Pick<TaskDetail, "id" | "dir">
  file: Pick<TaskFile, "name" | "exists">
  api: Pick<Api, "openFile">
  onCopy: (text: string, note: string) => void
  openable?: boolean
}

type FileAction = { label: string; icon: ReactNode; run: () => void; disabled: boolean }

export function fileActions({
  detail,
  file,
  api,
  onCopy,
  openable = true,
}: FileActionsOf): FileAction[] {
  const start = async (how: "open" | "reveal") => {
    try {
      await api.openFile(detail.id, file.name, how)
      toast.success(how === "open" ? `Opened ${file.name}` : `Showed ${file.name} in its folder`)
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause))
    }
  }
  const copy = {
    label: "Copy path",
    icon: <CopyIcon aria-hidden="true" />,
    run: () => onCopy(fullPathOf(detail, file.name), "Copied the path"),
    disabled: false,
  }
  // A machine's page offers nothing that acts on the machine's own screen.
  if (!offersHostActions()) return [copy]
  return [
    copy,
    {
      label: "Open file",
      icon: <ExternalLinkIcon aria-hidden="true" />,
      run: () => void start("open"),
      disabled: !file.exists || !openable,
    },
    {
      label: showFileInFolderLabel(),
      icon: <FolderOpenIcon aria-hidden="true" />,
      run: () => void start("reveal"),
      disabled: !file.exists,
    },
  ]
}
