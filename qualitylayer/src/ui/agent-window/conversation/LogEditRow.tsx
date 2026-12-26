import { FileTextIcon } from "lucide-react"
import { useId, useState } from "react"
import { scrollStop } from "@/components/ui/scroll-stop"
import { Disclosure, Lead, type LogContext, ShowMore, shown, Target } from "./LogToolRow.tsx"
import {
  type DiffLine,
  diffLines,
  type Row,
  resultOf,
  type TaskFileRef,
  taskDocumentOf,
  taskFileOf,
  verbOf,
} from "./model.ts"

const DIFF_LINES = 400

function DiffRow({ line }: { line: DiffLine }) {
  if (line.kind === "hunk") return <div className="q-ln hunk">{line.text}</div>
  const tone = line.kind === "add" ? " add" : line.kind === "del" ? " del" : ""
  const sign = line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "
  return (
    <div className={`q-ln code${tone}`}>
      <span className="g">{line.no ?? ""}</span>
      <span className="g">{sign}</span>
      <span className="c">{line.text === "" ? " " : line.text}</span>
    </div>
  )
}

function Diff({ path, patch }: { path: string; patch: string }) {
  const lines = diffLines(patch)
  const more = lines.length - DIFF_LINES
  return (
    <section className="q-diff cv-diff" aria-label={`Diff of ${path}`} ref={scrollStop}>
      {lines.slice(0, DIFF_LINES).map((line, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lines of one diff, in order
        <DiffRow key={index} line={line} />
      ))}
      {more > 0 ? <div className="q-ln hunk">{more} more lines</div> : null}
    </section>
  )
}

function EditResult({ row }: { row: Row }) {
  if (row.running) return <>writing…</>
  if (row.diff) {
    return (
      <>
        <span className="cv-add">+{row.diff.added}</span>{" "}
        <span className="cv-del">−{row.diff.removed}</span>
      </>
    )
  }
  return <>{resultOf(row)}</>
}

function EditTaskNote({
  file,
  path,
  target,
  ctx,
}: {
  file: TaskFileRef
  path: string
  target: string | undefined
  ctx: LogContext
}) {
  const canOpen = Boolean(
    file.document && ctx.onOpenTaskFile && ctx.task && taskDocumentOf(target ?? "", ctx.task),
  )
  return (
    <div className="cv-filenote">
      <FileTextIcon size={13} aria-hidden="true" />
      <span>Task file{file.label ? ` · ${file.label}` : ""}</span>
      {canOpen ? (
        <>
          ·
          <button
            type="button"
            className="q-link"
            onClick={() => {
              if (ctx.task) ctx.onOpenTaskFile?.(ctx.task, file.name)
            }}
          >
            Open in Reader
          </button>
        </>
      ) : (
        <code title={path}>{file.name}</code>
      )}
    </div>
  )
}

export function EditRow({ row, ctx }: { row: Row; ctx: LogContext }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const path = row.diff?.path ?? row.target ?? ""
  const file = taskFileOf(path)
  const target = shown(row, ctx.cwd)
  const done = row.done && row.ok !== false
  return (
    <div className="cv-group">
      <Disclosure open={open} onToggle={() => setOpen(!open)} className="cv-tool" id={id}>
        <span className="cv-ic">
          <Lead row={row} />
        </span>
        <b>{verbOf(row.tool, row.running)}</b>
        <Target text={target ?? ""} file />
        <span className="cv-res">
          <EditResult row={row} />
        </span>
      </Disclosure>
      {file && done ? <EditTaskNote file={file} path={path} target={row.target} ctx={ctx} /> : null}
      {open ? (
        <div className="cv-nest cv-diffwrap" id={id}>
          {row.diff?.patch ? (
            <>
              <Diff path={path} patch={row.diff.patch} />
              <ShowMore ids={row.more} ctx={ctx} />
            </>
          ) : (
            <p className="cv-note">
              {row.output ? row.output : "No changes were recorded for this edit."}
            </p>
          )}
        </div>
      ) : null}
    </div>
  )
}
