// The built screens of the demo's result pages: which part of the product runs, how wide, and what is done in it
// before the picture is taken.

import type { Page } from "@playwright/test"

export type Shot = {
  part: string
  width: number
  /** White paper in both themes: a PDF, an email. */
  paper?: true
  /** The screen of a Plan without the cap on the extra. */
  serving?: true
  /** Only this part of the screen. */
  of?: string
  act?: (page: Page) => Promise<void>
}

export const SHOTS: Record<string, Shot> = {
  "account-built": {
    part: "account-after:finance",
    width: 1048,
    act: async (page) => {
      await page.locator("[data-reason]").fill("The customer moves to the API plan")
      await page.locator("[data-do]").click()
    },
  },
  "account-before": { part: "account-before", width: 1048 },
  "account-support": { part: "account-after:support", width: 1048, of: ".stack .card:has(.mode)" },
  "limits-built": { part: "limits-after", width: 1048 },
  "limits-serving": { part: "limits-after", width: 1048, serving: true },
  "invoice-built": {
    part: "invoice-after",
    width: 460,
    act: (page) => page.locator("summary").click(),
  },
  "export-before": { part: "export-before", width: 460 },
  "export-after": { part: "export-after", width: 460 },
  "date-page-before": { part: "date-page:before", width: 320 },
  "date-page-tokyo": { part: "date-page:tokyo", width: 320 },
  "date-pdf-before": { part: "date-pdf:before", width: 320, paper: true },
  "date-pdf-tokyo": { part: "date-pdf:tokyo", width: 320, paper: true },
  "date-email-before": { part: "date-email:before", width: 320, paper: true },
  "date-email-tokyo": { part: "date-email:tokyo", width: 320, paper: true },
  "date-page-none": { part: "date-page:none", width: 320 },
  "usage-export": { part: "usage-export:used", width: 940 },
  "usage-error": { part: "usage-export:broken", width: 460 },
}
