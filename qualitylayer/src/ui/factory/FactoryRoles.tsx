// Which agent takes each of a factory's roles on this computer. Roles with the same agent and model
// share a row, so a factory with six roles and one agent is one line.
import { CircleDashedIcon } from "lucide-react"
import { modelName } from "../../core/agents/model-values.ts"
import type { LocalRoleBinding } from "../../factory-contracts.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { humanAgentName } from "./factory-helpers.ts"
import { bindingAgent, bindingProblem, roleName } from "./factory-words.ts"

/** An agent with its model, or why none can take the role. */
export function RoleAgent({ binding }: { binding: LocalRoleBinding | undefined }) {
  const problem = binding ? bindingProblem(binding) : "no agent"
  const agent = binding?.resolvedAgent
  if (agent && !problem)
    return (
      <span className="fac-role-cell">
        <AgentMark agent={agent} size={13} />
        <span>
          {humanAgentName(agent)}
          {binding.resolvedModel ? ` · ${modelName(agent, binding.resolvedModel)}` : ""}
        </span>
      </span>
    )
  const waits = binding ? bindingAgent(binding) : null
  return (
    <span className="fac-role-cell">
      <CircleDashedIcon size={13} aria-hidden="true" />
      <span>{[waits, problem].filter(Boolean).join(" ")}</span>
    </span>
  )
}

/** Who steps in for a chosen agent that is missing: `standing in for Claude Code`; null when nobody does. */
export const standInWords = ({ standsInFor }: LocalRoleBinding): string | null =>
  standsInFor ? `standing in for ${humanAgentName(standsInFor)}` : null

/** A second opinion from the builder's own model maker, or by a stand-in, is said beside its role. */
function roleOf(binding: LocalRoleBinding): string {
  const notes = [
    binding.status === "degraded-same-family" ? "same model maker" : null,
    standInWords(binding),
  ].filter(Boolean)
  const role = roleName(binding.workerId)
  return notes.length > 0 ? `${role} (${notes.join(", ")})` : role
}

export function FactoryRoles({ bindings }: { bindings: readonly LocalRoleBinding[] }) {
  const rows = new Map<string, { binding: LocalRoleBinding; roles: Set<string> }>()
  for (const binding of bindings) {
    const problem = bindingProblem(binding)
    const key = [bindingAgent(binding), problem ?? binding.resolvedModel].join("|")
    const row = rows.get(key) ?? { binding, roles: new Set<string>() }
    row.roles.add(roleOf(binding))
    rows.set(key, row)
  }
  return (
    <ul className="fac-roles">
      {[...rows].map(([key, { binding, roles }]) => (
        <li key={key}>
          <RoleAgent binding={binding} />
          <span className="fac-note">{[...roles].join(", ")}</span>
        </li>
      ))}
    </ul>
  )
}
