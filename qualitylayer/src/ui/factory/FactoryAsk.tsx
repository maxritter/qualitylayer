// One place to ask an agent for a change of the open factory: a line at the panel's end that knows the
// open stage and grows once it is written in. A factory of one's own gets a draft from the agent; a
// built-in one is copied to a repository first.
import { CopyIcon, PlayIcon, SendIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { Config } from "../../core/config-values.ts"
import { defaultPermissionChoice } from "../../core/run/launch-spec.ts"
import type { FactoryRef, FactoryStageDef } from "../../factory-contracts.ts"
import type { SubagentModels } from "../api.ts"
import { Button } from "../components/ui/button.tsx"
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
import { useOptionalRuns } from "../run-context.tsx"
import { runColors } from "../runs-api.ts"
import { errorWords } from "./factory-format.ts"
import { refinePrompt } from "./refine-prompt.ts"

export type AskSettings = { config: Config | null; installed: readonly SubagentModels[] | null }

/** Where the words of a first request are kept. */
export const askScope = (projectId: string, factoryId: string): string =>
  `factory ${projectId} ${factoryId}`

export type AskProps = {
  factoryRef: FactoryRef
  relDir: string
  stage: FactoryStageDef | null
  settings: AskSettings
  /** The mistake that keeps the definition from being read: the agent is asked to fix it. */
  broken: { words: string; at: string } | null
  /** Opened from elsewhere on the page. */
  open: boolean
  onOpen: (open: boolean) => void
  /** The agent works now: its session shows instead. */
  onStarted: () => void
  /** From the click on Start until the agent works or cannot: the text it gets stays as it is. */
  onStarting: (starting: boolean) => void
  /** Hands the person's own unsaved YAML to the draft before the agent starts. */
  onBegin: () => Promise<void>
  /** A built-in factory: asks for the copy, which takes the words along. */
  onCopy?: (seed: string) => void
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

type Request = { text: string; setText: (text: string) => void }

/** Starts the chosen agent on the factory's draft, with the words and the open stage. */
function useStart(
  { factoryRef, stage, settings, onStarted, onStarting, onBegin }: AskProps,
  { text, setText }: Request,
) {
  const runs = useOptionalRuns()
  const [selected, setSelected] = useState<AgentLaunchValue | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const { config, installed } = settings
  const choice = launchChoice(selected ?? rememberedChoice(settings, runs), installed, config)
  const supported = runs?.support?.supported === true
  const canStart = supported && runs?.support?.canStart !== false

  async function start() {
    if (!runs) return
    setBusy(true)
    onStarting(true)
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
          request: text.trim(),
        },
        idempotencyKey: crypto.randomUUID(),
        works: "checkout",
        settings: { answers: "app", model: choice.model, effort: choice.effort },
        colors: runColors(),
      })
      setText("")
      runs.select(run.id)
      onStarted()
    } catch (cause) {
      setProblem(errorWords(cause, "The agent could not start."))
    } finally {
      setBusy(false)
      onStarting(false)
    }
  }
  return {
    choice,
    change: (patch: Partial<AgentLaunchValue>) => setSelected({ ...choice, ...patch }),
    supported,
    canConfigure: runs?.support?.canConfigure !== false,
    available: canStart && isInstalled(choice.agent, installed),
    reason: runs?.support?.reason,
    busy,
    problem,
    start: () => void start(),
  }
}

type Start = ReturnType<typeof useStart>

/** The request taken along to an agent outside the App. */
function Outside({ ask, request, busy }: { ask: AskProps; request: Request; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  const { factoryRef, relDir, stage } = ask
  const prompt = refinePrompt({
    factoryId: factoryRef.factoryId,
    relDir,
    ...(stage ? { stageName: stage.displayName } : {}),
    goal: request.text,
  })
  return (
    <>
      <AgentTabLinks onOutside={() => setOpen(true)} />
      <OutsideDialog
        open={open}
        onClose={() => {
          setOpen(false)
          setCopied(false)
        }}
        request={prompt}
        copyLabel="Copy request"
        disabled={!request.text.trim()}
        copied={copied}
        error={problem}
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
          value={request.text}
          onChange={request.setText}
          disabled={busy}
          labelled
        />
      </OutsideDialog>
    </>
  )
}

/** The agent that takes the request, and why it cannot start. */
function AgentChoice({
  settings: { config, installed },
  start,
}: Pick<AskProps, "settings"> & { start: Start }) {
  const { choice, available } = start
  return (
    <>
      <AgentLaunchFields
        value={choice}
        onChange={start.change}
        installed={installed}
        supported={start.supported}
        disabled={start.busy}
        canConfigure={start.canConfigure}
        scope="Factory agent"
        nativeOnly
        location={false}
      />
      {available && choice.agent !== "other" ? (
        <PermissionsOff
          agent={choice.agent}
          permission={config ? defaultPermissionChoice(config, choice.agent) : null}
        />
      ) : (
        <p className="fac-note">
          {start.reason ?? "Choose an installed agent, or run it in your own agent."}
        </p>
      )}
      {start.problem ? (
        <p role="alert" className="fac-error">
          {start.problem}
        </p>
      ) : null}
    </>
  )
}

function placeholder({ broken, stage }: AskProps): string {
  if (broken) return `Ask an agent to fix ${broken.at}…`
  return `Ask an agent to change ${stage?.displayName ?? "this factory"}…`
}

const fixWords = ({ words }: { words: string }) =>
  `factory.yaml has a mistake. Please fix it: ${words}`

/** One line until it is written in. */
function AskField({ ask, request, busy }: { ask: AskProps; request: Request; busy: boolean }) {
  const { broken, open, onOpen } = ask
  const { text, setText } = request
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (open) field.current?.focus({ preventScroll: true })
  }, [open])
  const write = () => {
    if (open) return
    if (broken && !text) setText(fixWords(broken))
    onOpen(true)
  }
  return (
    <span className="fac-pan-ask-field">
      <textarea
        ref={field}
        rows={open ? 3 : 1}
        maxLength={8000}
        aria-label="What should change?"
        placeholder={placeholder(ask)}
        value={text}
        disabled={busy}
        onFocus={write}
        onChange={(event) => setText(event.target.value)}
      />
      {open ? null : (
        <Button
          size="icon-xs"
          variant="ghost"
          title="Write to an agent"
          aria-label="Write to an agent"
          onClick={write}
        >
          <SendIcon aria-hidden="true" />
        </Button>
      )}
    </span>
  )
}

/** What Start leads to, and the two ways on. */
function AskEnd({ ask, ready, busy }: { ask: AskProps; ready: boolean; busy: boolean }) {
  const { stage, onOpen, onCopy } = ask
  const [Icon, words] = onCopy
    ? ([CopyIcon, "Copy and start…"] as const)
    : ([PlayIcon, busy ? "Starting…" : "Start"] as const)
  return (
    <span className="fac-pan-ask-go">
      <small>
        {stage ? `About ${stage.displayName}. ` : ""}
        {onCopy ? "Works on a copy in a repository you choose." : "Works on a draft. You save it."}
      </small>
      <Button size="sm" variant="ghost" onClick={() => onOpen(false)}>
        Cancel
      </Button>
      <Button size="sm" type="submit" disabled={!ready}>
        <Icon aria-hidden="true" />
        {words}
      </Button>
    </span>
  )
}

export function FactoryAsk(props: AskProps) {
  const { factoryRef, stage, open, onOpen, onCopy } = props
  const [text, setText] = useRequestDraft(askScope(factoryRef.projectId, factoryRef.factoryId))
  const request = { text, setText }
  const start = useStart(props, request)
  const { busy, available } = start
  const words = text.trim()
  const ready = words !== "" && !busy && (onCopy !== undefined || available)
  const send = () => {
    if (onCopy) onCopy(stage ? `${stage.displayName}: ${words}` : words)
    else start.start()
  }
  return (
    <form
      className="fac-pan-ask"
      data-open={open}
      data-testid="factory-ask"
      aria-label="Ask an agent"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready) send()
      }}
      onKeyDown={(event) => {
        // A menu of the form stands outside it on the page: its Escape closes only the menu.
        if (event.key === "Escape" && event.currentTarget.contains(event.target as Node))
          onOpen(false)
      }}
    >
      <AskField ask={props} request={request} busy={busy} />
      {open && !onCopy ? <AgentChoice settings={props.settings} start={start} /> : null}
      {open ? <AskEnd ask={props} ready={ready} busy={busy} /> : null}
      {open && !onCopy ? <Outside ask={props} request={request} busy={busy} /> : null}
    </form>
  )
}
