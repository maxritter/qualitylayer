// The one line that says an agent is about to start without its own permission prompts. It stands
// wherever the App starts an agent, so the same setting is never said in one place and silent in another.
// Quiet on purpose: it is a setting the person chose, not something that waits for them.

import { HandIcon, type LucideIcon, ShieldAlertIcon } from "lucide-react"
import { AGENT_NAMES, isNativeAgent } from "../../core/agents/ids.ts"
import type { DefaultsAgent } from "../../core/config-values.ts"
import {
  type defaultPermissionChoice,
  permissionDescription,
  resolvePermission,
} from "../../core/run/launch-spec.ts"
import { routeHash } from "../hooks-route-hash.ts"
import { InfoHint } from "../kit/InfoHint.tsx"
import { leaving } from "../kit/leaving.ts"
import "./permissions-off.css"

type Permission = ReturnType<typeof defaultPermissionChoice>

/** What an agent may do when it starts: its mark, whether its prompts are off, and the words for it. */
export function permissionFacts(
  agent: DefaultsAgent,
  permission: Permission,
): { off: boolean; words: string; icon: LucideIcon } {
  const { level } = resolvePermission(agent, permission.perm, permission.permMode)
  const off = level === "bypass"
  // Pi has no prompts to keep, which its own description says.
  if (level === "own" && isNativeAgent(agent) && agent !== "pi")
    return { off, words: `Keeps ${AGENT_NAMES[agent]}’s own prompts`, icon: HandIcon }
  return off
    ? { off, words: "Runs without permission prompts", icon: ShieldAlertIcon }
    : {
        off,
        words: permissionDescription(agent, permission.perm, permission.permMode),
        icon: HandIcon,
      }
}

export function ChangePermissions({ onLeave }: { onLeave?: () => void }) {
  return (
    <a
      className="q-link"
      href={routeHash({ view: "settings", tab: "agents" })}
      aria-label="Change agent permissions"
      onClick={leaving(onLeave)}
    >
      Change
    </a>
  )
}

export function PermissionsOff({
  agent,
  permission,
  approvals = false,
  always = false,
  onLeave,
}: {
  agent: DefaultsAgent
  /** What the start asks for; null while the settings load, when nothing is claimed. */
  permission: Permission | null
  /** A task still stops for the person's own approvals. */
  approvals?: boolean
  /** Name the agent's permissions while its prompts are on, too. */
  always?: boolean
  onLeave?: () => void
}) {
  if (!permission) return null
  const { off, words, icon: Icon } = permissionFacts(agent, permission)
  if (!off && !always) return null
  return (
    <div
      role="status"
      className="q-perm-off"
      data-testid={off ? "permissions-off" : "permissions-line"}
    >
      <Icon size={14} aria-hidden="true" />
      <span>{off ? words : `Permissions · ${words}`}</span>
      {off && approvals ? (
        <InfoHint text="The agent runs commands and edits files without asking. The task still stops for your approvals." />
      ) : null}
      <ChangePermissions onLeave={onLeave} />
    </div>
  )
}
