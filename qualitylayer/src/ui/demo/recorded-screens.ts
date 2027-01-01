// The demo's recorded screens, under names shaped like the ones `evidence shot` gives, so every reader takes them
// for the real thing. Each is a picture one of the result pages shows.

import type { DemoPageKey } from "./pages/index.ts"
import { pagePicture, shownTheme } from "./stop-pages.ts"

const PAYMENTS = "double-charges/verify"
const DATES = "invoice-dates/verify"

const SCREENS = {
  "order-built": { id: "1a", page: PAYMENTS },
  "pending-built": { id: "2a", page: PAYMENTS },
  "date-page-tokyo": { id: "3a", page: DATES },
  "date-pdf-tokyo": { id: "4a", page: DATES },
  "date-email-tokyo": { id: "5a", page: DATES },
  "date-page-none": { id: "6a", page: DATES },
} as const satisfies Record<string, { id: string; page: DemoPageKey }>

export type RecordedScreen = keyof typeof SCREENS

/** `screen-<24 hex>.png`, as the evidence folder holds it. */
const nameOf = (id: string): string => `screen-${id}c0ffee0123456789abcdef.png`

/** The file a proof row, a run or the reviewer's file names. */
export const screenFile = (screen: RecordedScreen): string =>
  `evidence/${nameOf(SCREENS[screen].id)}`

export const SCREEN_FILES = Object.values(SCREENS).map(({ id }) => `evidence/${nameOf(id)}`)

/** A page's pictures of these screens under their recorded names, as an agent writes them. */
export const withScreenNames = (page: string): string =>
  Object.entries(SCREENS).reduce(
    (now, [screen, { id }]) =>
      now.replaceAll(
        `data-shot="${screen}"`,
        `data-shot="${screen}" data-ql-evidence="evidence/${nameOf(id)}"`,
      ),
    page,
  )

/** The picture behind a file name; undefined when the demo recorded no such screen. */
export async function recordedScreen(file: string): Promise<string | undefined> {
  const name = file.split("/").at(-1)
  const found = Object.entries(SCREENS).find(([, { id }]) => nameOf(id) === name)
  return found && pagePicture(found[1].page, found[0], shownTheme())
}
