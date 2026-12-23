// Copy formatted for a drawn page: its words with a picture of each part it draws, as Confluence, Jira
// and Google Docs take them. The App's server writes it, as it writes the Markdown export.

import { artifactExportInput } from "../../core/export/prepare.ts"
import type { Formatted } from "../reader/copy-out.ts"
import type { ExportWriter } from "./ExportCard.tsx"

const textOf = (base64: string): string =>
  new TextDecoder().decode(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)))

export async function pageFormatted(
  page: { title: string; html: string; width: number },
  write: ExportWriter,
): Promise<Formatted> {
  const asked = await artifactExportInput(page.title, "markdown", [page])
  const html = textOf((await write({ ...asked, copy: true })).base64)
  return { html, diagrams: html.split("<img ").length - 1, mockups: 0, lines: 0 }
}
