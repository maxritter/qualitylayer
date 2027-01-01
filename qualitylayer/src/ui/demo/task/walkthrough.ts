// The change of the demo task ("No double charges") as Code reads it: one list of files (`diffs.ts`) and the built
// screens beside the approved ones. Illustrative content only.

import type { Walkthrough } from "../../../core/review/walkthrough.ts"
import { pagePicture, shownTheme } from "../stop-pages.ts"
import { CHARGE_PATH, demoCodeDiff, demoFiles } from "./diffs.ts"
import { hasWaitLimit } from "./told.ts"

/** The heart of the change, whose diff the code opens with. */
export const DEMO_DIFF_FILE = CHARGE_PATH
/** The line of it the person's comment is on. */
export const DEMO_THREAD_LINE = 18

/**
 * A built screen beside its approved design. `key` names the screen on the Plan's own page the person approved, or a
 * picture stands in for it where the page has no such part; the built picture is the one the result page shows.
 */
const screenOf = (key: string, built: string, verdict: string, width = 1048) => ({
  key,
  width,
  theme: shownTheme(),
  outcome: "captured" as const,
  mode: "scripted" as const,
  run: "it1",
  stale: false,
  artifact: { kind: "html" as const, source: "" },
  built,
  verdict,
})

/** The small change: its Plan's page shows the invoice as it was built. */
async function dateScreens(): Promise<Walkthrough["screens"]> {
  const built = await pagePicture("invoice-dates/verify", "date-page-tokyo", shownTheme())
  const verdict = "The invoice of Sakura Foods says 1 Nov 2026, as the Plan showed it."
  return [{ ...screenOf("date-page-tokyo", built, verdict, 320), image: built }]
}

/** The built screens, whose pictures are read from the result page when somebody opens them. */
export async function demoScreens(small: boolean): Promise<Walkthrough["screens"]> {
  if (small) return dateScreens()
  const page = hasWaitLimit() ? "double-charges/verify" : "double-charges/verify-unlimited"
  const built = (shot: string) => pagePicture(page, shot, shownTheme())
  return [
    screenOf(
      "page-plan#screen-order",
      await built("order-built"),
      "The four steps of order 7731, their times and “Paid once” match the design.",
    ),
    screenOf(
      "page-plan#screen-pending",
      await built("pending-built"),
      "The customer reads that the payment is being confirmed, and sees no button to pay again.",
    ),
  ]
}

/** The change of the demo task at the person's review. */
export const demoWalkthrough = (): Walkthrough => ({ files: demoFiles() })

/** The demo's diff of one file; a path outside the change has a diff without lines. */
export const demoFileDiff = (path: string): string =>
  demoCodeDiff(path) ??
  [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ""].join("\n")
