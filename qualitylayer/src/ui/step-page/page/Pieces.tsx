// The looks of `### Name` with something under each: small cards, options side by side with the
// chosen one marked, and tabs. `draw` draws a piece's own Markdown, diagrams and artifacts included.

import {
  AlignLeftIcon,
  CircleCheckIcon,
  CodeXmlIcon,
  ImageIcon,
  ShapesIcon,
  WorkflowIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { GalleryTabs } from "../kit/GalleryTabs.tsx"
import type { StepLive } from "../live.ts"
import { type PagePiece, picturesOf } from "./formats.ts"
import { usePictureSources } from "./Shots.tsx"

type Draw = (markdown: string) => ReactNode

export function Cards({
  pieces,
  live,
  draw,
}: {
  pieces: readonly PagePiece[]
  live: StepLive | undefined
  draw: Draw
}) {
  const cards = pieces.map((piece) => ({ piece, shown: picturesOf(piece.markdown) }))
  const sourceOf = usePictureSources(
    cards.flatMap(({ shown }) => shown.items.map((picture) => picture.file)),
    live,
  )
  return (
    <div className="pg-cards">
      {cards.map(({ piece, shown }) => {
        const picture = shown.items[0]
        return (
          <article key={piece.title}>
            {picture === undefined ? null : (
              // biome-ignore lint/performance/noImgElement: raster capture served from task evidence
              <img src={sourceOf(picture.file)} alt={picture.alt} loading="lazy" />
            )}
            <h3>
              <InlineMarkdown text={piece.title} />
            </h3>
            {shown.rest === "" ? null : <div className="pg-piece">{draw(shown.rest)}</div>}
          </article>
        )
      })}
    </div>
  )
}

export function Options({ pieces, draw }: { pieces: readonly PagePiece[]; draw: Draw }) {
  return (
    <ul className="pg-options">
      {pieces.map((piece) => (
        <li key={piece.title} data-chosen={piece.chosen || undefined}>
          <h3>
            <InlineMarkdown text={piece.title} />
            {piece.chosen ? (
              <span className="pg-chosen">
                <CircleCheckIcon className="size-3.5" aria-hidden="true" />
                Chosen
              </span>
            ) : null}
          </h3>
          <div className="pg-piece">{draw(piece.markdown)}</div>
        </li>
      ))}
    </ul>
  )
}

/** A tab's mark, by what the piece leads with. */
function iconOf(markdown: string) {
  if (/^<!--\s*ql:artifact\b/m.test(markdown)) return ShapesIcon
  if (/^(?:```|~~~)mermaid/m.test(markdown)) return WorkflowIcon
  if (/^(?:```|~~~)/m.test(markdown)) return CodeXmlIcon
  return /^!\[/m.test(markdown) ? ImageIcon : AlignLeftIcon
}

export function PieceTabs({
  title,
  pieces,
  draw,
}: {
  title: string
  pieces: readonly PagePiece[]
  draw: Draw
}) {
  return (
    <GalleryTabs
      label={title}
      tabs={pieces.map((piece) => {
        const Icon = iconOf(piece.markdown)
        return {
          id: piece.title,
          icon: <Icon className="size-[13px]" aria-hidden="true" />,
          label: piece.title,
          panel: <div className="pg-tabbed">{draw(piece.markdown)}</div>,
        }
      })}
    />
  )
}
