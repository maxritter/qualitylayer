// The end of the panel: what is not finished here yet, in one line, with its ways out.
import {
  CopyIcon,
  GitCommitHorizontalIcon,
  PencilLineIcon,
  RotateCcwIcon,
  SaveIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import type { FactoryStageDef } from "../../../factory-contracts.ts"
import { Button } from "../../components/ui/button.tsx"
import { errorWords, plural } from "../factory-format.ts"
import { Refused } from "./PanelParts.tsx"
import { scopeName } from "./PanelWhere.tsx"
import { gitLine } from "./panel-git.ts"
import type { OwnFile, PanelModel } from "./panel-model.ts"
import { changedRows } from "./panel-rows.ts"
import { ALL_ROWS } from "./panel-values.ts"

type Tone = "bad" | "warn"

function Bar({
  icon,
  words,
  tone,
  children,
}: {
  icon: ReactNode
  words: string
  tone?: Tone
  children?: ReactNode
}) {
  return (
    <div className="fac-pan-bar" data-tone={tone} role={tone === "bad" ? "alert" : "status"}>
      <span className="fac-pan-bar-words">
        {icon}
        <span>{words}</span>
      </span>
      {children ? <span className="fac-pan-end">{children}</span> : null}
    </div>
  )
}

/** Takes back what differs: in the open stage only, or in every stage, and says which. */
function ResetAll({ model, stage }: { model: PanelModel; stage: FactoryStageDef | null }) {
  const { values, spec, scope } = model
  const rows = changedRows(spec, stage?.id ?? null, values.changed)
  if (rows.length === 0 || !values.writes) return null
  const from = scope?.chosen ? "your own values count there again" : "back to the built-in values"
  const ids = rows.flatMap(({ ids: own }) => own)
  return (
    <Button
      size="xs"
      variant="ghost"
      title={`For ${scopeName(scope)}: ${from}`}
      onClick={() => (stage ? values.reset(ALL_ROWS, ids) : values.resetAll())}
    >
      <RotateCcwIcon aria-hidden="true" />
      Reset {rows.length} in {stage?.displayName ?? "all stages"}
    </Button>
  )
}

function CopyBar({ model, stage }: { model: PanelModel; stage: FactoryStageDef | null }) {
  const { refused, retry } = model.values
  const failed = refused.find(({ row }) => row === ALL_ROWS)
  return (
    <div className="fac-pan-bar">
      {failed ? <Refused words={failed.message} onRetry={() => retry(ALL_ROWS)} /> : null}
      <Button size="xs" variant="ghost" className="fac-pan-copy" onClick={model.onCopy}>
        <CopyIcon aria-hidden="true" />
        Copy to a repository…
      </Button>
      <span className="fac-pan-end">
        <ResetAll model={model} stage={stage} />
      </span>
    </div>
  )
}

function unsavedWords({ unsaved, typed }: OwnFile): string {
  if (unsaved === 0) return "Edits in the YAML are not saved"
  const words = `${plural(unsaved, "change")} not saved`
  return typed ? `${words}, and edits in the YAML` : words
}

const SaveButtons = ({ own }: { own: OwnFile }) => (
  <>
    <Button size="xs" variant="ghost" disabled={own.saving || own.rests} onClick={own.discard}>
      Discard
    </Button>
    <Button
      size="xs"
      disabled={own.saving || own.rests}
      title="Writes factory.yaml. Committing it stays with you."
      onClick={own.save}
    >
      {own.saving ? "Saving…" : "Save"}
    </Button>
  </>
)

const Unsaved = ({ own }: { own: OwnFile }) => (
  <Bar
    icon={
      own.problem ? (
        <TriangleAlertIcon size={14} aria-hidden="true" />
      ) : (
        <SaveIcon size={14} aria-hidden="true" />
      )
    }
    words={own.problem ?? unsavedWords(own)}
    {...(own.problem ? { tone: "bad" } : {})}
  >
    {own.inYaml ? null : <SaveButtons own={own} />}
  </Bar>
)

/** What Git still needs; the line that hides a factory is taken out here. */
function GitBar({ model }: { model: PanelModel }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const line = gitLine(model.readiness.gitVisibility)
  if (!line) return null
  async function unignore() {
    setBusy(true)
    setProblem(null)
    try {
      await model.onUnignore()
    } catch (cause) {
      setProblem(errorWords(cause, "Could not change .gitignore."))
    } finally {
      setBusy(false)
    }
  }
  if (!line.ignored)
    return (
      <Bar icon={<GitCommitHorizontalIcon size={14} aria-hidden="true" />} words={line.words} />
    )
  return (
    <Bar
      icon={<TriangleAlertIcon size={14} aria-hidden="true" />}
      words={problem ?? line.words}
      tone={problem ? "bad" : "warn"}
    >
      {model.readiness.gitVisibility.suggestedGitignorePatch ? (
        <Button size="xs" variant="outline" disabled={busy} onClick={() => void unignore()}>
          Stop ignoring it
        </Button>
      ) : null}
    </Bar>
  )
}

function OwnBar({ model, own }: { model: PanelModel; own: OwnFile }) {
  if (model.agentHolds)
    return (
      <Bar
        icon={<PencilLineIcon size={14} aria-hidden="true" />}
        words="You can change values again once the agent's draft is done."
      />
    )
  return own.unsaved > 0 || own.typed ? <Unsaved own={own} /> : <GitBar model={model} />
}

export function PanelEnd({
  model,
  stage,
  draft,
}: {
  model: PanelModel
  stage: FactoryStageDef | null
  /** The agent's draft with its ways out, while one waits. */
  draft: ReactNode
}) {
  const { broken, own } = model
  if (draft) return draft
  if (broken)
    return (
      <Bar
        icon={<TriangleAlertIcon size={14} aria-hidden="true" />}
        words={broken.words}
        tone="bad"
      >
        <Button size="xs" variant="outline" onClick={broken.open}>
          Open {broken.at}
        </Button>
      </Bar>
    )
  return own ? <OwnBar model={model} own={own} /> : <CopyBar model={model} stage={stage} />
}
