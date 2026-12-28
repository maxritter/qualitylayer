// Everything about a task that is looked up or done now and then, in one menu at the right end of its
// first row: the open page's own part first, then the task's.

import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CoinsIcon,
  Columns3Icon,
  EllipsisIcon,
  ExternalLinkIcon,
  FactoryIcon,
  FlagIcon,
  FolderOpenIcon,
  GitBranchIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react"
import type { ReactNode, RefObject } from "react"
import { toast } from "sonner"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Api, TaskDetail } from "../api.ts"
import type { TaskCards } from "../board/use-task-card.ts"
import { routeHash } from "../hooks-route-hash.ts"
import { offersHostActions } from "../machines/framed.ts"
import { MenuEntry, MenuHead } from "./bar-menu.tsx"
import { useMenuRows } from "./bar-slots.tsx"
import { factoryFacts, ownValues, pinnedDigest } from "./factory-facts.ts"

/** The panels the menu opens over the page. */
export type MenuPanel = "cost" | "delete"

const failed = (cause: unknown) =>
  toast.error(cause instanceof Error ? cause.message : String(cause))

const showTaskFolder = (api: Pick<Api, "openFile">, task: string) =>
  api
    .openFile(task, ".", "folder")
    .then(() => toast.success("Showed the task folder"))
    .catch(failed)

/** The card that stands for the task, or the way to give it one. */
function BoardEntries({
  board: { cards, add },
  onBoard,
}: {
  board: TaskCards
  onBoard: (card?: string) => void
}) {
  if (cards.length === 0)
    return add === undefined ? null : (
      <MenuEntry
        icon={<PlusIcon aria-hidden="true" />}
        onClick={() => void add().then(onBoard, failed)}
      >
        Add to the Board
      </MenuEntry>
    )
  return cards.map(({ id, title }) => (
    <MenuEntry
      key={id}
      icon={<Columns3Icon aria-hidden="true" />}
      note={id}
      title={title}
      onClick={() => onBoard(id)}
    >
      Open on the Board
    </MenuEntry>
  ))
}

/** The factory the task runs on, with the values and the version its run is pinned to. */
function FactoryEntry({ task }: { task: TaskDetail }) {
  // A review on its own never had a factory: there is nothing to name.
  if (task.type === "review") return null
  const { id, name, note, about, classic } = factoryFacts(task)
  const digest = pinnedDigest(task)
  const address = routeHash({
    view: "factories",
    project: task.project,
    ...(id ? { factoryId: id } : {}),
  })
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid="task-factory">
        <FactoryIcon aria-hidden="true" />
        Factory
        <span className="tb-menu-note">{note}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="tb-menu tb-factory">
        <div className="tb-factory-facts">
          <b>{name}</b>
          <span>{about}</span>
          <dl>
            {ownValues(task).map(({ key, label, value }) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {digest ? (
            <span className="tb-digest">
              Pinned · <code>{digest}</code>
            </span>
          ) : null}
        </div>
        <DropdownMenuSeparator />
        <MenuEntry
          icon={<ExternalLinkIcon aria-hidden="true" />}
          onClick={() => {
            window.location.hash = address
          }}
        >
          {classic ? "Browse factories" : "Open factory"}
        </MenuEntry>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

function Lifecycle({
  archived,
  busy,
  onArchive,
  onDelete,
}: {
  archived: boolean
  busy: boolean
  onArchive: () => void
  onDelete: () => void
}) {
  const Icon = archived ? ArchiveRestoreIcon : ArchiveIcon
  return (
    <>
      <DropdownMenuSeparator />
      <MenuEntry icon={<Icon aria-hidden="true" />} disabled={busy} onClick={onArchive}>
        {archived ? "Restore" : "Archive"}
      </MenuEntry>
      <MenuEntry
        icon={<Trash2Icon aria-hidden="true" />}
        variant="destructive"
        disabled={busy}
        onClick={onDelete}
      >
        Delete…
      </MenuEntry>
    </>
  )
}

export type TaskMoreMenuProps = {
  task: TaskDetail
  api: Pick<Api, "openFile">
  busy: boolean
  triggerRef: RefObject<HTMLButtonElement | null>
  board?: TaskCards | undefined
  onBoard?: ((card?: string) => void) | undefined
  /** What it cost so far, in words; absent until that is known. */
  cost?: string | undefined
  /** The open page's own part, and what that page is called there. */
  page?: ReactNode
  pageName?: string
  onCopy: (text: string, note: string) => void
  onPanel: (panel: MenuPanel) => void
  onArchive: () => void
  /** Offered while an approved change waits for its merge: Git cannot see a squash merge. */
  onMarkMerged?: (() => void) | undefined
}

function TaskPart({
  task,
  api,
  busy,
  board,
  onBoard,
  cost,
  onCopy,
  onPanel,
  onMarkMerged,
}: Omit<TaskMoreMenuProps, "triggerRef" | "page" | "pageName" | "onArchive">) {
  const { branch } = task
  const moment = useMenuRows("moment")
  return (
    <>
      <MenuHead>This task</MenuHead>
      {moment}
      {onMarkMerged ? (
        <MenuEntry icon={<FlagIcon aria-hidden="true" />} disabled={busy} onClick={onMarkMerged}>
          Mark as merged
        </MenuEntry>
      ) : null}
      {board && onBoard ? <BoardEntries board={board} onBoard={onBoard} /> : null}
      {branch ? (
        <MenuEntry
          icon={<GitBranchIcon aria-hidden="true" />}
          note={branch}
          onClick={() => onCopy(branch, "Copied the branch name")}
        >
          Copy branch name
        </MenuEntry>
      ) : null}
      <FactoryEntry task={task} />
      <MenuEntry
        icon={<CoinsIcon aria-hidden="true" />}
        note={cost}
        onClick={() => onPanel("cost")}
      >
        What it cost
      </MenuEntry>
      {offersHostActions() ? (
        <MenuEntry
          icon={<FolderOpenIcon aria-hidden="true" />}
          onClick={() => void showTaskFolder(api, task.id)}
        >
          Show task folder
        </MenuEntry>
      ) : null}
    </>
  )
}

export function TaskMoreMenu({
  triggerRef,
  page,
  pageName = "This page",
  onArchive,
  ...part
}: TaskMoreMenuProps) {
  // Read here and not above: what the page puts in draws this menu again, and nothing else.
  const own = useMenuRows("menu")
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            ref={triggerRef}
            className="tb-ic"
            data-testid="task-more"
            aria-label="More"
            title="More: this page and this task"
          />
        }
      >
        <EllipsisIcon size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="tb-menu">
        {page || own ? (
          <>
            <MenuHead>{pageName}</MenuHead>
            {page}
            {own}
            <DropdownMenuSeparator />
          </>
        ) : null}
        <TaskPart {...part} />
        <Lifecycle
          archived={part.task.archived === true}
          busy={part.busy}
          onArchive={onArchive}
          onDelete={() => part.onPanel("delete")}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
