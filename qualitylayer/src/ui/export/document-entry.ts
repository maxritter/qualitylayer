// The App's document export on a page of its own, for `plan export` and `verify export`: the server
// opens it in a headless browser with the job inside (server/document-export.ts). The document is
// prepared by the App's own code, so a file made by command is the file the App makes.

import { parseArtifactReference } from "../../core/artifact/reference.ts"
import { DOCUMENT_RESULT, type DocumentJob } from "../../core/export/document-job.ts"
import type { ExportFile, ExportInput } from "../../core/export/types.ts"
import { stepCopy } from "../reader/copy-out.ts"
import { stripFrontmatter } from "../reader/doc-markdown.ts"
import { loadMermaidFrom } from "../reader/mermaid-runtime.ts"
import { workflowExport } from "./workflow-export.ts"

type Mermaid = Awaited<ReturnType<Parameters<typeof loadMermaidFrom>[0]>>
const handed = globalThis as unknown as {
  __qlMermaid?: Mermaid["default"]
  __qlDocument: DocumentJob
}
const job = handed.__qlDocument

loadMermaidFrom(async () => {
  if (!handed.__qlMermaid) throw new Error("The App's Mermaid script is missing.")
  return { default: handed.__qlMermaid } as Mermaid
})

/** A design stands for its file here: its picture is drawn already, and `design` finds it by that. */
async function designFile(name: string): Promise<string> {
  const reference = parseArtifactReference(name) ?? parseArtifactReference(`artifacts/${name}`)
  if (!reference) throw new Error("The design reference could not be read.")
  return reference.file
}

async function design({ pages: [page] }: ExportInput): Promise<ExportFile> {
  const base64 = job.designs[`${page?.html}#${page?.section ?? ""}`]
  if (!base64) throw new Error("The design could not be captured.")
  return { name: "design.png", type: "image/png", base64 }
}

async function evidence(name: string) {
  const found = job.evidence[name]
  if (!found || "error" in found) throw new Error(found?.error ?? `evidence/${name} is missing`)
  return { name, kind: "image" as const, ...found }
}

async function prepare(): Promise<ExportInput> {
  await document.fonts.ready
  return workflowExport({
    body: stepCopy(stripFrontmatter(job.markdown), { step: job.step, task: job.task }),
    title: job.title,
    format: job.format,
    state: job.state,
    write: design,
    loadArtifact: designFile,
    loadEvidence: evidence,
  })
}

function leave(result: { input: ExportInput } | { error: string }) {
  const bytes = new TextEncoder().encode(JSON.stringify(result))
  let binary = ""
  for (let at = 0; at < bytes.length; at += 32_768)
    binary += String.fromCharCode(...bytes.subarray(at, at + 32_768))
  // Shown, because the browser waits for it to have a size; the long value stays out of the layout.
  const left = document.createElement("p")
  left.id = DOCUMENT_RESULT
  left.textContent = "Ready"
  left.dataset.result = btoa(binary)
  document.body.append(left)
}

prepare().then(
  (input) => leave({ input }),
  (cause) => leave({ error: cause instanceof Error ? cause.message : String(cause) }),
)
