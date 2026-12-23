// The names of the page files, in a factory and in the two places that give every factory one.
// Pure and browser-safe.

import { PAGES_REPO_DIR, type SharedPlace, type SkippedPage } from "../../factory-contracts.ts"
import type { PageSurface } from "./page-outline.ts"

export const PAGE_NAMES: Record<PageSurface, string> = {
  plan: "plan.md",
  build: "implement.md",
  verify: "verify.md",
}
export const PAGE_SURFACES = Object.keys(PAGE_NAMES) as PageSurface[]

/** Where a place keeps the page of a stage, as people read it. */
export const sharedPageFile = (place: SharedPlace, surface: PageSurface): string =>
  place === "repository"
    ? `${PAGES_REPO_DIR}/${PAGE_NAMES[surface]}`
    : `~/.qualitylayer/pages/${PAGE_NAMES[surface]}`

/** One line for whoever starts a task or looks at the factory. */
export const skippedPageText = ({ file, line, message }: SkippedPage): string =>
  `${file}, line ${line}, has an error, so this page is not used: ${message}`
