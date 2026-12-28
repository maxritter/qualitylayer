// One export at a time: made, handed to the browser or the App to save, and what came of it.

import { useEffect, useRef, useState } from "react"
import type { ExportFormat } from "../../core/export/types.ts"
import { type FoundKey, foundKey, shareApi, shareReason } from "../api-share.ts"
import { type DownloadOutcome, downloadExport } from "./download-export.ts"
import type { ExportScope, ExportSource, WholePage } from "./ShareFile.tsx"

type Asked = Pick<ExportSource, "write" | "prepare"> & {
  format: ExportFormat
  scope: ExportScope
  whole: WholePage | undefined
  /** The key that was found goes along, as the person said. */
  confirm?: string | undefined
}

type Attempt =
  | { status: "aborted" }
  | { status: "error"; message: string }
  | { status: "found"; found: FoundKey }
  | { status: "done"; filename: string; outcome: DownloadOutcome; warning?: string }

function stillWanted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException("Export cancelled", "AbortError")
}

async function madeFile(asked: Asked, signal: AbortSignal) {
  const { whole, confirm, write, prepare, format, scope } = asked
  if (whole) return whole(signal, confirm)
  if (!write) throw new Error("Export is available in the App.")
  const input = await prepare(format, scope, signal)
  stillWanted(signal)
  // Every format in one place, whatever makes the file. The whole HTML page is looked at where it is made.
  await shareApi.check(input, confirm, signal)
  stillWanted(signal)
  return write(input, signal)
}

async function performExport(asked: Asked, signal: AbortSignal): Promise<Attempt> {
  try {
    const file = await madeFile(asked, signal)
    stillWanted(signal)
    const outcome = await downloadExport(file, signal)
    stillWanted(signal)
    return { status: "done", filename: file.name, outcome, warning: file.warning }
  } catch (cause) {
    if (signal.aborted) return { status: "aborted" }
    const found = foundKey(cause)
    if (found !== null) return { status: "found", found }
    // The card shows the new comments and says so itself.
    if (shareReason(cause) === "comments_changed") return { status: "error", message: "" }
    return {
      status: "error",
      message: cause instanceof Error ? cause.message : "Could not export. Try again.",
    }
  }
}

const NOTHING = {
  ...{ error: "", done: "", result: "" as DownloadOutcome | "", warning: "" },
  found: null as FoundKey | null,
}

function shownAfter(attempt: Attempt) {
  if (attempt.status === "aborted") return NOTHING
  if (attempt.status === "found") return { ...NOTHING, found: attempt.found }
  if (attempt.status === "error") return { ...NOTHING, error: attempt.message }
  const { outcome, filename, warning = "" } = attempt
  return outcome === "cancelled"
    ? { ...NOTHING, result: outcome }
    : { ...NOTHING, result: outcome, done: filename, warning }
}

export function useExportRunner(asked: Asked, open: boolean) {
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(NOTHING)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  // Closing the card stops an export that still runs; the card itself goes a moment later.
  useEffect(() => {
    if (open) return
    pending.current?.abort()
    pending.current = null
    setBusy(false)
  }, [open])
  const run = async (confirm?: string) => {
    if (busy) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setShown(NOTHING)
    const attempt = await performExport({ ...asked, confirm }, controller.signal)
    if (pending.current !== controller || attempt.status === "aborted") return
    pending.current = null
    setBusy(false)
    setShown(shownAfter(attempt))
  }
  return { ...shown, busy, reset: () => setShown(NOTHING), run }
}
