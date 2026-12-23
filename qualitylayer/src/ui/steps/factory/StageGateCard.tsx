// The person's decision at a gate a factory's own stage holds (Bugfix's Reproduce, a staged PR): what
// the stage recorded, then Approve or Request changes (a publication: Create pull request or Leave
// it). The Plan's and Verify's gates keep their own pages; this card never shows for them.

import { CheckIcon, GitPullRequestIcon, MessageSquareIcon, ShieldCheckIcon } from "lucide-react"
import { type ReactElement, useEffect, useId, useState } from "react"
import { Button } from "@/components/ui/button"
import { type StageGateHold, stageGateHold } from "../../../core/factory-runtime/stage-hold.ts"
import { WATCH_ONLY } from "../../../core/watch-only.ts"
import type { ResolvedFactoryRun } from "../../../factory-contracts.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { useWatchOnly } from "../../kit/WatchOnly.tsx"
import { fileOf } from "../../model-core.ts"
import { MarkdownPreview } from "../../shell/MarkdownPreview.tsx"
import { CreatePrSheet, canCreatePullRequest } from "../verify/CreatePrSheet.tsx"
import { DecisionHead } from "./DecisionHead.tsx"

/** The sections the factory adds to the Plan (Bugfix's Reproduction): where its own stages record. */
function recordTitles(run: ResolvedFactoryRun): string[] {
  return Object.values(run.pinnedSpec.blueprint.stages).flatMap((stage) =>
    (stage.planSections ?? []).flatMap((edit) => (edit.op === "add" ? [edit.title] : [])),
  )
}

const written = (markdown: string) =>
  markdown
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^##[^\n]*\n?/, "")
    .trim() !== ""

/** What the stage wrote into the factory's own Plan sections, read from the task's Plan. */
function useStageRecord(task: TaskDetail, run: ResolvedFactoryRun, api: Api | undefined) {
  const [record, setRecord] = useState<string[]>([])
  const planDoc = fileOf(task, "plan")
  const titles = recordTitles(run).join("\n")
  const read = api?.sections
  useEffect(() => {
    if (!read || !planDoc || titles === "") return
    let live = true
    const wanted = titles.split("\n")
    read(task.id, planDoc).then(
      (doc) => {
        if (!live) return
        setRecord(
          doc.sections
            .filter((s) => wanted.includes(s.title) && written(s.markdown))
            .map((s) => s.markdown),
        )
      },
      () => {
        if (live) setRecord([])
      },
    )
    return () => {
      live = false
    }
  }, [read, task.id, planDoc, titles])
  return record
}

/** What the decision is about. A stage's own words stand under the card, on the page itself. */
function StageHandover({ hold, record }: { hold: StageGateHold; record: readonly string[] }) {
  if (hold.attempt.output) return null
  if (record.length === 0)
    return hold.stage.outputs ? <p className="fs-quiet">{hold.stage.outputs}</p> : null
  return (
    <div className="fs-gate-record">
      {record.map((markdown) => (
        <MarkdownPreview key={markdown.slice(0, 40)} text={markdown} />
      ))}
    </div>
  )
}

/** Beside the buttons: why they are not available here, and what went wrong with the last click. */
function GateNote({ watchOnly, error }: { watchOnly: boolean; error: string | null }) {
  return (
    <>
      {watchOnly ? <span className="ir-muted text-[12.5px]">{WATCH_ONLY}</span> : null}
      {error ? (
        <span className="text-[12.5px] text-[color:var(--ql-danger)]" role="alert">
          {error}
        </span>
      ) : null}
    </>
  )
}

export function StageGateCard({
  task,
  run,
  attemptId,
  api,
  reload,
}: {
  task: TaskDetail
  run: ResolvedFactoryRun
  /** The round the page shows: the card stands only on the round that waits. */
  attemptId: string | undefined
  api?: Api
  reload?: () => void
}): ReactElement | null {
  const hold = stageGateHold(run)
  const record = useStageRecord(task, run, api)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [note, setNote] = useState("")
  const [prOpen, setPrOpen] = useState(false)
  const watchOnly = useWatchOnly()
  const noteId = useId()
  if (hold === null || hold.attempt.attemptId !== attemptId) return null
  const { stage, attempt, gate, def } = hold
  const publish = gate.kind === "publish"
  const canPr = publish && def?.action === "pr.create" && canCreatePullRequest(task)

  const save = async (send: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await send()
      setWriting(false)
      setNote("")
      reload?.()
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : "Could not save your decision.",
      )
    } finally {
      setBusy(false)
    }
  }
  const leave = () =>
    save(async () =>
      api?.factoryPublish?.(task.id, {
        expectedRevision: run.revision,
        inputId: crypto.randomUUID(),
        attemptId: attempt.attemptId,
        gateId: gate.gateId,
        // Nothing is published: a round without a recorded tree still names what was declined.
        approvedHeadDigest: attempt.candidate?.combinedDigest ?? gate.revisionDigest,
        outcome: "declined",
      }),
    )
  const decide = (decision: "approved" | "changes-requested") =>
    save(async () =>
      api?.factoryGate?.(task.id, {
        expectedRevision: run.revision,
        inputId: crypto.randomUUID(),
        gateKey: {
          runId: run.runId,
          attemptId: attempt.attemptId,
          gateId: gate.gateId,
          revisionDigest: gate.revisionDigest,
          candidateDigest: attempt.candidate?.combinedDigest ?? null,
        },
        decision,
        ...(decision === "changes-requested" ? { remark: note.trim() } : {}),
      }),
    )

  return (
    <section
      className="fs-gate"
      aria-label={`Your decision on ${stage.displayName}`}
      data-testid="factory-stage-gate"
      data-stage-decision
      tabIndex={-1}
      data-gate={gate.gateId}
    >
      <DecisionHead icon={ShieldCheckIcon}>
        {def?.prompt ?? `Review ${stage.displayName}`}
      </DecisionHead>
      <StageHandover hold={hold} record={record} />
      {writing ? (
        <div className="fs-gate-note">
          <label htmlFor={noteId} className="font-medium">
            What should change
          </label>
          <textarea
            id={noteId}
            className="cpr-textarea"
            value={note}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
      ) : null}
      <div className="fs-gate-actions">
        {publish ? (
          <>
            {canPr ? (
              <Button
                type="button"
                size="sm"
                data-testid="stage-gate-pr"
                disabled={busy || watchOnly}
                onClick={() => setPrOpen(true)}
              >
                <GitPullRequestIcon size={14} aria-hidden="true" />
                <span>Create pull request…</span>
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="stage-gate-leave"
              disabled={busy || watchOnly || !api?.factoryPublish}
              onClick={() => void leave()}
            >
              Leave it
            </Button>
          </>
        ) : writing ? (
          <>
            <Button
              type="button"
              size="sm"
              data-testid="stage-gate-send"
              disabled={busy || note.trim() === ""}
              onClick={() => void decide("changes-requested")}
            >
              <MessageSquareIcon size={14} aria-hidden="true" />
              <span>{busy ? "Sending…" : "Send"}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setWriting(false)}
            >
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Button
              type="button"
              size="sm"
              data-testid="stage-gate-approve"
              disabled={busy || watchOnly || !api?.factoryGate}
              onClick={() => void decide("approved")}
            >
              <CheckIcon size={14} aria-hidden="true" />
              <span>{busy ? "Saving…" : "Approve"}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="stage-gate-changes"
              disabled={busy || watchOnly || !api?.factoryGate}
              onClick={() => setWriting(true)}
            >
              <MessageSquareIcon size={14} aria-hidden="true" />
              <span>Request changes</span>
            </Button>
          </>
        )}
        <GateNote watchOnly={watchOnly} error={error} />
      </div>
      {canPr ? (
        <CreatePrSheet
          open={prOpen}
          onOpenChange={setPrOpen}
          task={task}
          api={api}
          reload={reload}
        />
      ) : null}
    </section>
  )
}
