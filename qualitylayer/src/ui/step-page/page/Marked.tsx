// Words set apart (`note`, `warning`) and open boxes to work through (`checklist`). The box is the
// page's own neutral one: amber on a frame would say the page waits for the person. A tick is the
// agent's word, so it is drawn quietly; what ran and passed stands in Done means and Checks.

import { SquareCheckIcon, SquareIcon, StickyNoteIcon, TriangleAlertIcon } from "lucide-react"
import type { ReactNode } from "react"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import type { CheckItem } from "./formats.ts"

export function Callout({ tone, children }: { tone: "note" | "warning"; children: ReactNode }) {
  const Icon = tone === "note" ? StickyNoteIcon : TriangleAlertIcon
  return (
    <div className="pg-callout" data-tone={tone} role="note">
      <Icon className="size-4" aria-hidden="true" />
      <div>{children}</div>
    </div>
  )
}

export function Checklist({ items }: { items: readonly CheckItem[] }) {
  return (
    <ul className="pg-checks">
      {items.map(({ text, ticked }) => {
        const Box = ticked ? SquareCheckIcon : SquareIcon
        return (
          <li key={text}>
            <Box className="size-4" aria-hidden="true" />
            <span className="sr-only">{ticked ? "Ticked: " : "Open: "}</span>
            <span>
              <InlineMarkdown text={text} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}
