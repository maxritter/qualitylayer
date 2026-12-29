// The pull request as its reviewer reads it: title and description as one page. A click on the text, or
// Edit, turns the same place into its Markdown; a wide window can show both.

import { CheckIcon, Columns2Icon, CopyIcon, PencilIcon, TriangleAlertIcon } from "lucide-react"
import { type MouseEvent, type ReactElement, useState } from "react"
import { Button } from "@/components/ui/button"
import { scrollStop } from "@/components/ui/scroll-stop"
import { withPictures } from "../../../../core/ship/pr-picture-names.ts"
import { wordCount } from "../../../../core/ship/publish-choices.ts"
import type { TaskDetail } from "../../../api.ts"
import { MarkdownPreview } from "../../../shell/MarkdownPreview.tsx"
import { BLANK } from "../../evidence-pictures.ts"
import { GrowField } from "./GrowField.tsx"

/** A click that follows a link or ends a selection reads the text; it does not start editing it. */
const reads = (event: MouseEvent) =>
  (event.target as HTMLElement).closest("a, summary") !== null ||
  document.getSelection()?.isCollapsed === false

const scrollPage = (box: HTMLElement | null) => (box ? scrollStop(box, "Description") : undefined)

const startAtTop = (field: HTMLTextAreaElement | null) => {
  if (field === null || document.activeElement === field) return
  field.setSelectionRange(0, 0)
  field.focus({ preventScroll: true })
}

export function Description({
  title,
  body,
  clean,
  sources,
  onTitle,
  onBody,
  onCopy,
  disabled,
}: {
  title: string
  body: string
  /** What of it readers may see: the page shows this. */
  clean: string
  /** The recorded screenshots it names, as they are read. */
  sources: ReadonlyMap<string, string>
  onTitle: (text: string) => void
  onBody: (text: string) => void
  /** Take the text along; left out while the App opens the request itself. */
  onCopy?: () => void
  disabled: boolean
}): ReactElement {
  const [writing, setWriting] = useState(false)
  const [both, setBoth] = useState(false)
  const edit = writing && !disabled
  return (
    <section
      className="cpr-doc"
      aria-label="Title and description"
      data-writing={edit}
      data-both={edit && both}
    >
      <div className="cpr-doc-head">
        <GrowField
          className="cpr-title"
          aria-label="Title"
          placeholder="Title"
          value={title}
          disabled={disabled}
          oneLine
          onValue={onTitle}
        />
        {onCopy ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Copy title and description"
            title="Copy title and description"
            data-testid="cpr-copy"
            onClick={onCopy}
          >
            <CopyIcon aria-hidden="true" />
          </Button>
        ) : null}
        {edit ? (
          <Button
            variant="ghost"
            size="icon-sm"
            className="cpr-both"
            aria-label="Show the page beside it"
            title="Show the page beside it"
            aria-pressed={both}
            onClick={() => setBoth(!both)}
          >
            <Columns2Icon aria-hidden="true" />
          </Button>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          data-testid="cpr-edit"
          onClick={() => setWriting(!edit)}
        >
          {edit ? <CheckIcon aria-hidden="true" /> : <PencilIcon aria-hidden="true" />}
          {edit ? "Done editing" : "Edit"}
        </Button>
      </div>
      <div className="cpr-doc-page" ref={edit ? undefined : scrollPage}>
        {edit ? (
          <GrowField
            className="cpr-source"
            aria-label="Description"
            placeholder="What changes, and why"
            value={body}
            fieldRef={startAtTop}
            onValue={onBody}
          />
        ) : null}
        {edit && !both ? null : (
          // biome-ignore lint/a11y/noStaticElementInteractions: a shortcut for the pointer; Edit is the control.
          // biome-ignore lint/a11y/useKeyWithClickEvents: the same.
          <div
            className="cpr-read"
            data-testid="cpr-read"
            onClick={(event) => {
              if (!disabled && !reads(event)) setWriting(true)
            }}
          >
            {clean ? (
              <MarkdownPreview text={withPictures(clean, (file) => sources.get(file) ?? BLANK)} />
            ) : (
              <p className="text-muted-foreground">No description yet</p>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function Rule({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  const Mark = ok ? CheckIcon : TriangleAlertIcon
  return (
    <li data-ok={ok}>
      <Mark size={13} aria-hidden="true" />
      {children}
    </li>
  )
}

/** What the factory asks of the text, under it, when it asks anything. */
export function WritingRules({
  task,
  title,
  body,
}: {
  task: TaskDetail
  title: string
  body: string
}): ReactElement | null {
  const policy = task.prPolicy
  if (!policy?.maxWords && !policy?.firstPerson && !policy?.noEmDash) return null
  const words = wordCount(body)
  return (
    <ul className="cpr-rules" aria-label="Factory writing rules">
      {policy.maxWords ? (
        <Rule ok={words <= policy.maxWords}>
          {words} of {policy.maxWords} words
        </Rule>
      ) : null}
      {policy.firstPerson ? (
        <Rule ok={!/\b(we|our|us)\b/i.test(`${body} ${title}`)}>Written as I</Rule>
      ) : null}
      {policy.noEmDash ? <Rule ok={!/[–—]/.test(title + body)}>No em or en dashes</Rule> : null}
    </ul>
  )
}
