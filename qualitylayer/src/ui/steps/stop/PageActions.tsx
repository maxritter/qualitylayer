// The tools beside a stop's title, for the page on the screen: Memory, Compare, Annotate, Edit, Copy,
// Share and its sections. While the page is edited Edit's own tools stand in their place.

import { ColumnsIcon, MessageSquarePlusIcon, PencilIcon } from "lucide-react"
import type { ReactNode } from "react"
import type { StopPage as StopPageRecord } from "../../../core/stop/types.ts"
import { EditTools } from "../../artifact/edit/EditTools.tsx"
import type { PageEditor } from "../../artifact/edit/use-page-editor.ts"
import { OutlineButton } from "../../reader/DocOutline.tsx"
import { RareTools } from "../StageTools.tsx"
import type { DrawnPageHandle } from "./DrawnPage.tsx"
import type { StopToolParts } from "./StopTools.tsx"

export type OutlineEntry = { text: string; run: () => boolean }

function CompareButton({ onCompare }: { onCompare: () => void }) {
  return (
    <button
      type="button"
      className="q-btn sm"
      data-testid="stop-compare-open"
      title="Compare: the page as you last saw it beside the page as it is now"
      onClick={onCompare}
    >
      <ColumnsIcon className="size-3.5" aria-hidden="true" />
      <span className="stop-word">Compare</span>
    </button>
  )
}

function AnnotateButton({ on, toggle }: NonNullable<DrawnPageHandle["annotate"]>) {
  return (
    <button
      type="button"
      className="q-btn sm"
      aria-pressed={on}
      data-testid="stop-annotate"
      title="Annotate: select anything on the page and say what should change"
      onClick={toggle}
    >
      <MessageSquarePlusIcon className="size-3.5" aria-hidden="true" />
      <span className="stop-word">Annotate</span>
    </button>
  )
}

function EditButton({ editor }: { editor: PageEditor }) {
  return (
    <button
      type="button"
      className="q-btn sm"
      data-testid="stop-edit"
      title="Edit: change the words on the page yourself"
      onClick={editor.start}
    >
      <PencilIcon className="size-3.5" aria-hidden="true" />
      <span className="stop-word">Edit</span>
    </button>
  )
}

function Sections({ path, outline }: { path: string; outline: readonly OutlineEntry[] }) {
  if (outline.length <= 2) return null
  return (
    <OutlineButton
      always
      path={path}
      entries={outline.map(({ text }, at) => ({
        level: 2,
        text,
        slug: String(at),
        key: String(at),
      }))}
      active={null}
      onJump={(slug) => outline[Number(slug)]?.run() ?? false}
    />
  )
}

export function PageActions({
  page,
  drawn,
  outline,
  memory,
  tools,
  variations,
  onCompare,
  onSource,
}: {
  page: StopPageRecord | null
  drawn: DrawnPageHandle | null
  outline: readonly OutlineEntry[]
  memory: ReactNode
  tools: StopToolParts
  variations: number
  /** Absent where earlier copies cannot be read. */
  onCompare: (() => void) | undefined
  onSource: (() => void) | undefined
}) {
  const editor = drawn?.editor ?? null
  if (editor?.on) return <EditTools editor={editor} variations={variations} onSource={onSource} />
  return (
    <>
      <RareTools>
        {memory}
        {page?.compare && onCompare !== undefined ? <CompareButton onCompare={onCompare} /> : null}
        {tools.copy}
      </RareTools>
      {drawn?.annotate ? <AnnotateButton {...drawn.annotate} /> : null}
      {editor === null ? null : <EditButton editor={editor} />}
      {tools.share}
      {page === null ? null : <Sections path={page.file} outline={outline} />}
    </>
  )
}
