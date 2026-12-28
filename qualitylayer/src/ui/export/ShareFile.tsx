// Share › File: a page as HTML, PDF, pictures or Markdown, saved on this computer. Nothing leaves it.

import {
  CheckCircle2Icon,
  DownloadIcon,
  FileTextIcon,
  GlobeIcon,
  HashIcon,
  ImageIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, type RefObject, useId, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { exportName } from "../../core/export/prepare.ts"
import type { ExportFile, ExportFormat, ExportInput } from "../../core/export/types.ts"
import type { DownloadOutcome } from "./download-export.ts"
import { KeyFound, useAskedFocus } from "./KeyFound.tsx"
import { useExportRunner } from "./use-export-runner.ts"

export type ExportWriter = (input: ExportInput, signal?: AbortSignal) => Promise<ExportFile>
export type ExportScope = "current" | "all"

/** What is exported, and how each format is made. */
export type ExportSource = {
  title: string
  kind: "artifact" | "plan" | "review" | "document"
  pages?: number
  /** What one of `pages` is called: a design's are screens. */
  unit?: "page" | "screen"
  write?: ExportWriter
  prepare: (format: ExportFormat, scope: ExportScope, signal: AbortSignal) => Promise<ExportInput>
}

/** The whole page as the HTML file that opens again in QualityLayer, where there is one. */
export type WholePage = (signal: AbortSignal, confirm?: string) => Promise<ExportFile>

type Ask = (backRef: RefObject<HTMLButtonElement | null>) => ReactNode

const formats = {
  html: { title: "HTML", hint: "Opens offline", Icon: GlobeIcon },
  pdf: { title: "PDF", hint: "Document", Icon: FileTextIcon },
  png: { title: "Images", hint: "PNG per page", Icon: ImageIcon },
  markdown: { title: "Markdown", hint: "With pictures", Icon: HashIcon },
}

const kindLabels = { plan: "Plan", review: "Review", document: "Document" } as const

function exportFilename(title: string, format: ExportFormat, scope: ExportScope, pages: number) {
  const isZip = format === "markdown" || (format === "png" && scope === "all" && pages > 1)
  return `${exportName(title)}.${isZip ? "zip" : format}`
}

function exportSummaryLabel(
  { kind, pages = 1, unit = "page" }: ExportSource,
  scope: ExportScope,
  format: ExportFormat,
) {
  if (kind !== "artifact") return kindLabels[kind]
  const count = scope === "all" ? pages : 1
  return `${count} ${format === "png" ? "image" : unit}${count > 1 ? "s" : ""}`
}

function FormatOptions({
  id,
  choices,
  format,
  busy,
  onChange,
}: {
  id: string
  choices: ExportFormat[]
  format: ExportFormat
  busy: boolean
  onChange: (choice: ExportFormat) => void
}) {
  return (
    <fieldset className="q-export-formats" disabled={busy}>
      <legend className="sr-only">Format</legend>
      {choices.map((choice) => {
        const option = formats[choice]
        return (
          <label key={choice} className="q-export-format" data-selected={format === choice}>
            <input
              type="radio"
              name={`${id}-format`}
              value={choice}
              checked={format === choice}
              onChange={() => onChange(choice)}
            />
            <option.Icon aria-hidden="true" />
            <b>{option.title}</b>
            <small>{option.hint}</small>
          </label>
        )
      })}
    </fieldset>
  )
}

function ScopeOptions({
  id,
  pages,
  unit,
  scope,
  busy,
  onChange,
}: {
  id: string
  pages: number
  unit: NonNullable<ExportSource["unit"]>
  scope: ExportScope
  busy: boolean
  onChange: (value: ExportScope) => void
}) {
  return (
    <fieldset className="q-export-scope" disabled={busy}>
      <legend>{unit === "screen" ? "Screens" : "Pages"}</legend>
      <div>
        {(
          [
            ["current", `This ${unit}`],
            ["all", `All ${pages}`],
          ] as const
        ).map(([value, label]) => (
          <label key={value} data-selected={scope === value}>
            <input
              type="radio"
              name={`${id}-scope`}
              value={value}
              checked={scope === value}
              onChange={() => onChange(value)}
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function ExportAction({
  go,
  done,
  result,
  busy,
  waits,
  format,
  onReset,
  onRun,
}: {
  go: RefObject<HTMLButtonElement | null>
  done: string
  result: DownloadOutcome | ""
  busy: boolean
  waits: boolean
  format: ExportFormat
  onReset: () => void
  onRun: () => void
}) {
  const again = useRef<HTMLButtonElement | null>(null)
  const goesOn = useRef(false)
  // Each button takes the place of the other, and the focus with it.
  useLayoutEffect(() => {
    if (done) {
      again.current?.focus()
    } else if (goesOn.current) {
      goesOn.current = false
      go.current?.focus()
    }
  }, [done, go])
  if (done) {
    return (
      <div className="q-export-done" role="status">
        <CheckCircle2Icon aria-hidden="true" />
        <span>{result === "saved" ? "Saved" : "Download started"}</span>
        <Button
          ref={again}
          variant="ghost"
          size="sm"
          onClick={() => {
            goesOn.current = true
            onReset()
          }}
        >
          Export again
        </Button>
      </div>
    )
  }
  const label = busy
    ? "Exporting…"
    : `Export ${format === "png" ? "images" : formats[format].title}`
  return (
    <Button
      ref={go}
      className="q-export-go"
      aria-disabled={busy || waits}
      aria-busy={busy}
      onClick={onRun}
    >
      <DownloadIcon aria-hidden="true" />
      {label}
    </Button>
  )
}

/** What the last export said: a failure, a cancelled save, or what the file does not hold. */
function ExportNotes({ error, result, warning }: Record<"error" | "result" | "warning", string>) {
  return (
    <>
      {error ? (
        <p className="q-export-error" role="alert">
          {error}
        </p>
      ) : null}
      {result === "cancelled" ? <p role="status">Save cancelled</p> : null}
      {warning ? (
        <p className="q-export-warning" role="status" data-testid="export-warning">
          <TriangleAlertIcon aria-hidden="true" />
          <span>{warning}</span>
        </p>
      ) : null}
    </>
  )
}

/** Making the file and what came of it, or what stopped it. */
function ExportEnd({
  runner,
  format,
  waits,
  ask,
}: {
  runner: ReturnType<typeof useExportRunner>
  format: ExportFormat
  waits: boolean
  ask: Ask | null
}) {
  const { back, go } = useAskedFocus(runner.found !== null || ask !== null)
  if (runner.found !== null)
    return (
      <KeyFound
        found={runner.found}
        done="saved"
        backRef={back}
        onBack={runner.reset}
        onAnyway={(confirm) => void runner.run(confirm)}
      />
    )
  if (ask !== null && !runner.done) return ask(back)
  return (
    <>
      <ExportNotes error={runner.error} result={runner.result} warning={runner.warning} />
      <ExportAction
        go={go}
        done={runner.done}
        result={runner.result}
        busy={runner.busy}
        waits={waits}
        format={format}
        onReset={runner.reset}
        onRun={() => {
          if (!waits) void runner.run()
        }}
      />
    </>
  )
}

export function ShareFile({
  source,
  open,
  whole,
  waits = false,
  ask = null,
  goesAlong,
  note,
}: {
  source: ExportSource
  /** The card is open; an export ends with it. */
  open: boolean
  whole?: WholePage
  /** `whole` waits until the person can see what goes along. */
  waits?: boolean
  /** The question that takes the place of its button. */
  ask?: Ask | null
  /** What the HTML file that opens again takes along, as the person chooses. */
  goesAlong?: ReactNode
  /** What to know about any file made here. */
  note?: ReactNode
}) {
  const { title, kind, pages = 1, unit = "page", write, prepare } = source
  const id = useId()
  const [format, setFormat] = useState<ExportFormat>("html")
  const [chosenScope, setScope] = useState<ExportScope>("all")
  // A single page has no "all": it exports the view as shown, with its section and state.
  const scope: ExportScope = pages > 1 ? chosenScope : "current"
  const named = exportFilename(title, format, scope, pages)
  // It is saved under the name the card shows, whichever way it is made.
  const opensAgain: WholePage | undefined =
    whole !== undefined && format === "html" && (scope === "all" || pages <= 1)
      ? async (...asked) => ({ ...(await whole(...asked)), name: named })
      : undefined
  const runner = useExportRunner({ write, prepare, format, scope, whole: opensAgain }, open)
  const choices: ExportFormat[] =
    kind === "artifact" ? ["html", "pdf", "png", "markdown"] : ["html", "pdf", "markdown"]
  const selected = formats[format]
  const filename = runner.done || named
  return (
    <>
      <FormatOptions
        id={id}
        choices={choices}
        format={format}
        busy={runner.busy}
        onChange={(choice) => {
          setFormat(choice)
          runner.reset()
        }}
      />
      {kind === "artifact" && pages > 1 ? (
        <ScopeOptions
          id={id}
          pages={pages}
          unit={unit}
          scope={scope}
          busy={runner.busy}
          onChange={(value) => {
            setScope(value)
            runner.reset()
          }}
        />
      ) : null}
      <div className="q-export-file">
        <selected.Icon aria-hidden="true" />
        <span title={filename}>{filename}</span>
        <small>{exportSummaryLabel(source, scope, format)}</small>
      </div>
      {opensAgain ? goesAlong : null}
      {note}
      <ExportEnd
        runner={runner}
        format={format}
        waits={opensAgain !== undefined && waits}
        ask={opensAgain ? ask : null}
      />
    </>
  )
}
