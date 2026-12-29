import { marked } from "marked"
import { useEffect, useState } from "react"
import { headingAnchors, headingSlug } from "../../core/docs/anchor.ts"
import { AGENTS_SLUG } from "./AgentsPart.tsx"
import { stripFrontmatter } from "./DocReader.tsx"

/** `key` tells apart two headings with the same words. */
export type OutlineEntry = {
  level: 2 | 3
  text: string
  slug: string
  key: string
  /** What QualityLayer says of the section beside its title, dimmed: "generated". */
  tag?: string
  /** The Reader's For agents heading, which opens the agents' file on demand. */
  agents?: true
}

/** Fewer sections than this read at a glance: no outline. */
export const OUTLINE_MIN = 3

/** The outline with the agents' file listed last, under its own heading and marked not approved. */
export function withAgentsEntry(entries: OutlineEntry[]): OutlineEntry[] {
  if (entries.length === 0) return entries
  return [
    ...entries,
    {
      level: 2,
      text: "For agents",
      slug: AGENTS_SLUG,
      key: AGENTS_SLUG,
      tag: "not approved",
      agents: true,
    },
  ]
}

/** The document's second- and third-level headings, in order, as the reader's jump links name them. */
export function outlineOf(markdown: string): OutlineEntry[] {
  const entries: OutlineEntry[] = []
  const tokens = marked.lexer(stripFrontmatter(markdown))
  const anchors = headingAnchors(tokens)
  for (const token of tokens) {
    if (token.type !== "heading" || (token.depth !== 2 && token.depth !== 3)) continue
    const raw = String(token.text)
    const slug = anchors.get(token) ?? headingSlug(raw)
    entries.push({
      level: token.depth,
      text: raw.replace(/`|\*\*/g, "").trim(),
      slug,
      key: slug,
    })
  }
  return entries
}

function slugOfHeading(heading: HTMLElement): string | null {
  // The agents' file is read under its own heading; its sections are not the document's.
  if (heading.closest("[data-reader-agents]") !== null && !heading.matches("[data-agents-h]"))
    return null
  return heading.matches("[data-agents-h]")
    ? AGENTS_SLUG
    : (heading.closest<HTMLElement>("[data-passage-section]")?.dataset.passageSection ??
        headingSlug(heading.textContent ?? ""))
}

function findActiveSlug(
  root: HTMLElement,
  known: ReadonlySet<string>,
  fallback: string | null,
): string | null {
  const line = root.getBoundingClientRect().top + 96
  let current: string | null = null
  for (const heading of root.querySelectorAll<HTMLElement>(".page h2, .page h3")) {
    const slug = slugOfHeading(heading)
    if (slug === null || !known.has(slug)) continue
    if (heading.getBoundingClientRect().top > line) break
    current = slug
  }
  return current ?? fallback
}

/** The section in view: the last outline heading at or above the top of the scroll area. */
export function useActiveSection(root: HTMLElement | null, entries: OutlineEntry[]): string | null {
  const [active, setActive] = useState<string | null>(null)
  useEffect(() => {
    if (root === null || entries.length === 0) {
      setActive(null)
      return
    }
    const known = new Set(entries.map((e) => e.slug))
    const fallback = entries[0]?.slug ?? null
    const update = () => setActive(findActiveSlug(root, known, fallback))
    update()
    root.addEventListener("scroll", update, { passive: true })
    return () => root.removeEventListener("scroll", update)
  }, [root, entries])
  return active
}
