// The fold row under a project's open tasks: its chevron sits in the rows' mark column, then each kind of
// past task as icon, word and count (Settled, Shipped, Archived). With three kinds, or two in a sidebar
// under 240 px (the stylesheet's container query), the words give way to icons and counts; the tooltip
// and the accessible label keep them in full.

import { ArchiveIcon, ChevronRightIcon, CircleCheckBigIcon, GitMergeIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { FoldPart } from "./project-model.ts"

const ICONS: Record<FoldPart["icon"], ReactNode> = {
  "circle-check-big": <CircleCheckBigIcon className="size-3" aria-hidden="true" />,
  "git-merge": <GitMergeIcon className="size-3" aria-hidden="true" />,
  archive: <ArchiveIcon className="size-3" aria-hidden="true" />,
}

export function FoldRow({
  parts,
  open,
  onToggle,
}: {
  parts: FoldPart[]
  open: boolean
  onToggle: () => void
}) {
  const said = parts.map((part) => `${part.word.toLowerCase()} ${part.n}`)
  return (
    <button
      type="button"
      className={`pj-fold ses-past${parts.length > 2 ? " narrow" : parts.length === 1 ? " one" : ""}`}
      aria-expanded={open}
      aria-label={`${open ? "Hide" : "Show"} ${said.join(", ")}`}
      title={said.join(" · ").replace(/^./, (first) => first.toUpperCase())}
      onClick={onToggle}
      data-nav="1"
      data-testid="project-past-fold"
    >
      <ChevronRightIcon className="pj-chev -mr-[5px] size-3" aria-hidden="true" />
      {parts.map((part) => (
        <span key={part.word} className="ses-past-part">
          {ICONS[part.icon]}
          <span className="ses-past-w">{part.word}</span>
          <b>{part.n}</b>
        </span>
      ))}
    </button>
  )
}
