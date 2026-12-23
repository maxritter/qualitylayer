import type { OutlineSection, PageSurface } from "../../core/factory/page-outline.ts"

const START: Record<PageSurface, string> = {
  plan: "# Plan\n\n## Summary\n\n## Scope\n\n## How we prove it (done means)",
  build: "# Implement\n\n## How to try it",
  verify: "# Verify\n\n## What changed\n\n## How it was proven (done means)",
}

export const sectionTitle = (title: string, surface: PageSurface) =>
  title.toLowerCase() !== "done means"
    ? title
    : surface === "plan"
      ? "How we prove it"
      : "How it was proven"

export function sectionHeading({
  title,
  part,
  block,
  onlyIf,
}: Pick<OutlineSection, "title" | "part" | "block" | "onlyIf">) {
  if (!title.trim()) return "##"
  const tags = [
    part && part !== title.toLowerCase() ? part : "",
    block ? `block: ${block}` : "",
    onlyIf ? `only if ${onlyIf}` : "",
  ].filter(Boolean)
  return `## ${title}${tags.length ? ` (${tags.join(", ")})` : ""}`
}

export const standardOutline = (surface: PageSurface, added: readonly OutlineSection[]) =>
  `${[
    START[surface],
    ...added.map((section) => [sectionHeading(section), section.hint].filter(Boolean).join("\n\n")),
  ].join("\n\n")}\n`
