// The agent beside the drawing: what should change, with the selected stage, and then its session in
// the App's own Conversation. It works on a draft; the page above decides what becomes of it.
import { BotIcon, MessageSquarePlusIcon, PlayIcon, XIcon } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import type { Config } from "../../core/config-values.ts"
import { defaultAgentView } from "../../core/config-values.ts"
import { defaultPermissionChoice } from "../../core/run/launch-spec.ts"
import type { FactoryRef, FactoryStageDef } from "../../factory-contracts.ts"
import type { ContextDraftTarget } from "../agent-window/conversation/context-draft.ts"
import { stageContextDraft } from "../agent-window/conversation/context-draft-store.ts"
import { RunDock } from "../agent-window/Dock.tsx"
import type { SubagentModels } from "../api.ts"
import { lastPickedStart } from "../planning-start.ts"
import {
  AgentLaunchFields,
  type AgentLaunchValue,
  launchAgentAvailable,
} from "../run/AgentLaunchFields.tsx"
import { AgentTabLinks, OutsideDialog } from "../run/AgentTab.tsx"
import { launchChoice, RequestField } from "../run/ArtifactAgentLaunch.tsx"
import { PermissionsOff } from "../run/PermissionsOff.tsx"
import { useRequestDraft } from "../run/request-draft.ts"
import { type RunWindow, useOptionalRuns } from "../run-context.tsx"
import { runColors } from "../runs-api.ts"
import { errorWords } from "./factory-format.ts"
import { iconByName, surfaceIcon, surfaceTone } from "./factory-icons.ts"
import { stageLine } from "./factory-words.ts"
import { refinePrompt } from "./refine-prompt.ts"

export type AskSettings = { config: Config | null; installed: readonly SubagentModels[] | null }

/** Where the words of a first request are kept. */
export const askScope = (projectId: string, factoryId: string): string =>
  `factory ${projectId} ${factoryId}`

function StageChip({ stage, children }: { stage: FactoryStageDef; children: ReactNode }) {
  const Icon = iconByName(stage.icon, surfaceIcon(stage.surface))
  return (
    <div className="fac-ask-stage">
      <span className="fac-bp-ic" data-tone={surfaceTone(stage.surface)}>
        <Icon size={13} aria-hidden="true" />
      </span>
      <b>{stage.displayName}</b>
      {children}
    </div>
  )
}

const isInstalled = (agent: AgentLaunchValue["agent"], installed: AskSettings["installed"]) =>
  agent !== "other" && launchAgentAvailable(agent, installed)

/** As in New task, the agent picked last stands there again. */
function rememberedChoice(
  { config, installed }: AskSettings,
  runs: ReturnType<typeof useOptionalRuns>,
): AgentLaunchValue | null {
  const last = config ? lastPickedStart(config, runs?.runs ?? []) : undefined
  if (!last || !isInstalled(last.agent, installed)) return null
  return { agent: last.agent, model: last.model, effort: last.effort, runWhere: "app" }
}

/** The first request, the agent that takes it, and the way to take it along to another agent. */
export function AskCard({
  factoryRef,
  factoryName,
  relDir,
  stage,
  onClearStage,
  settings,
  onBegin,
}: {
  factoryRef: FactoryRef
  factoryName: string
  relDir: string
  stage: FactoryStageDef | null
  onClearStage: () => void
  settings: AskSettings
  onBegin: () => Promise<void>
}) {
  const runs = useOptionalRuns()
  const [request, setRequest] = useRequestDraft(
    askScope(factoryRef.projectId, factoryRef.factoryId),
  )
  const [selected, setSelected] = useState<AgentLaunchValue | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [outside, setOutside] = useState(false)
  const [copied, setCopied] = useState(false)
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => card.current?.querySelector("textarea")?.focus({ preventScroll: true }), [])
  const { config, installed } = settings
  const choice = launchChoice(selected ?? rememberedChoice(settings, runs), installed, config)
  const supported = runs?.support?.supported === true
  const canStart = supported && runs?.support?.canStart !== false
  const available = canStart && isInstalled(choice.agent, installed)

  async function start() {
    if (!runs) return
    setBusy(true)
    setProblem(null)
    try {
      await onBegin()
      const run = await runs.start({
        agent: choice.agent,
        purpose: {
          kind: "factory",
          project: factoryRef.projectId,
          checkout: factoryRef.checkoutId,
          factory: factoryRef.factoryId,
          ...(stage ? { stage: stage.id } : {}),
          request: request.trim(),
        },
        idempotencyKey: crypto.randomUUID(),
        works: "checkout",
        settings: { answers: "app", model: choice.model, effort: choice.effort },
        colors: runColors(),
      })
      setRequest("")
      runs.select(run.id)
    } catch (cause) {
      setProblem(errorWords(cause, "The agent could not start."))
    } finally {
      setBusy(false)
    }
  }

  const prompt = refinePrompt({
    factoryId: factoryRef.factoryId,
    relDir,
    ...(stage ? { stageName: stage.displayName } : {}),
    goal: request,
  })
  return (
    <section className="q-agent-ready" aria-label={`Change ${factoryName}`}>
      <div className="q-agent-ready-card" data-testid="factory-ask" ref={card}>
        <h2 className="q-agent-ready-head">
          <BotIcon size={14} aria-hidden="true" />
          What should change?
        </h2>
        {stage ? (
          <StageChip stage={stage}>
            <button
              type="button"
              className="q-run-ib"
              aria-label={`Ask about the whole factory instead of ${stage.displayName}`}
              onClick={onClearStage}
            >
              <XIcon size={13} aria-hidden="true" />
            </button>
          </StageChip>
        ) : null}
        <RequestField
          className="block text-sm"
          value={request}
          onChange={setRequest}
          disabled={busy}
          labelled={false}
        />
        <AgentLaunchFields
          value={choice}
          onChange={(patch) => setSelected({ ...choice, ...patch })}
          installed={installed}
          supported={supported}
          disabled={busy}
          canConfigure={runs?.support?.canConfigure !== false}
          scope="Factory agent"
          nativeOnly
          location={false}
        />
        {available ? (
          <PermissionsOff
            agent={choice.agent}
            permission={config ? defaultPermissionChoice(config, choice.agent) : null}
          />
        ) : null}
        <div className="q-agent-ready-actions">
          <button
            className="q-btn sm primary"
            type="button"
            disabled={busy || !available || !request.trim()}
            onClick={() => void start()}
          >
            <PlayIcon size={13} aria-hidden="true" />
            {busy ? "Starting…" : "Start"}
          </button>
        </div>
      </div>
      {available ? null : (
        <p className="q-lands-note mt-3!">
          {runs?.support?.reason ?? "Choose an installed agent, or run it in your own agent."}
        </p>
      )}
      {problem ? (
        <p role="alert" className="mt-3 text-sm">
          {problem}
        </p>
      ) : null}
      <AgentTabLinks onOutside={() => setOutside(true)} />
      <OutsideDialog
        open={outside}
        onClose={() => {
          setOutside(false)
          setCopied(false)
        }}
        request={prompt}
        copyLabel="Copy request"
        disabled={!request.trim()}
        copied={copied}
        error={problem ?? undefined}
        context={{ label: "Factory folder", path: relDir }}
        onCopy={() => {
          navigator.clipboard.writeText(prompt).then(
            () => setCopied(true),
            () => setProblem("Could not copy. Select the request and copy it."),
          )
        }}
      >
        <RequestField
          className="q-outside-field"
          value={request}
          onChange={setRequest}
          disabled={busy}
          labelled
        />
      </OutsideDialog>
    </section>
  )
}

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

export function FactoryAgentPanel({
  factoryRef,
  factoryName,
  relDir,
  run,
  stage,
  onClearStage,
  settings,
  onBegin,
}: {
  factoryRef: FactoryRef
  factoryName: string
  relDir: string
  /** The session on this factory's draft; none shows the first request. */
  run: RunWindow | undefined
  stage: FactoryStageDef | null
  onClearStage: () => void
  settings: AskSettings
  /** Hands the person's own unsaved YAML to the draft before the agent starts. */
  onBegin: () => Promise<void>
}) {
  const target = askTarget(factoryRef)
  const addStage = () => {
    if (!stage || !target) return
    stageContextDraft({
      target,
      title: stage.displayName,
      page: "factory.yaml",
      revision: "draft",
      section: stage.id,
      quote: stageLine(stage) ?? "",
    })
    onClearStage()
  }
  return (
    <RunDock
      taskAgent
      agentRunId={run?.id ?? null}
      agentScopeKey={`factory:${factoryRef.projectId}:${factoryRef.checkoutId}:${factoryRef.factoryId}`}
      agentView={defaultAgentView(settings.config ?? undefined)}
      {...(target ? { contextTarget: target } : {})}
      agentHeader={
        run && stage && target ? (
          <StageChip stage={stage}>
            <button type="button" className="q-btn quiet sm" onClick={addStage}>
              <MessageSquarePlusIcon size={13} aria-hidden="true" />
              Ask about this stage
            </button>
          </StageChip>
        ) : undefined
      }
      agentEmpty={
        <AskCard
          key={askScope(factoryRef.projectId, factoryRef.factoryId)}
          factoryRef={factoryRef}
          factoryName={factoryName}
          relDir={relDir}
          stage={stage}
          onClearStage={onClearStage}
          settings={settings}
          onBegin={onBegin}
        />
      }
    />
  )
}
