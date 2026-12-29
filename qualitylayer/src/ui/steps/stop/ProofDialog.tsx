// What proves one point: how the agreement says it is proven, what came of it, and the pictures and
// output QualityLayer recorded.

import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { evidenceName } from "../../../core/docs/names.ts"
import type { ProofEvidence, ProofRow, ProofRowStep } from "../../../core/stop/types.ts"
import { Disclosure } from "../../kit/Fold.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { terminalText } from "../../reader/terminal-text.ts"
import type { StepLive } from "../../step-page/live.ts"
import { BLANK, useEvidenceSources } from "../evidence-pictures.ts"

type Read = Pick<StepLive, "loadEvidence" | "loadRecord">

function Printed({ file, load }: { file: string; load: Read["loadRecord"] }) {
  const [text, setText] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    load(evidenceName(file)).then(
      (found) => live && setText(terminalText(found).trimEnd()),
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [file, load])
  if (failed) return <p className="stop-dim">This output could not be read.</p>
  return <pre className="stop-output">{text ?? "Loading…"}</pre>
}

/** What a run printed is for whoever wants to check it: folded, so the results stay together. */
function Output({ file, load }: { file: string; load: Read["loadRecord"] }) {
  const [open, setOpen] = useState(false)
  return (
    <Disclosure
      head="Output"
      className="stop-output-fold"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      {open ? <Printed file={file} load={load} /> : null}
    </Disclosure>
  )
}

function Recorded({
  files,
  title,
  live,
}: {
  files: readonly ProofEvidence[]
  title: string
  live: Read
}) {
  const pictures = files.filter((each) => each.kind === "picture").map((each) => each.file)
  const outputs = files.filter((each) => each.kind === "output")
  const sources = useEvidenceSources(pictures, live.loadEvidence)
  return (
    <>
      {pictures.map((file, at) => (
        <img
          key={file}
          className="stop-picture"
          src={sources.get(file) ?? BLANK}
          alt={`${title} (${at + 1} of ${pictures.length})`}
        />
      ))}
      {outputs.map(({ file }) => (
        <Output key={file} file={file} load={live.loadRecord} />
      ))}
    </>
  )
}

/** One step as agreed, how it ran, and what was recorded of it. */
function Step({
  step: { action, expected, before, ran },
  files,
  live,
}: {
  step: ProofRowStep
  files: readonly ProofEvidence[]
  live: Read
}) {
  return (
    <li>
      <p className="stop-step-do">
        <InlineMarkdown text={action} />
      </p>
      <p>
        <InlineMarkdown text={expected} />
      </p>
      {before ? (
        <p className="stop-dim">
          Before the fix: <InlineMarkdown text={before} />
        </p>
      ) : null}
      {ran ? <p className="stop-dim">{ran}</p> : null}
      <Recorded files={files} title={action} live={live} />
    </li>
  )
}

/** What proves several steps stands once, at the first of them. */
function filesOfSteps(steps: readonly ProofRowStep[]): ProofEvidence[][] {
  const shown = new Set<string>()
  return steps.map(({ evidence }) =>
    evidence.filter(({ file }) => {
      const first = !shown.has(file)
      shown.add(file)
      return first
    }),
  )
}

function Evidence({ row, live }: { row: ProofRow; live: Read }) {
  const steps = row.steps ?? []
  const files = filesOfSteps(steps)
  return (
    <>
      {steps.length > 0 ? (
        <ol className="stop-steps">
          {steps.map((step, at) => (
            <Step key={step.id} step={step} files={files[at] ?? []} live={live} />
          ))}
        </ol>
      ) : (
        <Recorded files={row.evidence} title={row.title} live={live} />
      )}
      {row.evidence.length === 0 && !row.said ? (
        <p className="stop-dim">No picture or output was recorded for this one.</p>
      ) : null}
    </>
  )
}

export function ProofDialog({
  row,
  live,
  onClose,
}: {
  row: ProofRow | null
  live: Read
  onClose: () => void
}) {
  return (
    <Dialog open={row !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="stop-dialog flex flex-col sm:max-w-3xl" data-testid="proof-dialog">
        {row !== null ? (
          <>
            <DialogTitle>
              <InlineMarkdown text={row.title} />
            </DialogTitle>
            <DialogDescription render={<div />}>
              <span className="stop-proof-end" data-state={row.state}>
                {row.words}
              </span>
              {row.otherwise ? <span> · {row.otherwise}</span> : null}
            </DialogDescription>
            <div className="stop-dialog-body">
              {row.how.trim() !== "" ? (
                <p>
                  <InlineMarkdown text={row.how} />
                </p>
              ) : null}
              {row.said ? (
                <p>
                  <InlineMarkdown text={row.said} />
                </p>
              ) : null}
              <Evidence row={row} live={live} />
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
