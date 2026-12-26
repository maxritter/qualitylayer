// Edit's tools, in the place of the page's own while it is edited: on a stop's title row and in an
// artifact's bar alike. The words go first where the room is short, then alignment and space share one
// menu (edit-tools.css); Undo, Redo, how much changed and Done always stand. Beside its variations the
// page's own tools are away: each variation brings its own.

import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  CheckIcon,
  CopyPlusIcon,
  HistoryIcon,
  type LucideIcon,
  MoveVerticalIcon,
  Redo2Icon,
  TypeIcon,
  Undo2Icon,
} from "lucide-react"
import type { ReactElement, ReactNode } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { PageEditor } from "./use-page-editor.ts"
import "./edit-tools.css"

const ALIGNMENTS = [
  { value: "left", label: "Align left", Icon: AlignLeftIcon },
  { value: "center", label: "Align center", Icon: AlignCenterIcon },
  { value: "right", label: "Align right", Icon: AlignRightIcon },
] as const

/** Steps of the space above a text, in page pixels. */
const SPACES = [0, 8, 16, 24, 40, 64, 96] as const
const FIRST = "Click a text on the page first"

function Tool({
  Icon,
  label,
  word,
  title = label,
  ...button
}: {
  Icon: LucideIcon
  label: string
  /** Said beside the icon while there is room. */
  word?: ReactNode
  title?: string
  disabled?: boolean
  onClick?: () => void
  "aria-pressed"?: boolean
  "data-testid"?: string
}) {
  return (
    <button type="button" className="q-btn sm" aria-label={label} title={title} {...button}>
      <Icon className="size-3.5" aria-hidden="true" />
      {word === undefined ? null : <span className="edit-word">{word}</span>}
    </button>
  )
}

const Line = () => <span className="edit-line" aria-hidden="true" />

function SpaceItems({ editor, inset = false }: { editor: PageEditor; inset?: boolean }) {
  const { space: now, spaceBy = "margin-top" } = editor.chosen ?? {}
  return SPACES.map((space) => (
    <DropdownMenuItem
      key={space}
      {...(inset ? { inset } : {})}
      role="menuitemradio"
      aria-checked={space === now}
      disabled={editor.chosen?.canSpace !== true}
      onClick={() => editor.look(spaceBy, `${space}px`)}
    >
      {space === 0 ? "No space above" : `${space} px above`}
      {space === now ? <CheckIcon className="ml-auto" aria-hidden="true" /> : null}
    </DropdownMenuItem>
  ))
}

function Menu({
  trigger,
  children,
}: {
  trigger: ReactElement<Record<string, unknown>>
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align="start" className="w-48">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Alignment and the space above, for the text that is chosen. */
function Format({ editor }: { editor: PageEditor }) {
  const { chosen, look } = editor
  const align = chosen?.canAlign === true
  const space = chosen?.canSpace === true
  return (
    <>
      <span className="edit-format">
        {ALIGNMENTS.map(({ value, label, Icon }) => (
          <Tool
            key={value}
            Icon={Icon}
            label={label}
            title={chosen === null ? FIRST : label}
            disabled={!align}
            aria-pressed={align && chosen.align === value}
            onClick={() => look("text-align", value)}
          />
        ))}
        <Menu
          trigger={
            <Tool
              Icon={MoveVerticalIcon}
              label="Space above"
              word="Space above"
              title={chosen === null ? FIRST : "The space above this text"}
              disabled={!space}
              data-testid="edit-space"
            />
          }
        >
          <SpaceItems editor={editor} />
        </Menu>
      </span>
      <span className="edit-format-menu">
        <Menu
          trigger={
            <Tool
              Icon={TypeIcon}
              label="Alignment and space"
              title={chosen === null ? FIRST : "Alignment and space"}
              disabled={!align && !space}
              data-testid="edit-format"
            />
          }
        >
          {ALIGNMENTS.map(({ value, label, Icon }) => (
            <DropdownMenuItem
              key={value}
              role="menuitemradio"
              aria-checked={chosen?.align === value}
              disabled={!align}
              onClick={() => look("text-align", value)}
            >
              <Icon aria-hidden="true" />
              {label}
              {chosen?.align === value ? (
                <CheckIcon className="ml-auto" aria-hidden="true" />
              ) : null}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <SpaceItems editor={editor} inset />
        </Menu>
      </span>
    </>
  )
}

function PageTools({ editor }: { editor: PageEditor }) {
  const { canUndo, canRedo, undo, redo } = editor
  return (
    <>
      <Tool Icon={Undo2Icon} label="Undo" disabled={!canUndo} onClick={undo} />
      <Tool Icon={Redo2Icon} label="Redo" disabled={!canRedo} onClick={redo} />
      <Line />
      <Format editor={editor} />
      <Line />
    </>
  )
}

/** How to begin, and once something changed how much: quiet words in one place, so no tool moves. */
function Said({ changes, chosen, view }: PageEditor) {
  if (changes > 0)
    return (
      <>
        {changes}
        <span>{changes === 1 ? " change" : " changes"}</span>
      </>
    )
  return chosen === null && view === "page" ? <span>Click a text</span> : null
}

export function EditTools({
  editor,
  variations = 0,
  onSource,
}: {
  editor: PageEditor
  /** How many variations the page has. */
  variations?: number
  /** Opens the page's source and its earlier versions; absent where the files are not at hand. */
  onSource: (() => void) | undefined
}) {
  const { view, setView, changes, finishing } = editor
  const onPage = view === "page"
  return (
    <div className="edit-tools" role="toolbar" aria-label="Edit the page" data-testid="edit-tools">
      {onPage ? <PageTools editor={editor} /> : null}
      <Tool
        Icon={CopyPlusIcon}
        label="Variations"
        word={variations > 0 ? `Variations ${variations}` : "Variations"}
        title="Try another version beside the page and compare"
        aria-pressed={!onPage}
        data-testid="edit-variations"
        onClick={() => setView(onPage ? "variations" : "page")}
      />
      <Tool
        Icon={HistoryIcon}
        label="Source and history"
        word="Source and history"
        title={
          onSource
            ? "The page's source, and every earlier version of it"
            : "Source and history are in the App"
        }
        disabled={onSource === undefined}
        data-testid="edit-source"
        onClick={onSource}
      />
      <output className="edit-count" data-testid="edit-count">
        <Said {...editor} />
      </output>
      <button
        type="button"
        className="q-btn sm primary"
        disabled={finishing}
        data-testid="edit-done"
        title={changes > 0 ? "Keep your changes and tell the agent" : "Stop editing"}
        onClick={() => void editor.done()}
      >
        <CheckIcon className="size-3.5" aria-hidden="true" />
        Done
      </button>
    </div>
  )
}
