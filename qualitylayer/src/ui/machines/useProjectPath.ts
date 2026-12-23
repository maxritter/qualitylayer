// The checks behind Setup's project field: a typed or chosen folder becomes a repository to start in.

import { useEffect, useRef, useState } from "react"
import type { ProjectsApi } from "../use-found-projects.ts"

export type FolderApi = Pick<ProjectsApi, "projectFolder" | "pickProjectFolder">
type Check =
  | { kind: "idle" }
  | { kind: "checking"; path: string }
  | { kind: "ok"; path: string; checkout: string }
  | { kind: "bad"; path: string; line: string }

/** A pause this long after typing checks the path; leaving the field or Enter checks at once. */
const PAUSE_MS = 600

/** The path without trailing separators, in one pass (no backtracking regex). */
function withoutTrailingSlashes(path: string): string {
  let end = path.length
  while (end > 0 && (path[end - 1] === "/" || path[end - 1] === "\\")) end--
  return path.slice(0, end)
}

/** `~/code/api` as the absolute path the server takes, once the home folder is known. */
const expandHome = (typed: string, home: string | null): string =>
  home !== null && (typed === "~" || typed.startsWith("~/"))
    ? `${withoutTrailingSlashes(home)}${typed.slice(1)}`
    : typed

function useFolderCheck(
  api: FolderApi,
  machine: string | null,
  onChange: (checkout: string) => void,
) {
  const [check, setCheck] = useState<Check>({ kind: "idle" })
  const home = useRef<string | null>(null)
  const sequence = useRef(0)
  const missing =
    machine === null ? "No folder at this path." : `No folder at this path on ${machine}.`
  /** What the path turned out to be; null when there was nothing to look at. */
  const run = async (typed: string, quiet: boolean): Promise<Check | null> => {
    const path = typed.trim()
    const mine = ++sequence.current
    if (!path || api.projectFolder === undefined) {
      setCheck({ kind: "idle" })
      return null
    }
    setCheck({ kind: "checking", path })
    let next: Check
    try {
      if (path.startsWith("~") && home.current === null)
        home.current = (await api.projectFolder()).path
      const folder = await api.projectFolder(expandHome(path, home.current))
      next = folder.checkout
        ? { kind: "ok", path, checkout: folder.checkout }
        : { kind: "bad", path, line: "This folder isn’t a Git repository." }
    } catch {
      next = { kind: "bad", path, line: missing }
    }
    if (mine !== sequence.current) return next
    // A pause never shows an error mid-typing; leaving the field or Enter does.
    setCheck(next.kind === "bad" && quiet ? { kind: "idle" } : next)
    if (next.kind === "ok") onChange(next.checkout)
    return next
  }
  const cancel = () => {
    sequence.current++
    setCheck({ kind: "idle" })
  }
  return { check, run, cancel, setCheck }
}

/** Runs only the last thing started, once the pause passed without another. */
function usePause() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const stop = () => clearTimeout(timer.current)
  const start = (run: () => void) => {
    stop()
    timer.current = setTimeout(run, PAUSE_MS)
  }
  return { start, stop }
}

export type SettleProject = ReturnType<typeof useProjectPath>["settle"]

/** The path field: what was typed or chosen, and the check that turns it into a repository. */
export function useProjectPath({
  value,
  onChange,
  machine,
  api,
}: {
  value: string
  onChange: (checkout: string) => void
  machine: string | null
  api: FolderApi
}) {
  const [text, setText] = useState(value)
  const { check, run, cancel, setCheck } = useFolderCheck(api, machine, onChange)
  const pause = usePause()
  const isChecked = (path: string) =>
    check.kind === "ok" && check.path === path.trim() && value !== ""
  // The footer changes only on a checked path: leaving a checked one clears it once.
  const leaveChecked = () => {
    if (value !== "") onChange("")
  }
  const type = (next: string) => {
    setText(next)
    cancel()
    leaveChecked()
    pause.start(() => void run(next, true))
  }
  const now = (next: string) => {
    pause.stop()
    setText(next)
    if (next.trim() === "") return cancel()
    // Leaving a path already checked changes nothing.
    if (isChecked(next)) return
    leaveChecked()
    void run(next, false)
  }
  const choose = async () => {
    try {
      const picked = await api.pickProjectFolder?.()
      if (picked?.kind !== "selected") return
      // The chosen folder wins over a typed path still being checked.
      pause.stop()
      cancel()
      const path = picked.folder.path
      setText(path)
      if (picked.folder.checkout) {
        setCheck({ kind: "ok", path, checkout: picked.folder.checkout })
        onChange(picked.folder.checkout)
      } else {
        setCheck({ kind: "bad", path, line: "This folder isn’t a Git repository." })
        leaveChecked()
      }
    } catch {
      setCheck({ kind: "bad", path: text, line: "The folder couldn’t be chosen. Type its path." })
    }
  }
  /** The repository as the field stands, for leaving Setup: null when it is empty, "bad" when it says why not. */
  const settle = async (): Promise<{ checkout: string | null } | "bad"> => {
    pause.stop()
    if (text.trim() === "") return { checkout: null }
    if (isChecked(text)) return { checkout: value }
    const found = await run(text, false)
    if (found?.kind === "bad") return "bad"
    return { checkout: found?.kind === "ok" ? found.checkout : null }
  }
  return { text, check, ok: isChecked(text), type, now, choose, settle }
}
