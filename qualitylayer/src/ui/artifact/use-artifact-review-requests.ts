import { useEffect, useState } from "react"
import { folderArtifactOf } from "../../core/artifact/format.ts"
import type { CommentThread } from "../../interaction/contracts.ts"
import { subscribeEventCount, useQuery } from "../hooks.ts"
import type { ArtifactManager } from "./artifact-manager.ts"

const refresh = new EventTarget()
const EMPTY: CommentThread[] = []
export const artifactReviewChanged = () => refresh.dispatchEvent(new Event("change"))

function watchReview(reload: () => void) {
  const visible = () => {
    if (!document.hidden) reload()
  }
  refresh.addEventListener("change", reload)
  const unsubscribe = subscribeEventCount("artifacts", visible)
  document.addEventListener("visibilitychange", visible)
  window.addEventListener("focus", visible)
  return () => {
    refresh.removeEventListener("change", reload)
    unsubscribe()
    document.removeEventListener("visibilitychange", visible)
    window.removeEventListener("focus", visible)
  }
}

export function artifactReviewKey(manager: ArtifactManager | undefined) {
  if (!manager) return ""
  const { where, file } = manager
  const folder = folderArtifactOf(file)
  const identity = folder ? `${folder.root}/${folder.name}` : file
  return `${where.scope}:${where.id}:${identity}`
}

export function useArtifactReviewRequests(
  manager: ArtifactManager | undefined,
  readOnly: boolean,
  open: boolean,
  active: boolean,
) {
  const read = manager?.api.artifactCommentReview
  const mutate = manager?.api.artifactCommentState
  const file = manager?.file ?? ""
  const key = artifactReviewKey(manager)
  const available = manager !== undefined && read !== undefined
  const writable = manager?.readOnly === false && !readOnly && mutate !== undefined
  const { data, error, reload } = useQuery(
    (signal) => (manager && read ? read(manager.where, file, signal) : Promise.resolve(EMPTY)),
    [key, available, Number(open)],
  )
  useEffect(
    () => (active && available ? watchReview(reload) : undefined),
    [active, available, reload],
  )
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState<{ key: string; text: string }>()
  const state = async (thread: CommentThread, next: boolean) => {
    if (!writable || pending || !manager) return
    setPending(true)
    setProblem(undefined)
    try {
      await mutate(manager.where, file, thread.id, next)
      artifactReviewChanged()
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "The comment could not be changed."
      setProblem({ key, text })
    } finally {
      setPending(false)
    }
  }
  return {
    available,
    readOnly: !writable,
    threads: data ?? EMPTY,
    loading: data === null && error === null,
    error: problem?.key === key ? problem.text : error?.message,
    pending,
    state,
    reload: () => {
      setProblem(undefined)
      reload()
    },
  }
}
