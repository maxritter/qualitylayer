// The page a scheduled run drew: read over the whole window, copied and exported like every other
// page. Its scripts never run, wherever it is shown.

import { useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import type { AutomationRun } from "../../factory-contracts.ts"
import { api } from "../api.ts"
import { useArtifactTheme } from "../artifact/artifact-page-hooks.ts"
import { ArtifactExport } from "../export/ArtifactExport.tsx"
import type { ExportWriter } from "../export/ExportCard.tsx"
import { pageFormatted } from "../export/page-copy.ts"
import { roleName } from "../factory/factory-words.ts"
import { call } from "../http.ts"
import { Frame } from "../reader/ArtifactFrame.tsx"
import { CopyMenu } from "../reader/CopyMenu.tsx"
import { toBlocks } from "../reader/doc-blocks.ts"
import { renderWithMermaid } from "../reader/MermaidBlock.tsx"
import { browserRasterise } from "../reader/rasterise.ts"
import { FullscreenDialog } from "../reader/VisualParts.tsx"

/** The width a report is laid out at in a PDF or a picture. */
const WIDTH = 1280
const noArtifact = () => Promise.reject(new Error("A report has no artifacts to load"))

/** A report is one file already: as HTML it leaves the App just as it was made. */
const write: ExportWriter = async (input, signal) => {
  const [page] = input.pages
  if (input.format !== "html" || page === undefined) return api.exportFile(input, signal)
  const bytes = new TextEncoder().encode(page.html)
  return {
    name: `${input.name}.html`,
    type: "text/html",
    base64: btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")),
  }
}

/** `Open pull requests, 23 Dec, 17:40`: an hourly report needs its hour to be told apart. */
const nameOf = ({ automationId, updatedAt }: AutomationRun) => {
  const at = new Date(updatedAt).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
  return `${roleName(automationId)}, ${at}`
}

function ReportTools({ title, html, theme }: { title: string; html: string; theme: string }) {
  const [words, setWords] = useState("")
  useEffect(() => {
    let live = true
    void import("../../core/stop/markdown.ts").then(
      ({ pageMarkdown }) => live && setWords(pageMarkdown(html)),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [html])
  const blocks = useMemo(() => toBlocks(words), [words])
  return (
    <>
      {words === "" ? null : (
        <CopyMenu
          labelled
          body={words}
          blocks={blocks}
          theme={theme}
          renderMermaid={renderWithMermaid}
          loadArtifact={noArtifact}
          rasterise={browserRasterise}
          prepareFormatted={() => pageFormatted({ title, html, width: WIDTH }, write)}
        />
      )}
      <ArtifactExport
        api={{ exportFile: write }}
        artifact={null}
        title={title}
        html={html}
        pages={[]}
        currentFile="report.html"
      />
    </>
  )
}

export function ReportPage({ run }: { run: AutomationRun }) {
  const [html, setHtml] = useState<string>()
  const [shown, setShown] = useState(false)
  const [error, setError] = useState<string>()
  const [loading, setLoading] = useState(false)
  const opener = useRef<HTMLButtonElement | null>(null)
  const [theme] = useArtifactTheme()
  async function open() {
    setLoading(true)
    setError(undefined)
    try {
      const query = new URLSearchParams({ projectId: run.projectId, runId: run.runId })
      const reply = await call<{ html: string }>(`/api/factories/runs/report?${query}`)
      setHtml(reply.html)
      setShown(true)
    } catch {
      setError("Could not open the report. Try again or read the summary above.")
    } finally {
      setLoading(false)
    }
  }
  const close = () => setShown(false)
  const page = html?.replace(
    /<html\b/i,
    () => `<html data-theme="${theme}" class="${theme}" style="color-scheme:${theme}"`,
  )
  return (
    <div className="fac-card-row">
      <Button
        ref={opener}
        className="justify-self-start"
        variant="outline"
        size="sm"
        disabled={loading}
        onClick={open}
      >
        {loading ? "Opening…" : "Open report"}
      </Button>
      {error ? <span role="alert">{error}</span> : null}
      <FullscreenDialog
        open={shown}
        title="Report"
        bar={<strong>Report</strong>}
        actions={html ? <ReportTools title={nameOf(run)} html={html} theme={theme} /> : null}
        returnFocus={opener}
        onClose={close}
      >
        {page ? <Frame html={page} title="Report" fill inert onEscape={close} /> : null}
      </FullscreenDialog>
    </div>
  )
}
