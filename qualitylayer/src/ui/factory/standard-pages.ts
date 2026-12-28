import type { OutlineSection, PageSurface } from "../../core/factory/page-outline.ts"

/** Standard settles nothing: its pages have a heading only, and the agent chooses the rest. */
const START: Record<PageSurface, string> = {
  plan: "# Plan",
  build: "# Implement",
  verify: "# Verify",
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
  leaveOut,
}: Pick<OutlineSection, "title" | "part" | "block" | "onlyIf" | "leaveOut">) {
  if (!title.trim()) return "##"
  const tags = [
    part && part !== title.toLowerCase() ? part : "",
    block ? `block: ${block}` : "",
    onlyIf ? `only if ${onlyIf}` : "",
    leaveOut ? "leave out" : "",
  ].filter(Boolean)
  return `## ${title}${tags.length ? ` (${tags.join(", ")})` : ""}`
}

export const standardOutline = (surface: PageSurface, added: readonly OutlineSection[]) =>
  `${[
    START[surface],
    ...added.map((section) => [sectionHeading(section), section.hint].filter(Boolean).join("\n\n")),
  ].join("\n\n")}\n`
