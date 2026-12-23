// What the usage pages make of one answer: which agents are billed by use and which are on a plan,
// the week and the day an agent held, and the change against the period before. Dollars belong to
// agents billed by use only; an agent on a plan has limits and tokens, and an agent whose billing is
// not known is treated as being on a plan. Pure, so the figures that must add up are checked without a page.

import type { AgentUsage, Usage, UsageBilling } from "../../core/cost/usage.ts"

/** Billed by use: an API key or a gateway. */
export const isKeyed = (
  agent: Pick<AgentUsage, "billing"> & Partial<Pick<AgentUsage, "accounting">>,
): boolean =>
  agent.billing === "key" || agent.billing === "gateway" || (agent.accounting?.spendCalls ?? 0) > 0

/** Whether an agent has a place in the pages at all: it is billed by use, is on a plan, or has used something. */
const present = (agent: AgentUsage): boolean =>
  agent.state === "counted" && (isKeyed(agent) || agent.billing === "plan" || agent.calls > 0)

/** The agents billed by use, in the catalog's order, whether or not they have used anything yet. */
export const keyedAgents = (usage: Usage): AgentUsage[] =>
  usage.agents.filter((agent) => agent.state === "counted" && isKeyed(agent))

/** Agents with proven subscription use, including an agent using both plans and metered providers. */
export const planAgents = (usage: Usage): AgentUsage[] =>
  usage.agents.filter(
    (agent) =>
      present(agent) && (agent.billing === "plan" || (agent.accounting?.planCalls ?? 0) > 0),
  )

/** Plans only, billed by use only, or both: what decides what the pages show. */
export function kindOf(usage: Usage): "plan" | "api" | "mixed" {
  const keyed = keyedAgents(usage).length > 0
  const plan = planAgents(usage).length > 0
  if (keyed && plan) return "mixed"
  return keyed ? "api" : "plan"
}

/** How an agent is billed, in one quiet word: the plan's name, `API key` or `Gateway`. */
export function billingWords(agent: { billing: UsageBilling; plan: string | null }): string {
  if (agent.billing === "key") return "API key"
  if (agent.billing === "gateway") return "Gateway"
  if (agent.billing === "unknown") return "Billing unknown"
  return agent.plan === null ? "Plan" : `${agent.plan} plan`
}

/** The change from `before` to `now` in whole percent; null when there was nothing before to compare with. */
export const changeAgainst = (now: number, before: number): number | null =>
  before > 0 ? Math.round(((now - before) / before) * 100) : null
