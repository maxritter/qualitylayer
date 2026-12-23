// The inspector's own pieces: a quiet heading over a group, and a row that leads with its icon.

import type { LucideIcon } from "lucide-react"
import type { ButtonHTMLAttributes, ReactNode } from "react"

export function InspectorGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="av-group" aria-label={title}>
      <h4>{title}</h4>
      {children}
    </section>
  )
}

/** One action or entry: its icon, its words on one line, and a figure at the end. */
export function InspectorRow({
  Icon,
  end,
  children,
  ...button
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  Icon: LucideIcon
  end?: ReactNode
}) {
  return (
    <button type="button" className="av-row" {...button}>
      <Icon aria-hidden="true" />
      <span>{children}</span>
      {end !== undefined ? <small>{end}</small> : null}
    </button>
  )
}
