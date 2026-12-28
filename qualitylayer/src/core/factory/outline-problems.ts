// What is wrong between the sections and groups of an outline that each read well alone.
import type { OutlineProblem, OutlineSection } from "./outline-section.ts"
import { KEPT_TITLES, type PageSurface, partsOf, titleKey } from "./page-parts.ts"

const MAX_PAGE_SECTIONS = 24

function partMessage(section: OutlineSection, always: boolean): string | null {
  if (section.part === null) return null
  if (section.block !== null)
    return `"${section.title}" is a built-in section. Give the block its own title.`
  if (always && (section.onlyIf !== null || section.leaveOut))
    return `"${section.title}" is always there. Take "${section.leaveOut ? "leave out" : "only if"}" away.`
  return null
}

/** A group under a part's own title would read as that part, whatever stands in it. */
export function groupProblems(sections: OutlineSection[], surface: PageSurface): OutlineProblem[] {
  const groups = new Set(sections.flatMap(({ group }) => group ?? []))
  return [...groups]
    .filter(({ title }) =>
      partsOf(surface).some((part) => titleKey(part.title) === titleKey(title)),
    )
    .map(({ title, line }) => ({
      line,
      message: `"${title}" is a part of this page. Choose another title for the group.`,
    }))
}

/** What stands wrong between sections that are each fine alone, and with QualityLayer's parts. */
export function sectionProblems(
  sections: OutlineSection[],
  surface: PageSurface,
): OutlineProblem[] {
  const problems: OutlineProblem[] = []
  sections.forEach((section, at) => {
    const named = partsOf(surface).find((part) => titleKey(part.title) === titleKey(section.title))
    const own = section.part ?? named?.id ?? null
    // The file keeps the part's Standard heading, so no other section may carry that title.
    if (named !== undefined && named.id !== own)
      problems.push({
        line: section.line,
        message: `"${named.title}" is another part of this page. Choose another title.`,
      })
    section.part = own
    if (own === null && KEPT_TITLES[surface].some((t) => titleKey(t) === titleKey(section.title)))
      problems.push({
        line: section.line,
        message: `QualityLayer writes "${section.title}" itself. Choose another title.`,
      })
    const always = partsOf(surface).some((part) => part.id === own && part.always)
    const message = partMessage(section, always)
    if (message !== null) problems.push({ line: section.line, message })
    const earlier = sections.slice(0, at)
    const twin = earlier.find((each) => titleKey(each.title) === titleKey(section.title))
    const same = earlier.find((each) => own !== null && each.part === own)
    if (twin !== undefined)
      problems.push({
        line: section.line,
        message: `"${section.title}" is already used in line ${twin.line}.`,
      })
    else if (same !== undefined)
      problems.push({
        line: section.line,
        message: `Line ${same.line} already shows "${own}".`,
      })
  })
  const over = sections[MAX_PAGE_SECTIONS]
  if (over !== undefined)
    problems.push({
      line: over.line,
      message: `A page has at most ${MAX_PAGE_SECTIONS} sections; this one has ${sections.length}.`,
    })
  return problems
}
