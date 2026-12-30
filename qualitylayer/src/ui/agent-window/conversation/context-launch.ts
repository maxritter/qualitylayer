import type { RunWindow } from "../../run-context.tsx"
import { runTaskId } from "../../runs-api.ts"
import {
  type ContextDraftTarget,
  type ContextualRequest,
  contextTargetKey,
  emptyMessageDraft,
  type MessageDraft,
} from "./context-draft.ts"
import {
  type RetainedDrafts,
  releaseDraftHandoff,
  retainDrafts,
  retainedDrafts,
} from "./draft-handoff.ts"

export type ContextLaunch = {
  submitted: WeakRef<MessageDraft>
  idempotencyKey?: string
  revision?: string
  selection?: string
  owner?: { run: string; generation: number; nativeSession?: string }
}

/** One existing reservation's launch identities, never another text or File cache. */
export class ContextDraftSlot {
  private launch?: ContextLaunch
  constructor(readonly token: string) {}
  get launching() {
    return this.launch !== undefined
  }
  get owner() {
    return this.launch?.owner
  }
  begin(snapshot: MessageDraft, selection?: string) {
    if (this.launch?.submitted.deref() === snapshot && this.launch.selection === selection)
      return this.launch
    const launch: ContextLaunch = { submitted: new WeakRef(snapshot), selection }
    this.launch = launch
    return launch
  }
  bind(launch: ContextLaunch, run: RunWindow) {
    if (this.launch !== launch) return false
    const owner = launch.owner
    if (owner && (owner.run !== run.id || owner.generation !== run.generation)) return false
    launch.owner = owner
      ? { ...owner, nativeSession: owner.nativeSession ?? run.nativeSession }
      : { run: run.id, generation: run.generation, nativeSession: run.nativeSession }
    return true
  }
  identify(launch: ContextLaunch, key: string, revision: string) {
    if (this.launch !== launch) return
    launch.idempotencyKey ??= key
    launch.revision ??= revision
  }
  cancel(launch: ContextLaunch) {
    if (this.launch === launch && !launch.owner && !launch.idempotencyKey) this.launch = undefined
  }
  pending(run: RunWindow) {
    return !!this.launch && !this.consumed(run)
  }
  private consumed(run: RunWindow) {
    const owner = this.launch?.owner
    if (!owner || owner.run !== run.id || owner.generation !== run.generation) return false
    if (!run.nativeSession || owner.nativeSession !== run.nativeSession) return false
    return !!run.firstPromptAt && run.lastPrompt?.generation === run.generation
  }
  consume(entry: RetainedDrafts, run: RunWindow): RetainedDrafts | undefined {
    if (!this.launch) return entry
    if (
      !this.launch.owner &&
      this.launch.idempotencyKey &&
      this.launch.idempotencyKey === run.idempotencyKey
    )
      this.bind(this.launch, run)
    const owner = this.launch.owner
    if (owner?.run === run.id && owner.generation === run.generation && !owner.nativeSession)
      owner.nativeSession = run.nativeSession
    if (!this.consumed(run)) return undefined
    const submitted = this.launch.submitted.deref()
    if (submitted)
      void submitted.reportDelivery?.(submitted, { status: "delivered", where: "conversation" })
    return {
      ...entry,
      current: entry.current === submitted ? emptyMessageDraft() : entry.current,
      previous: entry.previous.filter((draft) => draft !== submitted),
    }
  }
  deliver(entry: RetainedDrafts, run: RunWindow, apply: { handoff(): boolean; changed(): void }) {
    const kept = this.consume(entry, run)
    if (!kept || !retainDrafts(this.token, kept)) return false
    const changed = kept !== entry
    if (changed) this.finish()
    if (!nativeContextCanReceive(run, kept)) {
      if (changed) apply.changed()
      return false
    }
    try {
      return apply.handoff()
    } catch (cause) {
      if (changed) apply.changed()
      throw cause
    }
  }
  private canRelease(entry: RetainedDrafts | undefined) {
    return (
      entry !== undefined &&
      [entry.current, ...entry.previous].every(
        (draft) => !draft.text && !draft.files.length && !draft.context,
      )
    )
  }
  releaseIfEmpty() {
    if (!this.canRelease(retainedDrafts(this.token))) return false
    releaseDraftHandoff(this.token)
    return true
  }
  finish() {
    this.launch = undefined
  }
}

export function artifactContextWaiting(
  target: ContextDraftTarget,
  run: RunWindow,
  slot?: ContextDraftSlot,
) {
  if (!slot || target.kind !== "artifact" || !contextTargetMatchesRun(target, run)) return false
  if (!run.nativeSession || run.status !== "running") return true
  return slot.pending(run)
}

export function nativeContextCanReceive(run: RunWindow, entry: RetainedDrafts) {
  if (run.purpose.kind !== "artifact" || (run.nativeSession && run.status === "running"))
    return true
  return (
    ![entry.current, ...entry.previous].some((draft) => {
      if (draft.text || draft.context) return true
      return Boolean(draft.files.length || Object.keys(draft.nativeChoices ?? {}).length)
    }) && !entry.queue?.items.length
  )
}

export function contextTargetMatchesRun(target: ContextDraftTarget, run: RunWindow): boolean {
  if (target.kind === "task") return runTaskId(run) === target.task
  if (target.kind === "factory")
    return (
      run.purpose.kind === "factory" &&
      run.purpose.project === target.project &&
      run.purpose.checkout === target.checkout &&
      run.purpose.factory === target.factory
    )
  if (run.purpose.kind !== "artifact") return false
  return (
    run.purpose.scope === target.scope &&
    run.purpose.id === target.id &&
    run.purpose.file === target.file
  )
}

export function hasUnsupportedContextOwner(
  target: ContextDraftTarget | undefined,
  run: RunWindow,
): boolean {
  return target !== undefined && run.agent === "other" && contextTargetMatchesRun(target, run)
}

export function contextMatchesOwner(
  context: ContextualRequest | undefined,
  owner: ContextDraftTarget | undefined,
  run: RunWindow,
): boolean {
  if (!context) return true
  if (!owner) return false
  return (
    contextTargetKey(context.target) === contextTargetKey(owner) &&
    contextTargetMatchesRun(owner, run)
  )
}
