import { FileTextIcon, RotateCcwIcon } from "lucide-react"
import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"

/** The approved files are not what they were: the way on is a look at the change, not this sheet. */
export function BlockedChange({
  blocked,
  close,
  reload,
  again,
  children,
}: {
  blocked: NonNullable<PublishFacts["blocked"]>
  close: () => void
  reload?: () => void
  again: () => void
  children?: ReactNode
}) {
  return (
    <div role="alert" className="cpr-alert" data-testid="cpr-blocked">
      <span>{blocked.why} Nothing was committed or pushed.</span>
      {blocked.review ? (
        <Button
          variant="outline"
          size="sm"
          data-testid="cpr-back-to-review"
          onClick={() => {
            close()
            reload?.()
          }}
        >
          <FileTextIcon aria-hidden="true" />
          Back to review
        </Button>
      ) : blocked.since ? null : (
        <Button variant="outline" size="sm" data-testid="cpr-check-again" onClick={again}>
          <RotateCcwIcon aria-hidden="true" />
          Check again
        </Button>
      )}
      {children}
    </div>
  )
}
