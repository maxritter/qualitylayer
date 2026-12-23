// The empty place beside a page with no variation yet: it says what this view is for by offering it.

import { CopyIcon, CopyPlusIcon, MessageSquarePlusIcon } from "lucide-react"
import type { Placement } from "../../../core/artifact/canvas-types.ts"
import { viewLabel } from "./canvas-view.ts"

/** What the agent is told a request for a new variation is about. */
export const newVariation = (from: Placement) =>
  `Create a variation from ${viewLabel(from)}. Keep the original unchanged.`

export function FirstVariation({
  onAsk,
  onCopy,
}: {
  onAsk?: (anchor: DOMRect) => void
  onCopy: () => void
}) {
  return (
    <div className="av-first">
      <CopyPlusIcon aria-hidden="true" />
      <h3>Try another version</h3>
      <p>It lands here, beside the page. The page stays as it is until you choose the new one.</p>
      {onAsk ? (
        <button
          type="button"
          className="q-btn primary"
          onClick={(e) => onAsk(e.currentTarget.getBoundingClientRect())}
        >
          <MessageSquarePlusIcon aria-hidden="true" />
          Ask for a variation
        </button>
      ) : null}
      <button type="button" className={onAsk ? "q-btn" : "q-btn primary"} onClick={onCopy}>
        <CopyIcon aria-hidden="true" />
        Copy and edit it myself
      </button>
    </div>
  )
}
