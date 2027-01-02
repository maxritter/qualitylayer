import { CircleCheckIcon, ClipboardIcon, FilePlusIcon, MessageSquarePlusIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import type { Placement } from "../../../core/artifact/canvas-types.ts"
import { selectedDesign } from "../../api-artifacts.ts"
import type { ArtifactManager } from "../artifact-manager.ts"
import { viewLabel } from "./canvas-view.ts"

type Props = {
  manager: ArtifactManager
  frame: Placement
  revision: string
  expected: string
  ask?: (text: string, anchor: DOMRect) => void
  /** The action beside Use in Plan. */
  beside?: ReactNode
  children?: ReactNode
}
export function CanvasEvidence({
  manager,
  frame,
  revision,
  expected,
  ask,
  beside,
  children,
}: Props) {
  const [message, setMessage] = useState("")
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof selectedDesign>>>()
  async function keep() {
    setSaving(true)
    setMessage("")
    try {
      const result = await selectedDesign(manager.where, manager.file, {
        frame: frame.id,
        revision,
        expected,
        state: frame.state,
        theme: frame.theme,
      })
      setSaved(result)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Refresh this frame before trying again.")
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <div className="av-pair">
        <button type="button" className="q-btn" disabled={saving} onClick={keep}>
          <FilePlusIcon aria-hidden="true" />
          {saving ? "Preparing…" : "Use in Plan"}
        </button>
        {beside}
      </div>
      {saved ? (
        <SavedPlanSelection frame={frame} saved={saved} ask={ask} onMessage={setMessage} />
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {children}
    </>
  )
}

function SavedPlanSelection({
  frame,
  saved,
  ask,
  onMessage,
}: Pick<Props, "frame" | "ask"> & {
  saved: Awaited<ReturnType<typeof selectedDesign>>
  onMessage: (message: string) => void
}) {
  const reference = saved.marker ?? saved.file
  return (
    <div className="av-saved">
      <p>
        <CircleCheckIcon aria-hidden="true" />
        <span>
          Saved {viewLabel(frame)} as a fixed selection.{" "}
          {saved.marker
            ? "Share the reference with your planner."
            : "Copy reference, then paste it into a new task."}
        </span>
      </p>
      <div className="av-pair">
        <button
          type="button"
          className="q-btn sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(reference)
              onMessage("Reference copied")
            } catch {
              onMessage(reference)
            }
          }}
        >
          <ClipboardIcon aria-hidden="true" />
          Copy reference
        </button>
        {ask && saved.marker ? (
          <button
            type="button"
            className="q-btn sm"
            onClick={(e) =>
              ask(
                `Include this selection in the Plan for review.\n${saved.marker}`,
                e.currentTarget.getBoundingClientRect(),
              )
            }
          >
            <MessageSquarePlusIcon aria-hidden="true" />
            Ask planner
          </button>
        ) : null}
      </div>
    </div>
  )
}
