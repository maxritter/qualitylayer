import type { Ctx } from "../../ctx.ts"
import type { CommentThread } from "../../interaction/contracts.ts"
import type { Incoming } from "../interaction-docs/attachments.ts"
import { addThread, readThreads, resolveThread } from "../interaction-docs/threads.ts"
import type { Task } from "../task/store.ts"
import type { ArtifactAnchor } from "./format.ts"

export type ArtifactFeedbackHolder = Pick<Task, "runtimeDir"> & Partial<Pick<Task, "stage">>
export type ArtifactFeedbackInput = {
  remark: string
  quote?: string
  for?: "agent" | "person"
  thread?: string
  spot?: ArtifactAnchor
  artifactRevision?: string
  files?: Incoming[]
}

export async function artifactThreads(
  ctx: Ctx,
  holder: ArtifactFeedbackHolder,
  file: string,
): Promise<CommentThread[]> {
  return (await readThreads(ctx, holder)).filter((thread) => thread.doc === file)
}

export async function addArtifactThread(
  ctx: Ctx,
  holder: ArtifactFeedbackHolder,
  file: string,
  input: ArtifactFeedbackInput,
): Promise<CommentThread> {
  return addThread(ctx, holder, {
    ...input,
    doc: file,
    quote: input.quote ?? input.spot?.section ?? "",
  })
}

export async function setArtifactThreadState(
  ctx: Ctx,
  holder: ArtifactFeedbackHolder,
  file: string,
  id: string,
  open: boolean,
): Promise<CommentThread> {
  if (!(await artifactThreads(ctx, holder, file)).some((thread) => thread.id === id))
    throw new Error("This feedback thread is not on this artifact. Reload before changing it.")
  return resolveThread(ctx, holder, id, open)
}
