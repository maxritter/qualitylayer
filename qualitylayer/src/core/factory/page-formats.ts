// The looks a section of a factory's page can take, in the groups a person chooses from. The agent
// writes plain Markdown for every one of them; the format only says how the page draws it.

export const FORMAT_GROUPS = [
  { title: "Words", formats: ["text", "note", "warning", "tabs"] },
  {
    title: "Lists",
    formats: ["bullets", "steps", "checklist", "columns", "cards", "options", "timeline"],
  },
  { title: "Figures and tables", formats: ["numbers", "facts", "table"] },
  { title: "Pictures", formats: ["diagram", "pictures", "artifact", "compare"] },
  { title: "Code", formats: ["snippet", "diff", "files"] },
] as const

export type PageFormat = (typeof FORMAT_GROUPS)[number]["formats"][number]
export const PAGE_FORMATS: readonly PageFormat[] = FORMAT_GROUPS.flatMap((group) => group.formats)

/** Formats whose parts the author may name: `columns: In, Out`. */
export const NAMED_FORMATS: ReadonlySet<PageFormat> = new Set([
  "columns",
  "cards",
  "tabs",
  "numbers",
  "facts",
  "table",
])
