// What still keeps a factory from running on this computer, one thing at a time with its move: a
// definition with errors, an agent or a tool to install, a .gitignore line.
// Nothing shows for a factory that is ready.
import {
  BotIcon,
  GitBranchIcon,
  type LucideIcon,
  SquareTerminalIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { type ReactElement, type ReactNode, useState } from "react"
import { agentName } from "../../core/live/liveness.ts"
import type {
  FactorySpec,
  FactoryTeammateReadiness,
  LocalRoleBinding,
} from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import { routeHash } from "../hooks-route-hash.ts"
import { errorWords, plural } from "./factory-format.ts"
import { bindingAgent, bindingProblem, roleName } from "./factory-words.ts"

export type FactoryReadinessBarProps = {
  spec: FactorySpec
  readiness: FactoryTeammateReadiness
  /** The panel beside the drawing already shows a mistake in the definition and what Git ignores. */
  settingsShown?: boolean
  onApplyGitignorePatch?: () => Promise<void>
}

type Gap = {
  Icon: LucideIcon
  tone?: "danger"
  /** What is missing, in a few words. */
  state: string
  detail: ReactNode
}

const BLOCKING: ReadonlySet<LocalRoleBinding["status"]> = new Set([
  "missing-cli",
  "missing-auth",
  "family-conflict",
  "permission-blocked",
])

/** `Lead and Reviewer`, `Lead, Reviewer and 2 more`. */
function roleList(roles: readonly string[]): string {
  if (roles.length > 3) return `${roles.slice(0, 2).join(", ")} and ${roles.length - 2} more`
  const last = roles.at(-1) ?? ""
  return roles.length > 1 ? `${roles.slice(0, -1).join(", ")} and ${last}` : last
}

const firstBlocked = (bindings: readonly LocalRoleBinding[]) =>
  bindings.find((b) => BLOCKING.has(b.status))

/** A role that waits for an agent: another one is chosen in Settings › Models, a first one set up in Agents. */
function AgentMove({ binding: { remediation } }: { binding: LocalRoleBinding }) {
  const { action, switchTo } = remediation ?? {}
  const roles = action === "map-role"
  return (
    <a
      className="q-btn sm"
      href={routeHash({
        view: "settings",
        tab: roles ? "models" : "agents",
        ...(roles && switchTo ? { modelAgent: switchTo } : {}),
      })}
    >
      <BotIcon size={14} aria-hidden="true" />
      {switchTo
        ? `Switch to ${agentName(switchTo)} in Settings › Models`
        : `Open Settings › ${roles ? "Models" : "Agents"}`}
    </a>
  )
}

/** Every role that waits for the same agent, in one sentence. */
function agentGap(bindings: readonly LocalRoleBinding[]): Gap | null {
  const first = firstBlocked(bindings)
  if (!first) return null
  const agent = bindingAgent(first)
  const same = bindings.filter((b) => b.status === first.status && bindingAgent(b) === agent)
  const roles = roleList([...new Set(same.map((b) => roleName(b.workerId)))])
  return {
    Icon: BotIcon,
    state: agent
      ? `${agent} is ${bindingProblem(first)}`
      : `No agent for ${roles} on this computer`,
    detail: agent ? `This factory uses it for ${roles}.` : null,
  }
}

function toolGap({ requiredTools }: FactoryTeammateReadiness): Gap | null {
  const missing = requiredTools.find((t) => t.required && !t.available)
  if (!missing) return null
  return {
    Icon: SquareTerminalIcon,
    state: `${missing.tool} is not installed`,
    detail: missing.remediation ?? null,
  }
}

function ignoredGap({ gitVisibility }: FactoryTeammateReadiness): Gap | null {
  if (gitVisibility.overall !== "ignored") return null
  const file = gitVisibility.files.find((f) => f.state === "ignored")
  const line = file?.ignoreLine ? `:${file.ignoreLine}` : ""
  return {
    Icon: GitBranchIcon,
    state: "Git ignores this factory",
    detail: (
      <>
        <code>
          {file?.ignoreSource ?? ".gitignore"}
          {line}
        </code>
        {file?.ignorePattern ? ` (${file.ignorePattern})` : ""} keeps it on this computer only.
      </>
    ),
  }
}

function definitionGap(spec: FactorySpec, readiness: FactoryTeammateReadiness): Gap | null {
  if (readiness.validDefinition) return null
  const errors = spec.diagnostics.filter((d) => d.severity === "error")
  return {
    Icon: TriangleAlertIcon,
    tone: "danger",
    state: `The definition has ${plural(errors.length || 1, "error")}`,
    detail: errors[0]?.message ?? null,
  }
}

function otherGap(readiness: FactoryTeammateReadiness): Gap | null {
  if (readiness.readyOnThisMachine) return null
  return {
    Icon: TriangleAlertIcon,
    state: "Cannot run on this computer yet",
    detail: readiness.unsupportedCapabilities[0]?.detail ?? null,
  }
}

/** The one thing to settle first; null when the factory can run here. */
function firstGap({ spec, readiness, settingsShown }: FactoryReadinessBarProps): Gap | null {
  const mistaken = definitionGap(spec, readiness)
  if (mistaken) return settingsShown ? null : mistaken
  return (
    agentGap(readiness.bindings) ??
    toolGap(readiness) ??
    (spec.builtIn || settingsShown ? null : ignoredGap(readiness)) ??
    otherGap(readiness)
  )
}

const canUnignore = (gap: Gap, { gitVisibility }: FactoryTeammateReadiness): boolean =>
  gap.Icon === GitBranchIcon && Boolean(gitVisibility.suggestedGitignorePatch)

/** Takes the line that hides the factory out of .gitignore. */
function LetGitSeeIt({
  onApply,
  onError,
}: {
  onApply: () => Promise<void>
  onError: (message: string | null) => void
}) {
  const [patching, setPatching] = useState(false)

  async function handlePatch() {
    setPatching(true)
    onError(null)
    try {
      await onApply()
    } catch (err) {
      onError(errorWords(err, "Could not update .gitignore."))
    } finally {
      setPatching(false)
    }
  }

  return (
    <Button size="xs" variant="default" disabled={patching} onClick={handlePatch}>
      {patching ? "Sharing…" : "Let Git see it"}
    </Button>
  )
}

export function FactoryReadinessBar(props: FactoryReadinessBarProps): ReactElement | null {
  const { readiness, onApplyGitignorePatch } = props
  const [error, setError] = useState<string | null>(null)
  const gap = firstGap(props)
  if (gap === null) return null
  const blocked = gap.Icon === BotIcon ? firstBlocked(readiness.bindings) : undefined
  const patch = canUnignore(gap, readiness) ? onApplyGitignorePatch : undefined

  return (
    <div className="fac-ready-bar" role="status" data-testid="factory-readiness-bar">
      <span className="fac-ready-state" data-tone={gap.tone}>
        <gap.Icon size={14} aria-hidden="true" />
        {gap.state}
      </span>
      {gap.detail ? <span className="fac-ready-detail">{gap.detail}</span> : null}
      {error ? (
        <span className="fac-ready-detail text-destructive" role="alert">
          {error}
        </span>
      ) : null}
      <div className="fac-ready-actions">
        {blocked ? <AgentMove binding={blocked} /> : null}
        {patch ? <LetGitSeeIt onApply={patch} onError={setError} /> : null}
      </div>
    </div>
  )
}
