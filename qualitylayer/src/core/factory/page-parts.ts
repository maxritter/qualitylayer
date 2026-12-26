// The parts QualityLayer gives each page, and the titles it reads or writes by name.
export type PageSurface = "plan" | "build" | "verify"

export type PagePart = {
  id: string
  title: string
  /** The person decides on it, so an outline that leaves it out gets it back. */
  always: boolean
  /** When the part has something to show; absent when it always does. */
  when?: string
}

/** QualityLayer's own parts of each page, in Standard's order. */
export const PAGE_PARTS: Record<PageSurface, readonly PagePart[]> = {
  plan: [
    { id: "summary", title: "Summary", always: true },
    { id: "done means", title: "Done means", always: true },
    { id: "decided with you", title: "Decided with you", always: true },
    { id: "reviews", title: "Reviews", always: true, when: "a review ran" },
  ],
  build: [
    { id: "slices", title: "Slices", always: true },
    { id: "known limits", title: "Known limits", always: true, when: "there are any" },
    {
      id: "decided while building",
      title: "Decided while building",
      always: true,
      when: "there are any",
    },
  ],
  verify: [
    { id: "why", title: "Why", always: false },
    { id: "code", title: "Code", always: true },
    { id: "diagrams", title: "Diagrams", always: false },
    { id: "interface", title: "Interface", always: true, when: "a screen changed" },
    { id: "done means", title: "Done means", always: true },
    { id: "checks", title: "Checks", always: true },
  ],
}

/** What QualityLayer writes in each file beside the parts; a second section of that name would break it. */
export const KEPT_TITLES: Record<PageSurface, readonly string[]> = {
  plan: ["Added while building"],
  build: ["Summary"],
  verify: ["Changed from the Plan", "Ship"],
}

export const partsOf = (surface: PageSurface) => PAGE_PARTS[surface]
export const ALL_PARTS = new Set(
  Object.values(PAGE_PARTS).flatMap((parts) => parts.map(({ id }) => id)),
)
/** Titles are one section when only case, spaces or punctuation differ, as their anchors are. */
export const titleKey = (title: string) =>
  title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") || title
/** The Plan's headings that QualityLayer reads by their exact name, however an outline spells them. */
const READ_TITLES = [
  "Your request",
  "Problem",
  "What breaks",
  "Scope",
  "Interface",
  "Diagrams",
  "Prerequisites",
  "Engineering decisions",
  "Decisions made for you",
]
export const exactTitle = (title: string, surface: PageSurface) =>
  (surface === "plan" && READ_TITLES.find((each) => titleKey(each) === titleKey(title))) || title
