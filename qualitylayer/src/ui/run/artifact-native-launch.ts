import type { RefObject } from "react"
import type { CanvasRequest } from "../../core/artifact/canvas-assignment-types.ts"
import {
  type ContextDraftTarget,
  serializeMessageDraft,
} from "../agent-window/conversation/context-draft.ts"
import {
  beginContextLaunch,
  bindContextLaunch,
  cancelContextLaunch,
  identifyContextLaunch,
} from "../agent-window/conversation/context-draft-store.ts"
import type { ContextLaunch } from "../agent-window/conversation/context-launch.ts"
import type { RetainedDrafts } from "../agent-window/conversation/draft-handoff.ts"
import type {
  ArtifactContextAddress,
  ArtifactContextReader,
} from "../artifacts/artifact-context.ts"
import type { RunWindow, useOptionalRuns } from "../run-context.tsx"
import { runColors } from "../runs-api.ts"
import type { AgentLaunchValue } from "./AgentLaunchFields.tsx"

export type ArtifactLaunchSource = {
  address: ArtifactContextAddress
  contextApi: ArtifactContextReader
  mutex: RefObject<boolean>
  mounted: RefObject<boolean>
}
type NativeRuns = NonNullable<ReturnType<typeof useOptionalRuns>>
type LaunchInput = { request: string; pending?: RetainedDrafts; target?: ContextDraftTarget }
type Transaction = { identity: string; key: string; files: readonly WeakRef<File>[] }

/** One artifact start transaction; its ordinary initial request is not a native delivery receipt. */
export class ArtifactNativeLaunch {
  private transaction?: Transaction

  async start(
    source: ArtifactLaunchSource,
    choice: AgentLaunchValue,
    input: LaunchInput,
    runs: NativeRuns | undefined,
  ) {
    const message = input.pending
      ? serializeMessageDraft(input.pending.current)
      : input.request.trim()
    if (!message) return undefined
    const launch =
      input.target && input.pending
        ? beginContextLaunch(
            input.target,
            input.pending,
            JSON.stringify([choice.agent, choice.model, choice.effort, choice.runWhere]),
          )
        : undefined
    if (input.target && input.pending && !launch)
      throw new Error(
        "The selected request changed. Your draft is kept. Review it before starting.",
      )
    try {
      const run = await this.open(
        source,
        choice,
        {
          message,
          canvas: input.pending?.current.context?.canvas,
          files: input.pending?.current.files ?? [],
          launch: launch && input.target ? { identity: launch, target: input.target } : undefined,
        },
        runs,
      )
      if (run && launch && input.target) bindContextLaunch(input.target, launch, run)
      if (!run && launch && input.target) cancelContextLaunch(input.target, launch)
      if (run?.status === "failed")
        throw new Error(run.error ?? "The artifact agent could not start.")
      return run
    } catch (cause) {
      if (input.target && launch) cancelContextLaunch(input.target, launch)
      throw cause
    }
  }

  private async open(
    source: ArtifactLaunchSource,
    choice: AgentLaunchValue,
    input: {
      message: string
      canvas?: CanvasRequest
      files: readonly File[]
      launch?: { identity: ContextLaunch; target: ContextDraftTarget }
    },
    runs: NativeRuns | undefined,
  ): Promise<RunWindow | undefined> {
    const context = await source.contextApi.context(source.address)
    if (!source.mounted.current) return undefined
    if (!runs || runs.support?.canStart === false)
      throw new Error("Open this artifact in the App to start its agent.")
    const purpose = {
      kind: "artifact" as const,
      ...source.address,
      revision: input.launch?.identity.revision ?? context.revision,
      request: input.message,
      ...(input.canvas && (input.canvas.targets.length || input.canvas.references?.length)
        ? { canvas: input.canvas }
        : {}),
    }
    const key = input.launch
      ? (input.launch.identity.idempotencyKey ?? crypto.randomUUID())
      : this.key(JSON.stringify({ purpose, choice }), input.files)
    if (input.launch)
      identifyContextLaunch(input.launch.target, input.launch.identity, key, purpose.revision)
    const run = await runs.start(
      {
        agent: choice.agent,
        purpose,
        idempotencyKey: key,
        works: "checkout",
        settings: { answers: "app", model: choice.model, effort: choice.effort },
        colors: runColors(),
      },
      input.files,
    )
    if (source.mounted.current) runs.select(run.id)
    return run
  }

  private key(identity: string, files: readonly File[]) {
    if (!this.transaction || this.transaction.identity !== identity || !this.sameFiles(files))
      this.transaction = {
        identity,
        key: crypto.randomUUID(),
        files: files.map((file) => new WeakRef(file)),
      }
    return this.transaction.key
  }

  private sameFiles(files: readonly File[]) {
    const before = this.transaction?.files
    return (
      before?.length === files.length &&
      before.every((file, index) => file.deref() === files[index])
    )
  }
}
