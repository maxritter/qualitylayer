// Which links a list shows and how they stand together, for the server, the commands and the App
// alike. Links are filtered first and grouped after, so what is selected is never more than what is
// seen.

import type { SharedLink } from "./types.ts"

const WEEK = 7 * 86_400_000

type Ending = Pick<SharedLink, "ends">
export const stillWorks = ({ ends }: Ending, now: number): boolean => ends === null || ends > now

const TESTS = {
  all: () => true,
  /** Open to anyone and without an end: what is worth tidying up. */
  tidy: ({ locked, ends }) => !locked && ends === null,
  open: ({ locked }) => !locked,
  locked: ({ locked }) => locked,
  /** Without an end. */
  none: ({ ends }) => ends === null,
  week: ({ ends }, now) => ends !== null && ends <= now + WEEK,
  far: ({ far }) => far === true,
} satisfies Record<string, (link: SharedLink, now: number) => boolean>

export type LinkShow = keyof typeof TESTS
export const LINK_SHOWS = Object.keys(TESTS) as LinkShow[]
export const isLinkShow = (value: string): value is LinkShow => Object.hasOwn(TESTS, value)

const KIND_WORDS: Record<SharedLink["kind"], string> = {
  artifact: "artifact",
  plan: "plan",
  verify: "result",
  stage: "stage page",
  review: "review",
}

/** An address is random letters and digits, so a short word says nothing there. */
const ADDRESS_WORD = 4

function answers({ title, projectName, kind, round, url }: SharedLink, asked: string[]): boolean {
  const words = `${title} ${projectName} ${KIND_WORDS[kind]}, version ${round}`.toLowerCase()
  return asked.every(
    (word) => words.includes(word) || (word.length >= ADDRESS_WORD && url.includes(word)),
  )
}

export type LinkFilter = { show?: LinkShow; query?: string; now: number }

/** The links that still work and answer the filter. Every word of the query has to be there. */
export function findLinks(
  links: readonly SharedLink[],
  { show = "all", query = "", now }: LinkFilter,
): SharedLink[] {
  const asked = query.toLowerCase().split(/\s+/).filter(Boolean)
  return links.filter(
    (link) => stillWorks(link, now) && TESTS[show](link, now) && answers(link, asked),
  )
}

/** The links of one shared page, the newest first. */
export type LinkPage = [SharedLink, ...SharedLink[]]

/** The links by shared page; the page with the newest link comes first. */
export function pagesOfLinks(links: readonly SharedLink[]): LinkPage[] {
  const pages = new Map<string, LinkPage>()
  for (const link of [...links].sort((a, b) => b.at - a.at)) {
    const page = pages.get(link.page)
    if (page) page.push(link)
    else pages.set(link.page, [link])
  }
  return [...pages.values()]
}
