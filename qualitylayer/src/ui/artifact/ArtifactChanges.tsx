// The chip at the canvas bottom after an agent's revision (use-artifact-changes.ts): how much changed,
// the revision's own line, Show, and Undo or Redo.

import {
  CheckIcon,
  CircleAlertIcon,
  EyeIcon,
  type LucideIcon,
  RotateCcwIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react"
import type { ShownChip } from "./use-artifact-changes.ts"

export { useArtifactChanges, writeBack } from "./use-artifact-changes.ts"

function headOf({ undone, count }: ShownChip): string {
  if (undone) return "Undone"
  if (count === 0) return "Updated"
  return count === 1 ? "1 change" : `${count} changes`
}

function iconOf({ problem, undone }: ShownChip): LucideIcon {
  if (problem) return CircleAlertIcon
  return undone ? RotateCcwIcon : CheckIcon
}

function ChipLine({ problem, line }: Pick<ShownChip, "problem" | "line">) {
  if (problem)
    return (
      <span className="ac-line ac-problem" role="alert">
        {problem}
      </span>
    )
  return line ? (
    <span className="ac-line" title={line}>
      {line}
    </span>
  ) : null
}

export function ArtifactChangeChip({
  chip,
  onShow,
  onUndo,
  onDismiss,
}: {
  chip: ShownChip
  onShow: () => void
  onUndo: () => void
  onDismiss: () => void
}) {
  const Icon = iconOf(chip)
  const StepIcon = chip.undone ? RotateCwIcon : RotateCcwIcon
  return (
    <div className="ac-chip" role="status" data-testid="artifact-change-chip">
      <Icon size={14} aria-hidden="true" className={chip.problem ? "ac-problem-icon" : undefined} />
      <b>{headOf(chip)}</b>
      <ChipLine {...chip} />
      {chip.count > 0 && !chip.undone ? (
        <button type="button" className="q-btn quiet sm" onClick={onShow}>
          <EyeIcon size={13} aria-hidden="true" />
          Show
        </button>
      ) : null}
      {chip.canUndo ? (
        <button type="button" className="q-btn sm" disabled={chip.busy} onClick={onUndo}>
          <StepIcon size={13} aria-hidden="true" />
          {chip.undone ? "Redo" : "Undo"}
        </button>
      ) : null}
      <button type="button" className="ac-close" aria-label="Close" onClick={onDismiss}>
        <XIcon size={13} aria-hidden="true" />
      </button>
    </div>
  )
}
