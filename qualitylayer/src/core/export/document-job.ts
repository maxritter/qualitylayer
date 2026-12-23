import type { ExportFormat } from "./types.ts"

/** What the page that prepares a Plan or a Review is handed: everything the App would load for it. */
export type DocumentJob = {
  step: "plan" | "verify"
  task: string
  title: string
  state: string
  format: ExportFormat
  markdown: string
  /** Each design the document shows, by `<file>#<section>`, as the PNG the App's export draws. */
  designs: Record<string, string>
  /** Each local picture, by its name under evidence/, or why it cannot be read. */
  evidence: Record<string, { type: string; base64: string } | { error: string }>
}

/** The element whose `data-result` holds the prepared export, as base64 of its JSON. */
export const DOCUMENT_RESULT = "ql-document-export"
