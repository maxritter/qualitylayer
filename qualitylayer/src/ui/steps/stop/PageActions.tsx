// What a person can do with a stop's page: Edit, Share and its sections in the task's second row, the rare
// things in its ⋯ menu. While the page is edited, Edit's own tools stand in the row's place.

import {
  ArrowLeftIcon,
  ColumnsIcon,
  CopyPlusIcon,
  HistoryIcon,
  PencilIcon,
  PinIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { EditActions } from "../../artifact/edit/EditActions.tsx"
import type { EditSends } from "../../artifact/edit/edit-notes.ts"
import type { PageEditor } from "../../artifact/edit/use-page-editor.ts"
import { OutlineButton } from "../../reader/DocOutline.tsx"
import { MenuEntry } from "../../shell/bar-menu.tsx"
import { BarMenu } from "../../shell/bar-slots.tsx"
import type { DrawnPageHandle } from "./DrawnPage.tsx"
import type { StopToolParts } from "./StopTools.tsx"

export type OutlineEntry = { text: string; run: () => boolean }

/** What can be opened beside the page; absent where it cannot be there. */
export type PageBeside = {
  compare?: (() => void) | undefined
  variations?: (() => void) | undefined
  source?: (() => void) | undefined
  /** Saves a copy of the page to the Library. */
  save?: (() => void) | undefined
  /** Set while the variations stand in the page's place: back to it. */
  back?: (() => void) | undefined
}

function Sections({ path, outline }: { path: string; outline: readonly OutlineEntry[] }) {
  if (outline.length <= 2) return null
  return (
    <OutlineButton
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

function PageRows({
  compare,
  variations,
  source,
  save,
  count,
  editing,
}: PageBeside & { count: number; editing: boolean }) {
  return (
    <>
      {compare ? (
        <MenuEntry
          icon={<ColumnsIcon aria-hidden="true" />}
          title="The page as you last saw it beside the page as it is now"
          data-testid="stop-compare-open"
          onClick={compare}
        >
          Compare with what I last saw
        </MenuEntry>
      ) : null}
      {variations && (count === 0 || editing) ? (
        <MenuEntry
          icon={<CopyPlusIcon aria-hidden="true" />}
          title="Another version beside the page, to compare"
          note={count > 0 ? String(count) : undefined}
          data-testid="stop-variations-open"
          onClick={variations}
        >
          {count > 0 ? "Variations" : "Try a variation"}
        </MenuEntry>
      ) : null}
      {source ? (
        <MenuEntry
          icon={<HistoryIcon aria-hidden="true" />}
          title="The page's source, and every earlier version of it"
          data-testid="stop-source-open"
          onClick={source}
        >
          Source and history
        </MenuEntry>
      ) : null}
      {save ? (
        <MenuEntry
          icon={<PinIcon aria-hidden="true" />}
          title="A copy of this page as an artifact of the project"
          data-testid="stop-save-open"
          onClick={save}
        >
          Save to library…
        </MenuEntry>
      ) : null}
    </>
  )
}

/** While the page is edited, Edit ends first: its agent hears of the edits, and unsent comments stay. */
function afterEdit(editor: PageEditor | null, beside: PageBeside): PageBeside {
  if (editor?.on !== true) return beside
  const ended = (open: (() => void) | undefined) =>
    open && (() => void editor.rest().then((over) => over && open()))
  return {
    compare: ended(beside.compare),
    variations: ended(beside.variations),
    source: ended(beside.source),
    save: ended(beside.save),
  }
}

export function PageActions({
  file,
  drawn,
  outline,
  tools,
  beside,
  variations,
  comments,
  kept,
  sends,
}: {
  /** The drawn page; null where the stop is a document. */
  file: string | null
  drawn: DrawnPageHandle | null
  outline: readonly OutlineEntry[]
  tools: StopToolParts
  beside: PageBeside
  /** How many variations the page has. */
  variations: number
  /** The comments that wait to be sent. */
  comments: number
  /** Those among them that go with the decision already. */
  kept: number
  sends: EditSends
}) {
  const editor = drawn?.editor ?? null
  const editing = editor?.on === true
  // The menu stays the same while the page is edited; only the row gives its place to Edit's tools.
  const menu = (
    <>
      <BarMenu id="page" rank={2}>
        <PageRows {...afterEdit(editor, beside)} count={variations} editing={editing} />
      </BarMenu>
      {tools.copy}
    </>
  )
  if (editing)
    return (
      <>
        {menu}
        <EditActions editor={editor} comments={comments} kept={kept} sends={sends} />
      </>
    )
  if (beside.back)
    return (
      <>
        {menu}
        <Button
          size="sm"
          variant="ghost"
          title="Leave the variations"
          data-testid="stop-variations-close"
          onClick={beside.back}
        >
          <ArrowLeftIcon size={14} aria-hidden="true" />
          Back to the page
        </Button>
        {tools.share}
      </>
    )
  return (
    <>
      {menu}
      {variations > 0 && beside.variations ? (
        <Button
          size="sm"
          variant="ghost"
          title="Its variations, beside each other"
          data-testid="stop-variations-open"
          onClick={beside.variations}
        >
          <CopyPlusIcon size={14} aria-hidden="true" />
          <span className="tb-w2">Variations</span> {variations}
        </Button>
      ) : null}
      {editor === null ? null : (
        <Button
          size="sm"
          variant="ghost"
          title="Edit: rewrite it, or tell the agent what to change"
          data-testid="stop-edit"
          onClick={editor.start}
        >
          <PencilIcon size={14} aria-hidden="true" />
          <span className="tb-w2">Edit</span>
        </Button>
      )}
      {tools.share}
      {file === null ? null : <Sections path={file} outline={outline} />}
    </>
  )
}
