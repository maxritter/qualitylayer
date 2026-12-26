import { PlayIcon, SquarePenIcon } from "lucide-react"
import { useEffect, useRef } from "react"
import { planModel } from "../../core/agents/model-values.ts"
import { artifactDefault } from "../../core/artifact/recipient.ts"
import type { Config } from "../../core/config-values.ts"
import { defaultPermissionChoice } from "../../core/run/launch-spec.ts"
import { ContextDraftHandoff } from "../agent-window/conversation/ContextDraftAttachment.tsx"
import {
  type ContextDraftTarget,
  serializeMessageDraft,
} from "../agent-window/conversation/context-draft.ts"
import {
  editPendingContextDraft,
  usePendingContextDraft,
} from "../agent-window/conversation/context-draft-store.ts"
import type { SubagentModels } from "../api.ts"
import {
  type ArtifactContextAddress,
  type ArtifactContextReader,
  artifactSourceContext,
} from "../artifacts/artifact-context.ts"
import {
  patchArtifactChoice,
  rememberArtifactChoice,
  shareInstalledAgents,
  takeAskedStart,
  useArtifactChoice,
  useAskedStart,
} from "../quick-ask/agent-start.ts"
import { useOptionalRuns } from "../run-context.tsx"
import { recommendedModel } from "../settings/Defaults.tsx"
import {
  AgentLaunchFields,
  type AgentLaunchValue,
  availableLaunchAgents,
  launchAgentAvailable,
  preferredLaunchAgent,
} from "./AgentLaunchFields.tsx"
import { AgentTabLinks, type AgentTabTerminal, OutsideDialog } from "./AgentTab.tsx"
import { PermissionsOff } from "./PermissionsOff.tsx"
import { useRequestDraft } from "./request-draft.ts"
import { useArtifactNativeLaunch, useArtifactOutsideCopy } from "./useArtifactAgentLaunch.ts"
import "./task-agent-launch.css"

type ArtifactAgentLaunchProps = {
  contextTarget?: ContextDraftTarget
  address: ArtifactContextAddress
  title: string
  installed?: readonly SubagentModels[] | null
  config?: Config | null
  onStarted?: () => void
  contextApi?: ArtifactContextReader
  outside?: boolean
  onOutside?: (open: boolean) => void
  terminal?: AgentTabTerminal
}

function exactTarget(target: ContextDraftTarget | undefined, address: ArtifactContextAddress) {
  if (target?.kind !== "artifact") return undefined
  if (target.scope !== address.scope || target.id !== address.id || target.file !== address.file)
    return undefined
  return target
}

export function RequestField({
  value,
  onChange,
  disabled,
  labelled,
  className,
}: {
  value: string
  onChange(value: string): void
  disabled: boolean
  labelled: boolean
  className: string
}) {
  return (
    <label className={className}>
      {labelled ? "What would you like to change?" : null}
      <textarea
        className="q-artifact-agent-request"
        maxLength={8000}
        value={value}
        disabled={disabled}
        placeholder={labelled ? undefined : "Describe the change"}
        aria-label={labelled ? undefined : "What would you like to change?"}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

function StartAction({
  contextual,
  terminalOnly,
  busy,
  unavailable,
  ready,
  failed,
  start,
}: {
  contextual: boolean
  terminalOnly: boolean
  busy: boolean
  unavailable: boolean
  ready: boolean
  failed: boolean
  start(): void
}) {
  if (contextual && terminalOnly) return null
  let label = contextual ? "Start and send request" : "Start here"
  if (contextual && failed) label = "Try again"
  if (busy) label = "Starting…"
  return (
    <button
      className="q-btn sm primary"
      type="button"
      disabled={busy || unavailable || !ready}
      onClick={start}
    >
      <PlayIcon size={13} aria-hidden="true" />
      {label}
    </button>
  )
}

/** The agent chosen here, or the preferred installed one at its plan model. */
export function launchChoice(
  selected: AgentLaunchValue | null | undefined,
  installed: readonly SubagentModels[] | null | undefined,
  config: Config | null | undefined,
): AgentLaunchValue {
  const agent = artifactDefault(
    config,
    preferredLaunchAgent(installed),
    availableLaunchAgents(installed),
  )
  if (config && agent !== "other")
    return (
      selected ?? {
        agent,
        model: config.planning.defaults[agent].model,
        effort: config.planning.defaults[agent].effort,
        runWhere: "app",
      }
    )
  const model =
    agent === "pi" ? (config?.planning.defaults.pi.model ?? recommendedModel(agent)) : null
  return {
    ...(selected ?? {
      agent,
      model: model ?? (agent === "other" ? "session" : planModel(agent)),
      effort: "high",
      runWhere: "app",
    }),
  }
}

const LAUNCH_FIELDS = ["agent", "model", "effort", "runWhere"] as const

function sameLaunchChoice(a: AgentLaunchValue, b: AgentLaunchValue): boolean {
  return LAUNCH_FIELDS.every((field) => a[field] === b[field])
}

type NativeLaunch = ReturnType<typeof useArtifactNativeLaunch>
type PendingDraft = ReturnType<typeof usePendingContextDraft>

// Send in the point-and-ask bar: its words arrive here and the chosen agent starts with them at
// once, as Start and send request does. Not started, they stay here with the reason.
function useAskedStartRun({
  address,
  native,
  target,
  pending,
  unavailable,
  choice,
  request,
  started,
  following,
}: {
  address: ArtifactContextAddress
  native: NativeLaunch
  target: ContextDraftTarget | undefined
  pending: PendingDraft
  unavailable: boolean
  choice: AgentLaunchValue
  request: string
  started: { current: boolean }
  following: { current: boolean }
}) {
  const asked = useAskedStart(address)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the words arriving is what starts it
  useEffect(() => {
    if (!asked || native.busy || !target || !pending) return
    const ask = takeAskedStart(address)
    if (!ask) return
    if (unavailable || !sameLaunchChoice(ask.choice, choice)) {
      ask.done(false)
      return
    }
    started.current = false
    following.current = true
    void native.start(request, pending, target).then(() => {
      following.current = false
      ask.done(started.current)
    })
  }, [asked, pending, target, native.busy, unavailable])
}

/** Whether an answer to a start still has somewhere to go. */
function useLiveStart() {
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  // A start the point-and-ask bar asked for goes through even when the agent's window replaces this
  // card while it starts: the person already sent the words.
  const following = useRef(false)
  const live = useRef({
    get current() {
      return mounted.current || following.current
    },
  })
  return { live: live.current, following }
}

/** The same request as a command for the person's own agent. */
function OutsideRequest({
  open,
  onOpen,
  file,
  copy,
  busy,
  words,
  text,
  onText,
  revision,
}: {
  open: boolean
  onOpen: ((open: boolean) => void) | undefined
  file: string
  copy: ReturnType<typeof useArtifactOutsideCopy>
  busy: boolean
  /** The words and what they carry with them, as the agent reads them. */
  words: string
  /** The words alone, as the field shows them. */
  text: string
  onText: (text: string) => void
  revision: string | undefined
}) {
  return (
    <OutsideDialog
      open={open}
      onClose={() => onOpen?.(false)}
      request={
        copy.command ??
        `Using QualityLayer, update this artifact: ${words.trim() || "…"}\n\nIts current source is added when you copy.`
      }
      copyLabel="Copy request"
      busy={busy}
      disabled={!words.trim()}
      copied={copy.copied}
      error={copy.problem}
      context={{
        label: copy.folder ? "Artifact folder" : "Artifact source",
        path: copy.folder || file,
      }}
      onCopy={() => void copy.copy(words, revision)}
    >
      <RequestField
        className="q-outside-field"
        value={text}
        onChange={onText}
        disabled={busy}
        labelled
      />
    </OutsideDialog>
  )
}

export function ArtifactAgentLaunch(props: ArtifactAgentLaunchProps) {
  const { scope, id, file } = props.address
  return <ArtifactAgentLaunchForm key={JSON.stringify([scope, id, file])} {...props} />
}

function ArtifactAgentLaunchForm({
  contextTarget,
  address,
  title,
  installed,
  config,
  onStarted,
  contextApi = artifactSourceContext,
  outside = false,
  onOutside,
  terminal,
}: ArtifactAgentLaunchProps) {
  const runs = useOptionalRuns()
  const target = exactTarget(contextTarget, address)
  const pending = usePendingContextDraft(target)
  const scope = JSON.stringify([address.scope, address.id, address.file])
  // The agent chosen here or in the point-and-ask bar: one choice per artifact.
  const selected = useArtifactChoice(address)
  const setChoice = (next: AgentLaunchValue) => rememberArtifactChoice(address, next)
  const choice = launchChoice(selected, installed, config)
  const [request, setRequest] = useRequestDraft(scope)
  const mutex = useRef(false)
  const { live, following } = useLiveStart()
  const source = { address, contextApi, mutex, mounted: live }
  const started = useRef(false)
  const native = useArtifactNativeLaunch(
    source,
    choice,
    () => {
      started.current = true
      onStarted?.()
    },
    target,
  )
  const copy = useArtifactOutsideCopy(source)
  const busy = native.busy || copy.busy
  const inApp = choice.agent !== "other" && runs?.support?.supported === true
  const unavailable =
    !inApp || !launchAgentAvailable(choice.agent, installed) || runs?.support?.canStart === false
  useEffect(() => shareInstalledAgents(installed), [installed])
  useAskedStartRun({
    address,
    native,
    target,
    pending,
    unavailable,
    choice,
    request,
    started,
    following,
  })
  const changeRequest = (value: string) => {
    setRequest(value)
    copy.clear()
  }
  const contextual = pending !== undefined
  const activeDraft = pending?.current ?? { text: request, context: undefined, files: [] }
  const ready = Boolean(activeDraft.text.trim() || activeDraft.context || activeDraft.files.length)
  const outsideWords = pending ? serializeMessageDraft(pending.current) : request
  const changeOutside = (value: string) => {
    if (pending && target) {
      editPendingContextDraft(target, { ...pending, current: { ...pending.current, text: value } })
      copy.clear()
    } else changeRequest(value)
  }
  return (
    <section className="q-agent-ready" aria-label={`Agent for ${title}`}>
      <div className="q-agent-ready-card" data-testid="artifact-agent-card">
        <h2 className="q-agent-ready-head">
          <SquarePenIcon size={14} aria-hidden="true" />
          Iterate on this artifact
        </h2>
        {target && pending ? (
          <fieldset disabled={busy}>
            <ContextDraftHandoff
              target={target}
              unsupported={unavailable}
              onTerminal={terminal?.open}
            />
          </fieldset>
        ) : (
          <RequestField
            className="block text-sm"
            value={request}
            onChange={changeRequest}
            disabled={busy}
            labelled={false}
          />
        )}
        <AgentLaunchFields
          value={choice}
          onChange={(patch) => setChoice(patchArtifactChoice(choice, patch, config))}
          installed={installed}
          supported={runs?.support?.supported === true}
          disabled={busy}
          canConfigure={runs?.support?.canConfigure !== false}
          scope="Artifact agent"
          nativeOnly
          location={false}
        />
        {unavailable ? null : (
          <PermissionsOff
            agent={choice.agent}
            permission={config ? defaultPermissionChoice(config, choice.agent) : null}
          />
        )}
        <div className="q-agent-ready-actions">
          <StartAction
            contextual={contextual}
            terminalOnly={!inApp}
            busy={native.busy}
            unavailable={unavailable}
            ready={ready}
            failed={native.problem !== undefined}
            start={() => {
              if (!unavailable) void native.start(request, pending, target)
            }}
          />
        </div>
      </div>
      {unavailable ? (
        <p className="q-lands-note">
          {runs?.support?.reason ?? "Choose an installed agent, or run it in your own agent."}
        </p>
      ) : null}
      {native.problem ? (
        <p role="alert" className="mt-3 text-sm">
          {native.problem}
        </p>
      ) : null}
      <AgentTabLinks terminal={terminal} onOutside={() => onOutside?.(true)} />
      <OutsideRequest
        open={outside}
        onOpen={onOutside}
        file={address.file}
        copy={copy}
        busy={busy}
        words={outsideWords}
        text={activeDraft.text}
        onText={changeOutside}
        revision={pending?.current.context?.revision}
      />
    </section>
  )
}
