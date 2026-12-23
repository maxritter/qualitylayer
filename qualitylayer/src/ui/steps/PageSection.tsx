// A titled part of a step page's core with the icon of its fixed place (Workflow model: `.sp-part h2`).
// The tabs and rows inside carry their own icons.

import type { ReactNode } from "react"
import { headingSlug } from "../../core/docs/anchor.ts"

export function PageSection({
  title,
  icon,
  children,
}: {
  title: string
  icon: ReactNode
  children: ReactNode
}) {
  const passage = headingSlug(title)
  return (
    <section className="bd-part" aria-label={title} id={`sp-${passage}`} data-testid="step-part">
      <h2 className="vp-h" tabIndex={-1} data-passage-section={passage}>
        {icon}
        {title}
      </h2>
      {children}
    </section>
  )
}
