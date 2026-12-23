// What a draft changes, file by file, as added and removed lines with a little of what stands around them.
import { FileMinus2Icon, FilePenLineIcon, FilePlus2Icon } from "lucide-react"
import { type ReactNode, useLayoutEffect, useRef } from "react"
import { type LineOp, lineOps } from "../../core/line-diff.ts"
import type { FactoryDraftFile } from "../../factory-contracts.ts"

const AROUND = 3
const KIND = { "+": "add", "-": "del", " ": "same" } as const

const linesOf = (text: string | null) => (text ? text.replace(/\n$/, "").split(/\r?\n/) : [])

/** The changed lines with their neighbours; a gap where unchanged lines were left out. */
function shownRows(ops: readonly LineOp[]): (LineOp & { at: number; gap: boolean })[] {
  const near = new Set<number>()
  ops.forEach(({ op }, at) => {
    if (op !== " ") for (let i = at - AROUND; i <= at + AROUND; i++) near.add(i)
  })
  let last = -1
  return ops.flatMap((row, at) => {
    if (!near.has(at)) return []
    const gap = last >= 0 && at !== last + 1
    last = at
    return [{ ...row, at, gap }]
  })
}

/** A named region the keyboard reaches while it has something to scroll. */
function ScrollRegion({
  label,
  className,
  testId,
  children,
}: {
  label: string
  className: string
  testId?: string
  children: ReactNode
}) {
  const region = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const el = region.current
    if (el === null) return
    const check = () => {
      if (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight) el.tabIndex = 0
      else el.removeAttribute("tabindex")
    }
    check()
    if (typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(check)
    watch.observe(el)
    return () => watch.disconnect()
  })
  return (
    <section ref={region} className={className} aria-label={label} data-testid={testId}>
      {children}
    </section>
  )
}

function FileDiff({ file }: { file: FactoryDraftFile }) {
  const ops = lineOps(linesOf(file.before), linesOf(file.after))
  const Icon =
    file.before === null ? FilePlus2Icon : file.after === null ? FileMinus2Icon : FilePenLineIcon
  const count = (op: LineOp["op"]) => ops.filter((row) => row.op === op).length
  return (
    <div className="fac-change">
      <h3>
        <Icon size={14} aria-hidden="true" />
        <code>{file.relPath}</code>
        <span data-kind="add">+{count("+")}</span>
        <span data-kind="del">−{count("-")}</span>
      </h3>
      <ScrollRegion className="fac-diff-pre" label={`Changes in ${file.relPath}`}>
        {shownRows(ops).map((row) => (
          <span
            key={row.at}
            className="fac-diff-line"
            data-kind={KIND[row.op]}
            data-gap={row.gap ? "true" : undefined}
          >
            {row.op} {row.line}
          </span>
        ))}
      </ScrollRegion>
    </div>
  )
}

export function FactoryDiff({ files }: { files: readonly FactoryDraftFile[] }) {
  return (
    <ScrollRegion className="fac-changes" label="Changed files" testId="factory-diff">
      {files.map((file) => (
        <FileDiff key={file.relPath} file={file} />
      ))}
    </ScrollRegion>
  )
}
