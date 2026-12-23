// The one line that stands where a Plan's proof would: it has no Done means step. The Plan says it
// before the approval, the final page beside what did run. Nothing is refused for it.

import { InfoIcon } from "lucide-react"
import "./no-step-note.css"

export function NoStepNote({ children }: { children: string }) {
  return (
    <p className="no-step-note" data-testid="no-done-means-step">
      <InfoIcon aria-hidden="true" />
      {children}
    </p>
  )
}
