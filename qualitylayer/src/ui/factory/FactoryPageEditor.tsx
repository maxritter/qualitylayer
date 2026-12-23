// A stage's page being written: the outline as text at the left, the page it makes at the right. The
// two are one selection: the section at the cursor is lit on the page, and a section pointed at on the
// page is lit in the outline. Add section writes a heading after the section at the cursor, its title
// selected to be typed over. A problem names its line; Save waits until there is none.

import { AlertTriangleIcon, ArrowLeftIcon, LockIcon, RotateCcwIcon, SaveIcon } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { pageEntries, parsePageOutline } from "../../core/factory/page-outline.ts"
import { Button } from "../components/ui/button.tsx"
import { AddSection } from "./AddSection.tsx"
import type { FactoryPageFile, FactoryPages, PageBlock, PageNotice } from "./factory-pages.ts"

/** The drawn page, scrolled to the section being written. */
function useSectionInView(written: string | undefined) {
  const drawn = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (written === undefined) return
    const sections = [...(drawn.current?.querySelectorAll("[data-section]") ?? [])]
    sections
      .find((section) => section.getAttribute("data-section") === written)
      ?.scrollIntoView({ block: "nearest" })
  }, [written])
  return drawn
}

export function FactoryPageEditor({
  page,
  stageName,
  standard,
  notice,
  blocks,
  onChange,
  onSave,
  onClose,
  preview,
}: {
  page: FactoryPageFile
  stageName: string
  standard: string
  notice: PageNotice | null
  blocks: readonly PageBlock[]
  onChange: (text: string) => void
  onSave: () => void
  onClose: () => void
  preview: FactoryPages["preview"]
}) {
  const outline = useMemo(
    () => parsePageOutline(page.text, page.surface),
    [page.text, page.surface],
  )
  const entries = useMemo(() => pageEntries(outline, page.surface), [outline, page.surface])
  /** The line of the cursor, once the person has put it somewhere. */
  const [cursor, setCursor] = useState<number | null>(null)
  const [pointed, setPointed] = useState<string | null>(null)
  /** What Start from Standard replaced, so one more click brings it back. */
  const [replaced, setReplaced] = useState<string | null>(null)
  const undo = replaced !== null && page.text === standard ? replaced : null
  const area = useRef<HTMLTextAreaElement | null>(null)
  const lines = page.text.split("\n")
  const atCursor =
    cursor === null ? undefined : outline.sections.findLast((section) => section.line <= cursor)
  const lit = pointed ?? atCursor?.title ?? null
  const range = outline.sections.find((section) => section.title === lit)
  const drawn = useSectionInView(atCursor?.title)
  const wrong = new Set(outline.problems.map((problem) => problem.line))
  const dirty = page.text !== page.saved

  const follow = () => {
    const el = area.current
    if (el === null) return
    setPointed(null)
    setCursor(el.value.slice(0, el.selectionStart).split("\n").length)
  }
  const goTo = (line: number) => {
    const el = area.current
    if (el === null) return
    el.focus()
    const at = lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0)
    el.setSelectionRange(at, at + (lines[line - 1]?.length ?? 0))
    follow()
  }

  /** Written as the person would type it, so Cmd+Z takes it back. */
  const add = (name: string, tag: string) => {
    const el = area.current
    if (el === null) return
    const taken = new Set(outline.sections.map((section) => section.title.toLowerCase()))
    let title = name
    for (let n = 2; taken.has(title.toLowerCase()); n += 1) title = `${name} ${n}`
    const after = (atCursor ?? outline.sections.at(-1))?.end ?? lines.length
    const at = lines.slice(0, after).join("\n").length
    const heading = `\n\n## ${title} (${tag})`
    el.focus()
    el.setSelectionRange(at, at)
    document.execCommand("insertText", false, after === lines.length ? `${heading}\n` : heading)
    const from = at + "\n\n## ".length
    el.setSelectionRange(from, from + title.length)
    follow()
  }

  return (
    <div className="fac-pge" data-testid="factory-page-editor">
      <section className="fac-pge-side" aria-label="Outline">
        <div className="fac-yaml-bar">
          <Button size="icon-xs" variant="ghost" aria-label="Back to Blueprint" onClick={onClose}>
            <ArrowLeftIcon size={13} aria-hidden="true" />
          </Button>
          <code>{page.file}</code>
          {dirty ? <span className="fac-src-chip">Unsaved</span> : null}
          <div className="fac-card-end">
            <AddSection blocks={blocks} field={area} onAdd={add} />
            <Button
              size="xs"
              variant="ghost"
              className="fac-pge-std"
              title={undo === null ? "Start from Standard" : "Undo"}
              disabled={page.text === standard && undo === null}
              onClick={() => {
                setReplaced(undo === null ? page.text : null)
                onChange(undo ?? standard)
              }}
            >
              <RotateCcwIcon size={12} aria-hidden="true" />
              <span>{undo === null ? "Start from Standard" : "Undo"}</span>
            </Button>
            <Button
              size="xs"
              variant="default"
              disabled={!dirty || outline.problems.length > 0}
              onClick={onSave}
            >
              <SaveIcon size={12} aria-hidden="true" />
              <span>Save</span>
            </Button>
          </div>
        </div>
        <div className="fac-yaml-editor">
          <div className="fac-yaml-gutter" aria-hidden="true">
            {lines.map((_, index) => {
              const line = index + 1
              const inRange = range !== undefined && line >= range.line && line <= range.end
              return (
                <span
                  key={line}
                  className="fac-yaml-lnum"
                  data-active={inRange || undefined}
                  data-wrong={wrong.has(line) || undefined}
                >
                  {line}
                </span>
              )
            })}
          </div>
          <textarea
            ref={area}
            className="fac-yaml-textarea fac-pge-text"
            aria-label={`Outline of the ${stageName} page`}
            spellCheck={false}
            value={page.text}
            onChange={(event) => onChange(event.target.value)}
            onSelect={follow}
          />
        </div>
        {notice === null ? null : (
          <div className="fac-error" role="alert" data-testid="factory-page-notice">
            <span>{notice.text}</span>
            {notice.reload === undefined ? null : (
              <Button size="xs" variant="outline" onClick={notice.reload}>
                Take the one on disk
              </Button>
            )}
            {notice.keep === undefined ? null : (
              <Button size="xs" variant="outline" onClick={notice.keep}>
                Write mine over it
              </Button>
            )}
          </div>
        )}
        {outline.problems.length > 0 ? (
          <ul className="fac-diag-list fac-pge-problems">
            {outline.problems.map((problem) => (
              <li key={`${problem.line}:${problem.message}`} className="fac-diag-item">
                <AlertTriangleIcon size={14} aria-hidden="true" />
                <span>
                  <button
                    type="button"
                    className="fac-inline-link"
                    onClick={() => goTo(problem.line)}
                  >
                    Line {problem.line}
                  </button>{" "}
                  {problem.message}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <section className="fac-pge-page" aria-label={`${stageName} page`}>
        <div className="fac-yaml-bar">
          <b>{stageName}</b>
          <span className="fac-note">Sample content</span>
          <span className="fac-card-end fac-pge-key">
            <LockIcon size={12} aria-hidden="true" />
            Always there
          </span>
        </div>
        <div className="fac-pge-scroll" ref={drawn}>
          {preview(page, outline, entries, { lit, onLight: setPointed })}
        </div>
      </section>
    </div>
  )
}
