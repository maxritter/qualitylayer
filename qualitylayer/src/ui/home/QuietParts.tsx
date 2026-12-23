// Quiet Home (approved by Max, 5 November 2026): one All clear line in place of two empty boxes, and the
// unfinished New task request with Discard and Continue. App Model: home-quiet.html.
import { ArrowRightIcon, CircleCheckIcon, PencilLineIcon } from "lucide-react"
import { Button } from "@/components/ui/button"

/** Needs you and Running are both empty: one line says so in place of two empty lists. */
export function AllClear() {
  return (
    <p className="hq-clear" data-testid="all-clear">
      <CircleCheckIcon size={16} aria-hidden="true" />
      <span>
        <b>All clear.</b> Nothing waits on you and no agent is working.
      </span>
    </p>
  )
}

/** What was typed into New task and left there: Continue reopens the card with it, Discard clears it. */
export function UnfinishedRequest({
  request,
  project,
  onContinue,
  onDiscard,
}: {
  request: string
  project?: string
  onContinue: (button: HTMLElement) => void
  onDiscard: () => void
}) {
  return (
    <section className="hq-draft" data-testid="unfinished-request" aria-label="Unfinished request">
      <PencilLineIcon size={15} className="hq-ic" aria-hidden="true" />
      <div className="hq-draft-t">
        <span className="hq-kicker">Unfinished request{project ? ` · ${project}` : ""}</span>
        <span className="hq-quote" title={request}>
          {request}
        </span>
      </div>
      <span className="hq-acts">
        <Button size="sm" variant="ghost" onClick={onDiscard}>
          Discard
        </Button>
        <Button size="sm" variant="outline" onClick={(event) => onContinue(event.currentTarget)}>
          <ArrowRightIcon aria-hidden="true" />
          Continue
        </Button>
      </span>
    </section>
  )
}
