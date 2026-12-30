import type { ArtifactAnchor } from "../../core/artifact/format.ts"
import type { CommentThread } from "../../interaction/contracts.ts"
import { ApiError } from "../api.ts"

export type ArtifactFeedbackAddress = { scope: "task" | "project"; id: string; file: string }
export type FeedbackAddress = { scope: string; id: string; file: string }
export type ArtifactFeedbackPost = {
  remark: string
  quote?: string
  for?: "agent" | "person"
  thread?: string
  spot?: ArtifactAnchor
  revision?: string
}
export type ArtifactFeedbackApi<A extends FeedbackAddress = ArtifactFeedbackAddress> = {
  read(
    address: A,
    signal?: AbortSignal,
  ): Promise<{ threads: CommentThread[]; capabilities: { team: boolean } }>
  context(
    address: A,
    signal?: AbortSignal,
  ): Promise<{ revision: string; prompt?: string; folder?: string }>
  post(address: A, input: ArtifactFeedbackPost, files?: readonly File[]): Promise<CommentThread>
  state(address: A, thread: string, open: boolean): Promise<CommentThread>
  /** "Answer now with a helper": absent where the comments are not an agent's to answer. */
  helper?(address: A, thread: string): Promise<CommentThread>
  attachment(address: A, comment: string, name: string): string
}

const base = (address: ArtifactFeedbackAddress) =>
  `/api/${address.scope === "task" ? "tasks" : "projects"}/${encodeURIComponent(address.id)}/artifacts/${encodeURIComponent(address.file)}`
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers:
      init?.body instanceof FormData
        ? init.headers
        : { "content-type": "application/json", ...init?.headers },
  })
  const payload = await response.json().catch((cause: unknown) => {
    if (init?.signal?.aborted && cause instanceof Error && cause.name === "AbortError") throw cause
    return { ok: false, error: { message: "The feedback response could not be read." } }
  })
  if (!response.ok || !payload.ok)
    throw new ApiError(
      payload.error?.message ?? "The feedback could not be saved.",
      response.status,
      payload.error?.code ?? "http",
    )
  return payload as T
}

export const artifactFeedbackApi: Pick<ArtifactFeedbackApi, "context"> = {
  context: (address, signal) => call(`${base(address)}/agent-context`, { signal }),
}
