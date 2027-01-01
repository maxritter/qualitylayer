import { useCallback, useEffect, useRef, useState } from "react"
import { sortRequest } from "../../core/board/ask.ts"
import type { BoardAction, BoardState } from "../../core/board/types.ts"
import type { ProjectFolder } from "../../server/projects-folders.ts"
import { useEventCount } from "../hooks-stream.ts"
import { call } from "../http.ts"

export type { BoardAction, BoardState } from "../../core/board/types.ts"
export type BoardView = BoardState & { cwd?: string }
const requests = new Map<string, Promise<BoardView>>()
const path = (id: string) => `/api/projects/${encodeURIComponent(id)}/board`
function read(id: string, compact: boolean) {
  const key = path(id) + (compact ? "?compact=1" : "")
  const prior = requests.get(key)
  if (prior) return prior
  const promise = call<BoardView>(key).finally(() => {
    if (requests.get(key) === promise) requests.delete(key)
  })
  requests.set(key, promise)
  return promise
}

/** Calls back when this project's board changed, with the new board when the event carries it. */
function onBoardChange(project: string, changed: (board?: BoardView) => void) {
  const listen = (e: Event) => {
    const detail = (e as CustomEvent<string | { project: string; board?: BoardView }>).detail
    const change = typeof detail === "string" ? { project: detail } : detail
    if (change?.project === project) changed(change.board)
  }
  window.addEventListener("ql:board", listen)
  return () => window.removeEventListener("ql:board", listen)
}

/** The project's board as last read or written here, and when it is read again. */
function useBoardValue(project: string, compact: boolean) {
  const [value, setValue] = useState<{ project: string; board: BoardView } | null>(null)
  const [error, setError] = useState("")
  const version = useEventCount("files")
  const generation = useRef(0)
  const refresh = useCallback(() => {
    if (!project) return
    const token = ++generation.current
    read(project, compact)
      .then((data) => {
        if (generation.current !== token) return
        setValue({ project, board: data })
        setError("")
      })
      .catch((reason) => {
        if (generation.current === token) setError(String(reason.message))
      })
  }, [project, compact])
  useEffect(() => {
    const stop = onBoardChange(project, (next) => {
      if (next && !compact) {
        ++generation.current
        setValue({ project, board: next })
        setError("")
      } else {
        refresh()
      }
    })
    // Collapse bursts of workflow events.
    const timer = setTimeout(refresh, version ? 80 : 0)
    return () => {
      ++generation.current
      clearTimeout(timer)
      stop()
    }
  }, [project, compact, refresh, version])
  /** Shows a board just written here; a read still under way is older. */
  const written = (board: BoardView) => {
    ++generation.current
    setValue({ project, board })
  }
  const board = value?.project === project ? value.board : null
  return { board, error, setError, refresh, written }
}

export function useBoard(project: string, compact = false) {
  const { board, error, setError, refresh, written } = useBoardValue(project, compact)
  const [busy, setBusy] = useState(false)
  async function act(action: BoardAction) {
    setBusy(true)
    setError("")
    try {
      const next = await writeBoard(project, { revision: board?.revision, ...action })
      written(next)
      return next
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the board.")
      throw reason
    } finally {
      setBusy(false)
    }
  }
  return { board, error, busy, refresh, act }
}

export type BoardTargetCheckout = {
  root: string
  repoId: string
  branches: string[]
  defaultBranch: string
}

export type BoardTargetMachine = {
  id: string
  name: string
  state: string
  connected: boolean
  agents: string[]
  defaultAgent?: string
  matches: BoardTargetCheckout[]
  selected: BoardTargetCheckout | null
  savedCheckout?: string
  unsupportedVersion?: boolean
  error?: string
  localSync?: {
    targetBranch: string
    currentBranch: string | null
    onTargetBranch: boolean
    aheadOfOrigin: number
  }
}

export type BoardTargets = {
  local: {
    id: "local"
    name: string
    agents: string[]
    branches: string[]
    defaultBranch: string
  }
  machines: BoardTargetMachine[]
}

export function useBoardTargets(project: string, branch?: string) {
  const key = project ? `${project}:${branch ?? ""}` : ""
  const [state, setState] = useState<{ key: string; data: BoardTargets } | undefined>(undefined)
  const [reload, setReload] = useState(0)
  const filesVersion = useEventCount("files")
  const machinesVersion = useEventCount("machines")
  const refresh = useCallback(() => setReload((n) => n + 1), [])

  useEffect(() => {
    if (!project || !key) return
    let active = true
    const qs = branch ? `?branch=${encodeURIComponent(branch)}` : ""
    const timer = setTimeout(
      () => {
        call<BoardTargets>(`${path(project)}/targets${qs}`)
          .then((data) => {
            if (active) setState({ key, data })
          })
          .catch(() => {
            // Leave targets undefined if server does not expose targets or is offline.
          })
      },
      filesVersion || machinesVersion || reload ? 60 : 0,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [project, branch, key, filesVersion, machinesVersion, reload])

  const targets = state?.key === key ? state.data : undefined

  const saveCheckout = useCallback(
    async (machineId: string, checkout: string) => {
      await call(`${path(project)}/target-checkout`, {
        method: "POST",
        body: JSON.stringify({ machine: machineId, checkout }),
      })
      refresh()
    },
    [project, refresh],
  )

  return { targets, refresh, saveCheckout }
}

export async function browseRemoteFolders(
  project: string,
  machineId: string,
  folderPath?: string,
): Promise<ProjectFolder> {
  const qs = new URLSearchParams({ machine: machineId })
  if (folderPath) qs.set("path", folderPath)
  return call<ProjectFolder>(`${path(project)}/target-folders?${qs.toString()}`)
}

/** An idea the person just added goes to an agent to sort, as Ask agent sends a request. */
function handToSort(project: string, board: BoardView) {
  const card = board.cards.find(({ id }) => id === board.activity[0]?.card)
  if (!card) return
  const ask = { scope: `Board · ${card.id}`, request: sortRequest(card.id), agent: card.agent }
  // The idea is saved either way; without an agent it waits for `qualitylayer board sort`.
  call(`${path(project)}/ask`, { method: "POST", body: JSON.stringify(ask) }).catch(() => {})
}

export async function writeBoard(project: string, action: BoardAction) {
  const next = await call<BoardView>(path(project), {
    method: "POST",
    body: JSON.stringify({ requestId: crypto.randomUUID(), ...action }),
  })
  requests.delete(path(project))
  requests.delete(`${path(project)}?compact=1`)
  window.dispatchEvent(new CustomEvent("ql:board", { detail: { project, board: next } }))
  if (action.op === "create" && next.sortNew) handToSort(project, next)
  return next
}
