// Staged visual annotation tray for Verify built screenshots.

import { MessageSquareIcon, SendIcon, XIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import type { WalkScreen } from "../../../core/review/screen-pairs.ts"
import { PreviewActions } from "../../artifact/PreviewControls.tsx"
import { Segmented } from "../../Segmented.tsx"
import { artifactReferenceForScreen } from "../../timeline/Walkthrough.tsx"

export function resolveScreenSide<T extends string>(
  hasBuilt: boolean,
  canSideBySide: boolean,
  canCompare: boolean,
  side: T,
): T {
  if (!hasBuilt) return "designed" as T
  if (side === "side-by-side" && !canSideBySide) return "built" as T
  return side === "compare" && !canCompare ? ("built" as T) : side
}

export function screenOpenAction(
  screen: WalkScreen,
  onOpen: ((artifact: string) => void) | undefined,
): (() => void) | undefined {
  const reference = artifactReferenceForScreen(screen.key)
  if (onOpen === undefined || screen.image || screen.artifact?.kind !== "html") return undefined
  return reference !== null ? () => onOpen(reference) : undefined
}

export type VerifyPin = {
  num: number
  x: number
  y: number
  note: string
}

export function VerifyAnnotationTray({
  armed,
  pins,
  draftPos,
  draftText,
  sending,
  status,
  canSend,
  onDraftText,
  onAddDraft,
  onCancelDraft,
  onRemovePin,
  onSend,
}: {
  armed: boolean
  pins: readonly VerifyPin[]
  draftPos: { x: number; y: number } | null
  draftText: string
  sending: boolean
  status: string | null
  canSend: boolean
  onDraftText: (next: string) => void
  onAddDraft: () => void
  onCancelDraft: () => void
  onRemovePin: (num: number) => void
  onSend: () => void
}) {
  const changeWord = pins.length === 1 ? "change" : "changes"
  return (
    <div className="rvw-ann-tray" data-testid="verify-annotation-tray">
      <div className="rvw-ann-tray-head">
        <strong>Visual pins ({pins.length})</strong>
        <span className="rvw-ann-meta">
          {armed ? "Click screen to place a pin" : "Batched into one fix round"}
        </span>
      </div>
      {draftPos !== null ? (
        <div className="rvw-ann-draft">
          <input
            type="text"
            value={draftText}
            placeholder={`Note at (${draftPos.x}%, ${draftPos.y}%)…`}
            aria-label="Your comment"
            onChange={(e) => onDraftText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") onAddDraft()
              if (e.key === "Escape") onCancelDraft()
            }}
          />
          <Button size="sm" onClick={onAddDraft} disabled={draftText.trim() === ""}>
            Add pin
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancelDraft} aria-label="Cancel pin">
            <XIcon className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      ) : null}
      {pins.length > 0 ? (
        <ul className="rvw-ann-list">
          {pins.map((pin) => (
            <li key={pin.num} className="rvw-ann-item">
              <span className="rvw-ann-num">{pin.num}</span>
              <span className="rvw-ann-note">{pin.note}</span>
              <span className="rvw-ann-meta">
                {pin.x}%, {pin.y}%
              </span>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Remove pin ${pin.num}`}
                onClick={() => onRemovePin(pin.num)}
              >
                <XIcon className="size-3.5" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="rvw-ann-tray-foot">
        <span className="rvw-ann-meta" role="status" aria-live="polite">
          {status ?? "All pins route to the task’s single build session."}
        </span>
        {pins.length > 0 && canSend ? (
          <Button size="sm" onClick={onSend} disabled={sending}>
            <SendIcon className="size-3.5" aria-hidden="true" />
            {sending ? "Sending…" : `Send ${pins.length} ${changeWord}`}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

export function ScreenActionsBar<T extends string>({
  name,
  effectiveSide,
  sideOptions,
  built,
  taskId,
  annotating,
  open,
  onSide,
  onToggleAnnotate,
}: {
  name: string
  effectiveSide: T
  sideOptions: { id: T; label: string; icon: ReactNode }[]
  built: boolean
  taskId: string | undefined
  annotating: boolean
  open: (() => void) | undefined
  onSide: (side: T) => void
  onToggleAnnotate: () => void
}) {
  return (
    <>
      <span className="rvw-side" data-testid="screen-side">
        <Segmented
          value={effectiveSide}
          options={sideOptions}
          onChange={onSide}
          label={`${name}: picture`}
          size="sm"
        />
      </span>
      {built && taskId ? (
        <Button
          size="sm"
          variant={annotating ? "default" : "outline"}
          aria-label={`${annotating ? "Commenting" : "Comment"} on ${name}`}
          aria-pressed={annotating}
          data-testid="verify-annotate-toggle"
          onClick={onToggleAnnotate}
        >
          <MessageSquareIcon className="size-3.5" aria-hidden="true" />
          {annotating ? "Commenting" : "Comment"}
        </Button>
      ) : null}
      {built && open !== undefined ? <PreviewActions name={name} meta={[]} onCard={open} /> : null}
    </>
  )
}
