// What proves one point: how the agreement says it is proven, what came of it, and the pictures and
// output QualityLayer recorded.

import { useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { ProofRow } from "../../../core/stop/types.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { terminalText } from "../../reader/terminal-text.ts"
import type { StepLive } from "../../step-page/live.ts"
import { BLANK, evidenceName, useEvidenceSources } from "../evidence-pictures.ts"

type Read = Pick<StepLive, "loadEvidence" | "loadRecord">

function Output({ file, load }: { file: string; load: Read["loadRecord"] }) {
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

function Evidence({ row, live }: { row: ProofRow; live: Read }) {
  const pictures = row.evidence.filter((each) => each.kind === "picture").map((each) => each.file)
  const outputs = row.evidence.filter((each) => each.kind === "output")
  const sources = useEvidenceSources(pictures, live.loadEvidence)
  if (row.evidence.length === 0)
    return (
      <p className="stop-dim">
        {row.state === "planned"
          ? "The pictures and output appear here after the build."
          : "No picture or output was recorded for this one."}
      </p>
    )
  return (
    <>
      {pictures.map((file, at) => (
        // biome-ignore lint/performance/noImgElement: a recorded screen capture
        <img
          key={file}
          className="stop-picture"
          src={sources.get(file) ?? BLANK}
          alt={`${row.title} (${at + 1} of ${pictures.length})`}
        />
      ))}
      {outputs.map(({ file }) => (
        <Output key={file} file={file} load={live.loadRecord} />
      ))}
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
                {row.state === "planned" ? row.label : row.words}
              </span>
              {row.otherwise ? <span> · {row.otherwise}</span> : null}
            </DialogDescription>
            <div className="stop-dialog-body">
              {row.how.trim() !== "" ? (
                <p>
                  <InlineMarkdown text={row.how} />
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
