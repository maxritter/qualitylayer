// The branch the start card's checkout is on, read from git through the App. The website's
// demonstration puts its own read in place (`setBranchApi`).

import { useEffect, useState } from "react"
import type { BranchState } from "../core/git/branch.ts"

export type { BranchState }

export type BranchApi = {
  read: (task: string) => Promise<BranchState>
}

async function readBranch(task: string): Promise<BranchState> {
  const response = await fetch(`/api/tasks/${encodeURIComponent(task)}/branch`)
  const payload = (await response.json().catch(() => null)) as
    | (BranchState & { ok?: boolean; error?: { message?: string } })
    | null
  if (!response.ok || payload === null || payload.ok !== true) {
    throw new Error(payload?.error?.message ?? "The App did not accept that. Try again.")
  }
  const { branch, base, onBase, suggested } = payload
  return { branch, base, onBase, suggested }
}

const fetched: BranchApi = { read: readBranch }

let current: BranchApi = fetched

/** The demonstration answers from its own data; null puts the App's own route back. */
export function setBranchApi(api: BranchApi | null): void {
  current = api ?? fetched
}

export type StartBranchView = {
  /** What git says now; null while it is read and when it cannot be (the card then has no row). */
  state: BranchState | null
  /** True until the first read has answered: the card holds the row's room so the buttons below do not jump. */
  loading: boolean
}

/** The branch the checkout is on, for one task; `task` is the App's task id, null when the card has no task. */
export function useStartBranch(task: string | null): StartBranchView {
  const [state, setState] = useState<BranchState | null>(null)
  const [answered, setAnswered] = useState<string | null>(null)
  useEffect(() => {
    setState(null)
    setAnswered(null)
    if (task === null) return
    let revision = 0
    let live = true
    const read = () => {
      const own = ++revision
      const settle = (next: BranchState | null) => {
        if (!live || own !== revision) return
        setAnswered(task)
        setState(next)
      }
      current.read(task).then(settle, () => settle(null))
    }
    read()
    // A branch switched in the terminal is read again when the window comes back.
    window.addEventListener("focus", read)
    return () => {
      live = false
      window.removeEventListener("focus", read)
    }
  }, [task])
  return { state, loading: task !== null && answered !== task }
}
