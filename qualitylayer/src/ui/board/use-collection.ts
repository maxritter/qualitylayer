import { type Dispatch, type SetStateAction, useCallback, useEffect, useState } from "react"
import type { BoardCollection } from "../../core/board/types.ts"
import { useEventCount } from "../hooks-stream.ts"
import { call } from "../http.ts"
import type { BoardView } from "./api.ts"

type BoardChange = { project: string; board?: BoardView }

const agentsOf = ({ agents, agentGaps }: Pick<BoardView, "agents" | "agentGaps">) => ({
  agents,
  agentGaps,
})

/** The collection with one project's new board, which keeps the agents it had when it names none. */
function withBoard(
  collection: BoardCollection | undefined,
  { project, board }: { project: string; board: BoardView },
) {
  if (!collection?.boards.some((entry) => entry.project === project)) return collection
  return {
    ...collection,
    boards: collection.boards.map((entry) =>
      entry.project === project
        ? { ...entry, board: { ...agentsOf(entry.board), ...board } }
        : entry,
    ),
  }
}

/** A board written on this page shows at once; every change reads the collection again. */
function useBoardChanges(
  setCollection: Dispatch<SetStateAction<BoardCollection | undefined>>,
  refresh: () => void,
) {
  useEffect(() => {
    const onBoard = (event: Event) => {
      const detail = (event as CustomEvent<string | BoardChange>).detail
      if (typeof detail === "object" && detail?.board) {
        const { project, board } = detail
        setCollection((prev) => withBoard(prev, { project, board }))
      }
      refresh()
    }
    window.addEventListener("ql:board", onBoard)
    return () => window.removeEventListener("ql:board", onBoard)
  }, [setCollection, refresh])
}

export function useCollection() {
  const [collection, setCollection] = useState<BoardCollection>()
  const [error, setError] = useState("")
  const [reload, setReload] = useState(0)
  const version = useEventCount("files")
  const refresh = useCallback(() => {
    setReload((n) => n + 1)
  }, [])
  useBoardChanges(setCollection, refresh)
  useEffect(() => {
    let active = true
    const timer = setTimeout(
      () => {
        call<BoardCollection & Pick<BoardView, "agents" | "agentGaps">>("/api/boards")
          .then((data) => {
            if (!active) return
            for (const { board } of data.boards) Object.assign(board, agentsOf(data))
            setCollection(data)
            setError("")
          })
          .catch((reason: Error) => {
            if (active) setError(reason.message)
          })
      },
      version || reload ? 80 : 0,
    )
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [version, reload])
  return { collection, error, refresh }
}
