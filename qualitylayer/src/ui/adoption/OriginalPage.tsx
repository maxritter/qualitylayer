import { useState } from "react"
import type { Api } from "../api.ts"
import { buildFrameSource } from "../artifact/artifact-frame-source.ts"
import { useArtifactTheme } from "../artifact/artifact-page-hooks.ts"
import { FullscreenDialog } from "../reader/VisualParts.tsx"

/** Fetch only on open. The original, including its scripts, stays in the opaque artifact sandbox. */
export function OriginalPage({ api, id, file }: { api?: Api; id: string; file: string }) {
  const [open, setOpen] = useState(false)
  const [html, setHtml] = useState<string>()
  const [error, setError] = useState<string>()
  async function show() {
    if (!api) return
    setOpen(true)
    setError(undefined)
    setHtml(undefined)
    try {
      setHtml((await api.doc(id, file)).markdown)
    } catch {
      setError("Could not read the original. Restore the saved HTML file and try again.")
    }
  }
  return (
    <>
      <button type="button" className="q-btn sm" disabled={!api} onClick={show}>
        Open original plan
      </button>
      <FullscreenDialog
        open={open}
        title="Original plan"
        bar={<strong>Original plan</strong>}
        onClose={() => setOpen(false)}
      >
        {html !== undefined ? (
          <OriginalFrame html={html} />
        ) : (
          <p className="p-4" role="status">
            {error ?? "Reading the original…"}
          </p>
        )}
      </FullscreenDialog>
    </>
  )
}

export function OriginalFrame({ html, inline = false }: { html: string; inline?: boolean }) {
  const [theme] = useArtifactTheme()
  return (
    <iframe
      className="artifact-frame h-full w-full"
      style={inline ? { height: "80vh" } : undefined}
      title="Original plan"
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      srcDoc={buildFrameSource(html, undefined, false, theme)}
    />
  )
}
