// One quiet line where a page has nothing to show yet, or never will.

import { InfoIcon } from "lucide-react"
import "./no-step-note.css"

export function NoStepNote({ children }: { children: string }) {
  return (
    <p className="no-step-note">
      <InfoIcon aria-hidden="true" />
      {children}
    </p>
  )
}
