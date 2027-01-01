// The built screens of the demo's result pages: which part of the product runs, how wide and on which ground.

export type Shot = {
  part: string
  width: number
  /** White paper in both themes: a PDF, an email. */
  paper?: true
}

export const SHOTS: Record<string, Shot> = {
  "order-built": { part: "order-after", width: 1048 },
  "order-before": { part: "order-before", width: 1048 },
  "pending-built": { part: "pending-after", width: 940 },
  "pending-before": { part: "pending-before", width: 940 },
  "cancelled-email": { part: "pending-email", width: 380, paper: true },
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
