// The canvas before it is read: the way back to the page, and the wait or what went wrong.

import { ArrowLeftIcon } from "lucide-react"
import { LoadingState } from "../../kit/LoadingState.tsx"

export function CanvasOpening({
  error,
  back,
  retry,
}: {
  error: string
  back: () => void
  retry: () => void
}) {
  return (
    <div className="av-work av-chrome">
      <div className="av-tools">
        <button type="button" onClick={back}>
          <ArrowLeftIcon aria-hidden="true" />
          Page
        </button>
      </div>
      <LoadingState
        kind="artifact"
        what="Opening the canvas"
        error={error ? new Error(error) : null}
        failedTitle="The canvas didn't open"
        onRetry={retry}
      />
    </div>
  )
}
