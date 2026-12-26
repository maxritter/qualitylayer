// ⌘K: one box for actions, projects, tasks and the open task's files. Actions come first and name
// their keys; projects answer ⌘1 to ⌘9 while the box is open; tasks carry their agent's mark. `›`
// at the start shows actions only, `/` the open task's files. It also finds a task by what its plan
// says (the server's search). ↑ ↓ move, Enter opens, Esc closes. It opens from the sidebar's
// search field and from ⌘K or Ctrl+K anywhere (command-keys.ts).

import { cn } from "cn"
import { SearchIcon, XIcon } from "lucide-react"
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { FindResult, Project, TaskSummary } from "../api.ts"
import type { Route } from "../hooks.ts"
import { agentInfo, type TaskFilter } from "../model.ts"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { ProjectTile } from "../sidebar/ProjectTile.tsx"
import {
  carryOut,
  groupRows,
  headingOf,
  keyAction,
  placeholderOf,
  useBuiltInFactories,
  useContentSearch,
  useTaskFiles,
} from "./command-box-state.ts"
import { commandRows } from "./command-entries.ts"
import type { FileEntry } from "./command-files.ts"
import { inDesktopApp, onMac } from "./command-keys.ts"
import { openTaskId, parseQuery } from "./command-query.ts"
import type { Act, CommandFactory, CommandRow, Lead } from "./command-types.ts"
import { AgentMark, FileIcon } from "./marks/index.ts"
import { WhoMark } from "./WhoMark.tsx"

function LeadMark({ lead }: { lead: Lead }): ReactNode {
  switch (lead.kind) {
    case "icon":
      return <lead.icon className="size-4" aria-hidden="true" />
    case "project":
      return <ProjectTile letters={lead.project.letters} color={lead.project.color} size="row" />
    case "mark":
      return <WhoMark who={lead.who} />
    case "file":
      return <FileIcon path={lead.path} size={16} />
  }
}

/** The text a row shows in full when its line is cut: the label and what follows it. */
const fullText = (row: CommandRow): string =>
  row.sub !== undefined ? `${row.label} · ${row.sub}` : row.label

function ResultRow({
  row,
  id,
  selected,
  onHover,
  onChoose,
}: {
  row: CommandRow
  id: string
  selected: boolean
  onHover: () => void
  onChoose: () => void
}) {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the input owns the keyboard (arrows and Enter pick the active option)
    <div
      id={id}
      role="option"
      tabIndex={-1}
      aria-selected={selected}
      className="q-cmd-row"
      title={fullText(row)}
      onMouseMove={onHover}
      onClick={onChoose}
    >
      <span className="q-cmd-lead">
        <LeadMark lead={row.lead} />
      </span>
      <span className="q-cmd-main">
        <span className="q-cmd-label">{row.label}</span>
        {row.sub !== undefined ? (
          <span className={cn("q-cmd-sub", row.group === "Tasks" && "whole")}>{row.sub}</span>
        ) : null}
      </span>
      <span className="q-cmd-end">
        {row.agent !== undefined ? (
          <AgentMark agent={row.agent} size={16} title={agentInfo(row.agent).name} />
        ) : null}
        {row.tile !== undefined ? (
          <ProjectTile
            letters={row.tile.letters}
            color={row.tile.color}
            size="row"
            label={row.tile.label}
          />
        ) : null}
        {row.keys !== undefined ? <kbd className="q-cmd-keys">{row.keys}</kbd> : null}
      </span>
    </div>
  )
}

function Hint({ children, keys }: { children: string; keys: string[] }) {
  return (
    <span className="q-cmd-hint">
      {keys.map((key) => (
        <kbd key={key} className="q-cmd-keys">
          {key}
        </kbd>
      ))}{" "}
      {children}
    </span>
  )
}

function Footer({
  taskOpen,
  reset,
  showReset,
}: {
  taskOpen: boolean
  reset: () => void
  showReset: boolean
}) {
  return (
    <div className="q-cmd-foot" data-testid="command-foot">
      {showReset ? (
        <button type="button" className="q-link inline-flex items-center gap-1" onClick={reset}>
          <XIcon size={14} aria-hidden="true" /> Clear search
        </button>
      ) : (
        <>
          <Hint keys={["↑", "↓"]}>Move</Hint>
          <Hint keys={["↵"]}>Open</Hint>
          <Hint keys={["›"]}>Actions only</Hint>
          {taskOpen ? <Hint keys={["/"]}>Files</Hint> : null}
        </>
      )}
      <span className="q-cmd-spacer" />
      <Hint keys={["esc"]}>Close</Hint>
    </div>
  )
}

/** The grouped rows; `at` is the chosen one. Nothing found says so. */
function ResultList({
  id,
  rows,
  at,
  empty,
  heading,
  onHover,
  onChoose,
}: {
  id: string
  rows: CommandRow[]
  at: number
  empty: string
  heading: (group: CommandRow["group"]) => string
  onHover: (index: number) => void
  onChoose: (row: CommandRow) => void
}) {
  return (
    <div className="q-cmd-list" role="listbox" id={id} aria-label="Results">
      {rows.length === 0 ? <p className="q-cmd-empty m-0">{empty}</p> : null}
      {groupRows(rows).map(({ group, rows: inGroup }) => (
        // biome-ignore lint/a11y/useSemanticElements: a listbox's groups are role=group; a fieldset brings a border and legend layout it must not have
        <div key={group} role="group" aria-labelledby={`${id}-${group}`}>
          <div className="q-cmd-head" id={`${id}-${group}`}>
            {heading(group)}
          </div>
          {inGroup.map((row) => {
            const index = rows.indexOf(row)
            return (
              <ResultRow
                key={row.id}
                row={row}
                id={`${id}-${index}`}
                selected={index === at}
                onHover={() => onHover(index)}
                onChoose={() => onChoose(row)}
              />
            )
          })}
        </div>
      ))}
    </div>
  )
}

/** What an opening starts with: the file finder's "/" means nothing where no task is open. */
const openingQuery = (start: string, taskOpen: boolean): string =>
  taskOpen || !start.startsWith("/") ? start : ""

/** The box's input: it keeps the focus and names the chosen row as its active option. */
function SearchField({
  field,
  list,
  option,
  placeholder,
  value,
  onType,
  onKeyDown,
}: {
  field: RefObject<HTMLInputElement | null>
  list: string
  option: string | undefined
  placeholder: string
  value: string
  onType: (value: string) => void
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
}) {
  return (
    <div className="q-cmd-input">
      <SearchIcon className="size-4 flex-none text-muted-foreground" aria-hidden="true" />
      <input
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={list}
        aria-activedescendant={option}
        ref={field}
        aria-label="Search or jump"
        placeholder={placeholder}
        value={value}
        onChange={(event) => onType(event.target.value)}
        onKeyDown={onKeyDown}
      />
    </div>
  )
}

export function CommandBox({
  open,
  onOpenChange,
  tasks,
  projects,
  onSearch,
  go,
  filter,
  onFilter,
  onFeedback,
  route = { view: "home" },
  start = "",
  theme = "light",
  onToggleTheme,
  onNewTask,
  loadFiles,
  loadFactories,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tasks: TaskSummary[]
  projects: Project[]
  onSearch: (q: string) => Promise<FindResult[]>
  go: (route: Route) => void
  filter: TaskFilter
  onFilter: (patch: Partial<TaskFilter>) => void
  /** Send feedback: the sheet the sidebar's Feedback button opens. */
  onFeedback?: () => void
  /** The page the person is on: its own entry is not offered, and a task adds its files. */
  route?: Route
  /** What the box starts with when it opens: "/" for the file finder. */
  start?: string
  theme?: "light" | "dark"
  onToggleTheme?: () => void
  /** A new task, in this project; "" asks for the project in the new-task sheet. */
  onNewTask?: (project: string) => void
  /** The open task's files, read when the box is asked for them. */
  loadFiles?: (taskId: string) => Promise<FileEntry[]>
  /** The built-in blueprints, read when the box opens. */
  loadFactories?: () => Promise<readonly CommandFactory[]>
}) {
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const list = useId()
  const looks = useProjectLooks()
  const openId = openTaskId(route)
  const { found, ask, clear } = useContentSearch(onSearch)
  const { mode, term } = parseQuery(query, openId !== null)
  const files = useTaskFiles(
    open,
    openId !== null && (mode === "files" || term.length >= 2),
    openId,
    loadFiles,
  )
  const factories = useBuiltInFactories(open, loadFactories)

  // Each opening starts clean: what the caller asks for typed, the first entry chosen.
  useEffect(() => {
    if (!open) return
    setQuery(openingQuery(start, openId !== null))
    clear()
    setActive(0)
  }, [open, start, openId, clear])

  const type = (value: string) => {
    setQuery(value)
    setActive(0)
    ask(value)
  }

  const rows = useMemo(
    () =>
      commandRows({
        query,
        route,
        tasks,
        projects,
        looks,
        found,
        files,
        factories,
        filter,
        theme,
        report: onFeedback !== undefined,
        mac: onMac(),
        desktop: inDesktopApp(),
      }),
    [query, route, tasks, projects, looks, found, files, factories, filter, theme, onFeedback],
  )

  const choose = (act: Act) => {
    if (act.type === "findFile") {
      setQuery("/")
      setActive(0)
      return
    }
    onOpenChange(false)
    carryOut(act, { go, onFilter, onFeedback, onToggleTheme, onNewTask })
  }

  const clamped = Math.min(active, Math.max(0, rows.length - 1))
  // The arrow keys move through a list taller than its box: the chosen option stays in view.
  useEffect(() => {
    document.getElementById(`${list}-${clamped}`)?.scrollIntoView?.({ block: "nearest" })
  }, [list, clamped])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const key = keyAction(event, rows, clamped, openId !== null)
    if (key === null) return
    event.preventDefault()
    // A chord is the box's own: it does not reach the page's listener too.
    if (key.chord) event.stopPropagation()
    if (key.move !== undefined)
      setActive((clamped + key.move + rows.length) % Math.max(1, rows.length))
    if (key.act !== undefined) choose(key.act)
  }

  const taskTitle = tasks.find((t) => t.id === openId)?.title

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        overlayClassName="z-(--ql-z-command)"
        className="top-[12vh] z-(--ql-z-command) w-[min(600px,calc(100%-2rem))] max-w-none translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">Search or jump</DialogTitle>
        <DialogDescription className="sr-only">
          Find an action, a project, a task by name or by what its plan says, or a file of the open
          task.
        </DialogDescription>
        <div className="q-cmd-box" data-testid="command-box">
          <SearchField
            field={input}
            list={list}
            option={rows[clamped] !== undefined ? `${list}-${clamped}` : undefined}
            placeholder={placeholderOf(mode, openId !== null)}
            value={query}
            onType={type}
            onKeyDown={onKeyDown}
          />
          <ResultList
            id={list}
            rows={rows}
            at={clamped}
            empty={`Nothing matches “${term}”. Try a project name, a step or a file.`}
            heading={(group) => headingOf(group, mode, taskTitle)}
            onHover={setActive}
            onChoose={(row) => choose(row.act)}
          />
          <Footer
            taskOpen={openId !== null}
            showReset={rows.length === 0 && Boolean(query)}
            reset={() => {
              type("")
              input.current?.focus()
            }}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
