// Code in a section: a snippet in the Review workspace's colours, a diff's changed lines, and the
// files a change touches, each opening in the Review workspace once the build changed it.

import { FileDiffIcon, FileIcon, FileMinusIcon, FilePlusIcon, type LucideIcon } from "lucide-react"
import { type CSSProperties, type ReactNode, useEffect, useState } from "react"
import "../../components-protocol/component.css"
import { DiffPrimitive } from "../../components-protocol/primitives/RichViews.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { type CodeToken, colouredLines } from "../../review-workspace/load.ts"
import { diffOf, type PageCode, type PageFile } from "./formats.ts"

function Framed({ file, children }: { file: string; children: ReactNode }) {
  return (
    <figure className="pg-code">
      {file === "" ? null : (
        <figcaption>
          <FileIcon className="size-3.5" aria-hidden="true" />
          {file}
        </figcaption>
      )}
      {children}
    </figure>
  )
}

/** The words stand at once; their colours follow when the highlighter knows the language. */
export function Snippet({ code: { lang, file, text } }: { code: PageCode }) {
  const [lines, setLines] = useState<CodeToken[][] | null>(null)
  useEffect(() => {
    let shown = true
    setLines(null)
    if (lang !== "")
      colouredLines(text, lang).then(
        (found) => shown && setLines(found),
        () => {},
      )
    return () => {
      shown = false
    }
  }, [text, lang])
  return (
    <Framed file={file}>
      <pre>
        <code>
          {lines === null
            ? text
            : lines.map((line, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a snippet's lines in order
                <span key={at}>
                  {line.map((token, on) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: a line's words in order
                    <span key={on} className="pg-tok" style={token.htmlStyle as CSSProperties}>
                      {token.content}
                    </span>
                  ))}
                  {"\n"}
                </span>
              ))}
        </code>
      </pre>
    </Framed>
  )
}

export function Diff({ code }: { code: PageCode }) {
  const { file, text } = diffOf(code)
  return (
    <Framed file={file}>
      <DiffPrimitive node={{ as: "diff", from: "" }} data={text} />
    </Framed>
  )
}

const STATE_ICON: Record<NonNullable<PageFile["state"]>, LucideIcon> = {
  new: FilePlusIcon,
  changed: FileDiffIcon,
  removed: FileMinusIcon,
}

/** Opens a file the build changed; undefined for a path there is nothing to show of yet. */
export type OpenFile = (path: string) => (() => void) | undefined

export function FileList({
  files,
  openFile,
}: {
  files: readonly PageFile[]
  openFile: OpenFile | undefined
}) {
  return (
    <ul className="pg-files">
      {files.map(({ path, state, note }) => {
        const Icon = state === null ? FileIcon : STATE_ICON[state]
        const cut = path.lastIndexOf("/") + 1
        const open = openFile?.(path)
        const name = (
          <code>
            <span>{path.slice(0, cut)}</span>
            {path.slice(cut)}
          </code>
        )
        return (
          <li key={path}>
            <Icon className="size-3.5" aria-hidden="true" />
            {open === undefined ? (
              name
            ) : (
              <button type="button" onClick={open} title="Open in the review">
                {name}
              </button>
            )}
            {note === "" ? null : (
              <span className="pg-file-note">
                <InlineMarkdown text={note} />
              </span>
            )}
            {state === null ? null : <span className="pg-file-state">{state}</span>}
          </li>
        )
      })}
    </ul>
  )
}
