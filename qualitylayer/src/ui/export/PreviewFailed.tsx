// What goes along could not be shown, so nothing leaves by itself: the person looks again, or goes on
// without their open comments.

import { MessageSquareOffIcon, RefreshCwIcon } from "lucide-react"
import type { RefObject } from "react"
import { Button } from "@/components/ui/button"
import type { CardLink } from "./use-share-link.ts"

/** What stands in place of the button that shares. */
export function PreviewFailed({
  shared,
  backRef,
}: {
  shared: CardLink
  backRef: RefObject<HTMLButtonElement | null>
}) {
  return (
    <fieldset className="q-share-ask" data-testid="share-unseen">
      <legend className="sr-only">How to go on</legend>
      <p className="q-export-error" role="alert">
        {shared.unread}
      </p>
      <p className="q-share-row">
        <MessageSquareOffIcon aria-hidden="true" />
        <span>Your open comments could not be shown, so they do not go along unseen</span>
      </p>
      <div className="q-share-actions">
        <Button ref={backRef} className="q-export-go" onClick={shared.readAgain}>
          <RefreshCwIcon aria-hidden="true" />
          Try again
        </Button>
        <Button variant="ghost" onClick={() => shared.choices.setComments(false)}>
          Go on without comments
        </Button>
      </div>
    </fieldset>
  )
}

/** The person went on without them; another look brings the choice back. */
export function CommentsStay({ shared }: { shared: CardLink }) {
  if (shared.unread === null || shared.choices.comments) return null
  const again = () => {
    shared.choices.setComments(true)
    shared.readAgain()
  }
  return (
    <p className="q-share-row" data-testid="share-comments-stay">
      <MessageSquareOffIcon aria-hidden="true" />
      <span>
        <span>Your open comments stay here</span>.{" "}
        <button type="button" className="q-link" onClick={again}>
          Try to show them again
        </button>
      </span>
    </p>
  )
}
