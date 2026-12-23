// A titled part of a step page's core with the icon of its fixed place (Workflow model: `.sp-part h2`).
// The tabs and rows inside carry their own icons.

import type { ReactNode } from "react"
import { headingSlug } from "../../core/docs/anchor.ts"
import { usePassageSection } from "../step-page/bands/part-head.ts"

export function PageSection({
  title,
  icon,
  action,
  children,
}: {
  title: string
  icon: ReactNode
  /** A mark or control at the end of the heading (the Acceptance test's scripted run). */
  action?: ReactNode
  children: ReactNode
}) {
  const passage = usePassageSection(title)
  return (
    <section
      className="bd-part"
      aria-label={title}
      id={`sp-${headingSlug(title)}`}
      data-testid="step-part"
    >
      <h2 className="vp-h" tabIndex={-1} data-passage-section={passage}>
        {icon}
        {title}
        {action !== undefined ? <span className="pl-part-action">{action}</span> : null}
      </h2>
      {children}
    </section>
  )
}
