import { checkAgentHealth, readAgentHealth, settledSignIns } from "../../core/agents/health.ts"
import { AGENT_SETUP } from "../../core/agents/health-types.ts"
import { isNativeAgent, NATIVE_AGENTS, type NativeAgent } from "../../core/agents/ids.ts"
import { repairAgent } from "../../core/install/install.ts"
import { integrationHealth } from "../../core/install/integration.ts"
import { type Ctx, err } from "../../ctx.ts"
import { agentsLines } from "../plain-lines.ts"

const USAGE = `usage: qualitylayer agents list|check [all|${NATIVE_AGENTS.join("|")}] · qualitylayer agents repair <${NATIVE_AGENTS.join("|")}>`

type Request = { action: "list" | "check" | "repair"; selected: readonly NativeAgent[] }

/** The action and the agents it names, or null when the arguments are not one of the usages. */
function parse(args: string[]): Request | null {
  const [action = "list", target = "all", ...rest] = args
  const one = isNativeAgent(target)
  const valid =
    rest.length === 0 &&
    (action === "repair" ? one : ["list", "check"].includes(action) && (one || target === "all"))
  return valid
    ? { action: action as Request["action"], selected: one ? [target] : NATIVE_AGENTS }
    : null
}

/** Each selected agent's executable, its version and whether QualityLayer's own part of it is in place. */
async function report(ctx: Ctx, { action, selected }: Request) {
  if (action === "check") {
    await checkAgentHealth(ctx, selected)
    await settledSignIns(ctx)
  }
  const agents = await readAgentHealth(ctx)
  const integration = await integrationHealth(ctx, selected)
  return {
    scope:
      "Executable and version checks, each agent's sign-in as its own status command reports it (read on `check`, never by `list`), and whether QualityLayer's skills and hooks are in place.",
    agents: agents
      .filter((row) => selected.includes(row.agent))
      .map((row) => ({
        ...row,
        setup: AGENT_SETUP[row.agent],
        integration: integration.find((entry) => entry.agent === row.agent),
      })),
  }
}

export async function agentsCmd(ctx: Ctx, args: string[]) {
  const request = parse(args)
  if (request === null) return err({ code: "bad_args", message: USAGE })
  const repaired =
    request.action === "repair" ? await repairAgent(ctx, request.selected[0] as NativeAgent) : null
  if (repaired !== null && !repaired.ok) return repaired
  const read = await report(ctx, request)
  return {
    ok: true as const,
    data: { ...(repaired !== null ? { repaired: repaired.data } : {}), ...read },
    terminalText: agentsLines(read.agents, repaired?.data.agent ?? null),
  }
}
