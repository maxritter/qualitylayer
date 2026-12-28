// The agent's session on this factory's draft, in the App's own Conversation. The panel beside the
// drawing shows it while the agent works; what becomes of the draft is decided there too.
import { MessageSquarePlusIcon } from "lucide-react"
import { defaultAgentView } from "../../core/config-values.ts"
import type { FactoryRef, FactoryStageDef } from "../../factory-contracts.ts"
import type { ContextDraftTarget } from "../agent-window/conversation/context-draft.ts"
import { stageContextDraft } from "../agent-window/conversation/context-draft-store.ts"
import { RunDock } from "../agent-window/Dock.tsx"
import type { RunWindow } from "../run-context.tsx"
import type { AskSettings } from "./FactoryAsk.tsx"
import { iconByName, surfaceIcon, surfaceTone } from "./factory-icons.ts"
import { stageLine } from "./factory-words.ts"

/** The context a follow-up about one stage carries into the message field. */
function askTarget(ref: FactoryRef): ContextDraftTarget | undefined {
  const { origin, protocol } = window.location
  // A page opened from a file has no App to send it to.
  if (!protocol.startsWith("http")) return undefined
  return {
    kind: "factory",
    endpointScope: origin,
    project: ref.projectId,
    checkout: ref.checkoutId,
    factory: ref.factoryId,
  }
}

/** The open stage above the conversation, with the way to ask about it. */
function OpenStage({
  stage,
  target,
  onAsked,
}: {
  stage: FactoryStageDef
  target: ContextDraftTarget
  onAsked: () => void
}) {
  const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
  const ask = () => {
    stageContextDraft({
      target,
      title: stage.displayName,
      page: "factory.yaml",
      revision: "draft",
      section: stage.id,
      quote: stageLine(stage) ?? "",
    })
    onAsked()
  }
  return (
    <div className="fac-ask-stage">
      <span className="fac-bp-ic" data-tone={surfaceTone(stage.surface)}>
        <Icon size={13} aria-hidden="true" />
      </span>
      <b>{stage.displayName}</b>
      <button type="button" className="q-btn quiet sm" onClick={ask}>
        <MessageSquarePlusIcon size={13} aria-hidden="true" />
        Ask about this stage
      </button>
    </div>
  )
}

export function FactoryAgentPanel({
  factoryRef,
  run,
  stage,
  onClearStage,
  settings,
}: {
  factoryRef: FactoryRef
  /** The session on this factory's draft. */
  run: RunWindow
  stage: FactoryStageDef | null
  onClearStage: () => void
  settings: AskSettings
}) {
  const target = askTarget(factoryRef)
  return (
    <RunDock
      taskAgent
      agentRunId={run.id}
      agentScopeKey={`factory:${factoryRef.projectId}:${factoryRef.checkoutId}:${factoryRef.factoryId}`}
      agentView={defaultAgentView(settings.config ?? undefined)}
      {...(target ? { contextTarget: target } : {})}
      agentHeader={
        stage && target ? (
          <OpenStage stage={stage} target={target} onAsked={onClearStage} />
        ) : undefined
      }
    />
  )
}
