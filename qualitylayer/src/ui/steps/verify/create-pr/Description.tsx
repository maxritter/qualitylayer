// The pull request's text in the sheet: its description to write, read or both, and the factory's
// writing rules when it has any.

import { Columns2Icon, EyeIcon, PencilIcon } from "lucide-react"
import { type ReactElement, useId, useState } from "react"
import { withPictures } from "../../../../core/ship/pr-picture-names.ts"
import { wordCount } from "../../../../core/ship/publish-choices.ts"
import type { TaskDetail } from "../../../api.ts"
import { Segmented } from "../../../Segmented.tsx"
import { MarkdownPreview } from "../../../shell/MarkdownPreview.tsx"
import { BLANK } from "../../evidence-pictures.ts"

type View = "preview" | "write" | "split"

const VIEWS = [
  { id: "preview" as const, label: "Preview", icon: <EyeIcon aria-hidden="true" /> },
  { id: "write" as const, label: "Write", icon: <PencilIcon aria-hidden="true" /> },
  { id: "split" as const, label: "Split", icon: <Columns2Icon aria-hidden="true" /> },
]

export function Description({
  body,
  clean,
  sources,
  onBody,
  disabled,
}: {
  body: string
  /** What of it readers may see: the preview shows this. */
  clean: string
  /** The recorded screenshots it names, as they are read. */
  sources: ReadonlyMap<string, string>
  onBody: (text: string) => void
  disabled: boolean
}): ReactElement {
  const id = useId()
  const [view, setView] = useState<View>("split")
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center">
        <label className="mr-auto font-medium" htmlFor={id}>
          Description
        </label>
        <Segmented value={view} options={VIEWS} onChange={setView} label="Show" size="sm" />
      </div>
      <div className="flex h-[min(34vh,360px)] shrink-0 gap-3">
        <textarea
          id={id}
          hidden={view === "preview"}
          style={{ display: view === "preview" ? "none" : "block" }}
          className="cpr-textarea min-w-0 flex-1"
          value={body}
          disabled={disabled}
          onChange={(event) => onBody(event.target.value)}
        />
        <div
          hidden={view === "write"}
          className="min-w-0 flex-1 overflow-auto rounded-lg border border-line p-4"
        >
          <MarkdownPreview text={withPictures(clean, (file) => sources.get(file) ?? BLANK)} />
        </div>
      </div>
    </div>
  )
}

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
        <li data-ok={words <= policy.maxWords}>
          {words} of {policy.maxWords} words
        </li>
      ) : null}
      {policy.firstPerson ? (
        <li data-ok={!/\b(we|our|us)\b/i.test(`${body} ${title}`)}>Written as I</li>
      ) : null}
      {policy.noEmDash ? <li data-ok={!/[–—]/.test(title + body)}>No em or en dashes</li> : null}
    </ul>
  )
}
