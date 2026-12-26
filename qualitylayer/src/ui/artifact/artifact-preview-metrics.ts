import { type Artifact, artifactMeta } from "../../core/artifact/format.ts"
import { DEFAULT_WIDTH } from "./ArtifactPage.tsx"
import type { ArtifactLayout } from "./ArtifactPageFrame.tsx"
import { SECTION_CAP, sectionPreview } from "./preview-layout.ts"

/** Page pixels kept around a section's drawing when the preview fits it. */
const INK_AIR = 16
/** A fitted section is never narrower than this share of its box (a lone label is not a stamp). */
const INK_FLOOR = 0.4

/**
 * The part narrowed to what it draws side to side, with a little air, inside its own box and never
 * below INK_FLOOR of it (widened evenly). A span the page reports outside its box is ignored.
 */
export function fitToInk<
  T extends { left: number; width: number; ink?: { left: number; width: number } },
>(part: T): T {
  const ink = part.ink
  const end = part.left + part.width
  if (ink === undefined || part.width <= 0) return part
  let left = Math.max(part.left, ink.left - INK_AIR)
  let right = Math.min(end, ink.left + ink.width + INK_AIR)
  if (right - left <= 0) return part
  const least = Math.min(part.width, Math.ceil(part.width * INK_FLOOR))
  if (right - left < least) {
    const grow = (least - (right - left)) / 2
    left = Math.max(part.left, left - grow)
    right = Math.min(end, left + least)
    left = Math.max(part.left, right - least)
  }
  return { ...part, left, width: right - left }
}

function looksSlugDerived(title: string | undefined, fallback: string): boolean {
  if (!title) return true
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[-_\s]+/g, " ")
      .trim()
  return norm(title) === norm(fallback)
}

function previewTitleOf(args: {
  focusedLabel: string | undefined
  artifactTitle: string | undefined
  title: string | undefined
  htmlText: string | undefined
  path: string
}): string {
  const fallback = args.path.replace(/^.*\//, "").replace(/\.html.*$/, "")
  const rawHtmlTitle = args.htmlText ? artifactMeta(args.htmlText).title.trim() : ""
  const htmlTitle = /^artifact$/i.test(rawHtmlTitle) ? "" : rawHtmlTitle
  const preferredHtml = htmlTitle && looksSlugDerived(args.artifactTitle, fallback) ? htmlTitle : ""
  const candidates = [
    args.focusedLabel,
    preferredHtml,
    args.artifactTitle,
    args.title,
    rawHtmlTitle,
  ]
  return candidates.find((value) => Boolean(value)) ?? fallback
}

export function resolvePreviewMetrics(args: {
  section: string | undefined
  layout: ArtifactLayout | null
  reported: boolean
  artifact: Artifact | null
  title: string | undefined
  htmlText: string | undefined
  path: string
  room: number
}) {
  const { section, layout, reported, artifact, title, htmlText, path, room } = args
  const matches = section && layout ? layout.parts.filter((part) => part.id === section) : []
  const firstMatch = matches.length === 1 ? matches[0] : undefined
  const focused =
    firstMatch !== undefined && firstMatch.width > 0 && firstMatch.height > 0 ? firstMatch : null
  const sectionProblem =
    section && layout && reported && !focused
      ? matches.length > 1
        ? `More than one section has id “${section}”. Use a unique section id.`
        : `Section “${section}” is unavailable on this page. Open the artifact to inspect it.`
      : null
  const name = previewTitleOf({
    focusedLabel: focused?.label,
    artifactTitle: artifact?.title,
    title,
    htmlText,
    path,
  })
  const width = Math.max(artifact?.width ?? DEFAULT_WIDTH, layout?.width ?? 0)
  const page =
    layout !== null
      ? { top: 0, left: 0, width, height: layout.contentHeight ?? layout.height }
      : null
  const drawnPart = focused === null ? null : fitToInk(focused)
  const sized = sectionPreview({
    section: section ? drawnPart : page,
    focus: section ? (focused?.focus ?? null) : null,
    room,
    cap: SECTION_CAP,
    unavailable: section ? sectionProblem !== null : false,
  })
  return { focused, sectionProblem, name, width, sized }
}

type LiveSize = ReturnType<typeof sectionPreview>
type Picture = { available: boolean; dimensions: { width: number; height: number } | undefined }

/** The tallest a retained picture shows before it scrolls. */
const PICTURE_CAP = 640

/** A retained picture shows whole, at the column's width or its own; else the page's own size stands. */
export function sizeWithPicture(live: LiveSize, picture: Picture, room: number): LiveSize {
  if (!picture.available) return live
  const { dimensions } = picture
  const pictureWidth = dimensions ? Math.min(room, dimensions.width) : room
  const pictureHeight = dimensions
    ? Math.ceil((dimensions.height * pictureWidth) / dimensions.width)
    : live.shownHeight
  return {
    ...live,
    mode: "whole",
    pictureWidth,
    pictureHeight,
    shownHeight: Math.min(PICTURE_CAP, pictureHeight),
  }
}

/** Whether the named section was found, for the preview's own mark; nothing without a section. */
export function focusResolvedMark(
  section: string | undefined,
  focused: boolean,
  picture: Picture,
): "true" | "false" | undefined {
  if (focused) return "true"
  if (!section) return undefined
  return picture.dimensions ? "true" : "false"
}
