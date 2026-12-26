// What the command box does, apart from how it looks: carrying out a chosen row, what a key means
// in the box, the server's search of the plans for the typed words, and the open task's files.

import { useCallback, useEffect, useRef, useState } from "react"
import type { FindResult } from "../api.ts"
import type { Route } from "../hooks.ts"
import type { TaskFilter } from "../model.ts"
import { openReviewWorkspace } from "../review-workspace/open.ts"
import type { FileEntry } from "./command-files.ts"
import { CHORD, pressed } from "./command-keys.ts"
import type { Mode } from "./command-query.ts"
import type { Act, CommandFactory, CommandRow, Group } from "./command-types.ts"

/** What choosing a row asks of the App. */
type Handlers = {
  go: (route: Route) => void
  onFilter: (patch: Partial<TaskFilter>) => void
  onFeedback?: () => void
  onToggleTheme?: () => void
  onNewTask?: (project: string) => void
}

export function carryOut(act: Act, on: Handlers): void {
  const home = () => on.go({ view: "home" })
  switch (act.type) {
    case "go":
      on.go(act.route)
      break
    case "newTask":
      on.onNewTask?.(act.project)
      break
    case "project":
      on.onFilter({ project: act.id, need: "", agent: "" })
      home()
      break
    case "needsYou":
      on.onFilter({ need: "you" })
      home()
      break
    case "everyTask":
      on.onFilter({ need: "", agent: "", project: "" })
      break
    case "theme":
      on.onToggleTheme?.()
      break
    case "report":
      on.onFeedback?.()
      break
    case "reviewFile":
      openReviewWorkspace(act.task, act.file)
      break
    case "findFile":
      break
  }
}

/** What a key does in the box: move the chosen row, or choose something. Null leaves the key alone. */
type KeyAction = { move?: number; act?: Act; chord?: boolean }

export function keyAction(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
  rows: CommandRow[],
  at: number,
  taskOpen: boolean,
): KeyAction | null {
  const move = { ArrowDown: 1, ArrowUp: -1 }[event.key as "ArrowDown" | "ArrowUp"]
  if (move !== undefined) return { move }
  if (event.key === "Enter") return { act: rows[at]?.act }
  // ⌘1 to ⌘9 pick the project in that row; ⌘P is the file finder while a task is open.
  const project = rows.find((row) => row.chord !== undefined && pressed(event, row.chord))
  const finder: Act | undefined =
    taskOpen && pressed(event, CHORD.file) ? { type: "findFile" } : undefined
  const chosen = project?.act ?? finder
  if (chosen !== undefined) return { act: chosen, chord: true }
  // ⌘1 to ⌘9 belong to the box while it is open, even where no project has that number.
  return /^[1-9]$/.test(event.key) && pressed(event, { key: event.key }) ? { chord: true } : null
}

/** What the server finds in the plans for the words typed: only the last question's answer counts. */
export function useContentSearch(onSearch: (q: string) => Promise<FindResult[]>) {
  const [found, setFound] = useState<FindResult[]>([])
  const reads = useRef(0)
  const ask = (value: string) => {
    const read = ++reads.current
    if (value.trim().length < 2) return setFound([])
    // A failed search leaves the local matches.
    Promise.resolve()
      .then(() => onSearch(value.trim()))
      .then((results) => {
        if (read === reads.current) setFound(results)
      })
      .catch(() => {
        if (read === reads.current) setFound([])
      })
  }
  const clear = useCallback(() => setFound([]), [])
  return { found, ask, clear }
}

/** The open task's files, read once per opening and only when the typed text asks for them. */
export function useTaskFiles(
  open: boolean,
  wanted: boolean,
  taskId: string | null,
  load: ((id: string) => Promise<FileEntry[]>) | undefined,
) {
  const [files, setFiles] = useState<{ task: string; entries: FileEntry[] } | null>(null)
  const readTask = files?.task
  // The newest loader is the one that reads; a new function on a render does not start a second read.
  const loader = useRef(load)
  loader.current = load
  const canLoad = load !== undefined
  useEffect(() => {
    if (!open) return setFiles(null)
    if (!wanted || taskId === null || !canLoad || readTask === taskId) return
    let current = true
    const show = (entries: FileEntry[]) => {
      if (current) setFiles({ task: taskId, entries })
    }
    loader.current?.(taskId).then(show, () => show([]))
    return () => {
      current = false
    }
  }, [open, wanted, taskId, canLoad, readTask])
  return files?.task === taskId ? files.entries : []
}

/** The built-in blueprints, read when the box opens. */
export function useBuiltInFactories(
  open: boolean,
  load: (() => Promise<readonly CommandFactory[]>) | undefined,
) {
  const [factories, setFactories] = useState<readonly CommandFactory[]>([])
  useEffect(() => {
    if (open) load?.().then(setFactories, () => {})
  }, [open, load])
  return factories
}

const GROUPS: Group[] = ["Actions", "Projects", "Tasks", "Files", "Settings"]

/** The rows split into the groups the box draws, in its order. */
export function groupRows(rows: CommandRow[]): { group: Group; rows: CommandRow[] }[] {
  return GROUPS.flatMap((group) => {
    const inGroup = rows.filter((row) => row.group === group)
    return inGroup.length > 0 ? [{ group, rows: inGroup }] : []
  })
}

/** A group's heading: Files names the task whose files they are while the finder is open. */
export function headingOf(group: Group, mode: Mode, taskTitle: string | undefined): string {
  if (group === "Settings") return "In Settings"
  if (group !== "Files") return group
  return mode === "files" && taskTitle !== undefined
    ? `Files in ${taskTitle}`
    : "Files in this task"
}

export function placeholderOf(mode: Mode, taskOpen: boolean): string {
  if (mode === "files") return "Find a file in this task"
  return taskOpen
    ? "Search tasks, projects, files and actions"
    : "Search tasks, projects and actions"
}
