import { NATIVE_AGENTS } from "../core/agents/ids.ts"
import { setAgentEffort, setSubagentModel, subagentModels } from "../core/agents/subagent-model.ts"
import { type Config, readConfig, writeConfig } from "../core/config.ts"
import { applyHerdrSetting } from "../core/install/herdr-panel.ts"
import { applyPermissionChoice } from "../core/install/permission-choice.ts"
import { readPersonal, saveInstructions } from "../core/instructions.ts"
import { touchesProtectedSettings } from "../core/run/contracts.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import * as api from "./api.ts"
import { type GuardConfig, sessionAuthority } from "./guard.ts"
import { body, json } from "./http-result.ts"

/** Writes a changed permission choice into the agents' own settings; a failure undoes the choice. */
async function followPermissionChoice(
  ctx: Ctx,
  patch: Record<string, unknown>,
  before: Config,
  saved: Config,
) {
  const changed = NATIVE_AGENTS.filter(
    (agent) =>
      (before.agents[agent].permMode === "own") !== (saved.agents[agent].permMode === "own"),
  )
  const applied = await applyPermissionChoice(ctx, "perm" in patch ? undefined : changed).catch(
    (cause) =>
      err({ code: "bad_args", message: cause instanceof Error ? cause.message : String(cause) }),
  )
  // The agents' own settings did not follow: the choice goes back too, and the person reads why.
  if (!applied.ok) {
    await writeConfig(ctx, {
      ...("perm" in patch ? { perm: before.perm, permChosen: before.permChosen } : {}),
      agents: Object.fromEntries(
        changed.map((agent) => [agent, { permMode: before.agents[agent].permMode }]),
      ),
    })
  }
  return applied
}

async function handleConfigRoute(
  ctx: Ctx,
  checked: GuardConfig,
  request: Request,
): Promise<Response | null> {
  if (request.method === "GET") return json(ok({ config: await api.getConfig(ctx) }))
  if (request.method !== "PUT") return null
  const patch = await body(request)
  if (touchesProtectedSettings(patch) && sessionAuthority(request, checked)?.keyPaired !== true) {
    return new Response("Only the App and browsers it opened may change run settings.", {
      status: 403,
    })
  }
  const before = "perm" in patch || "agents" in patch ? await readConfig(ctx) : null
  const saved = await api.putConfig(ctx, patch)
  // The Herdr panel follows its setting at once, as `settings set herdr` does; a failure leaves it
  // to the next update, and the saved value stands.
  if (saved.ok && "herdr" in patch) await applyHerdrSetting(ctx).catch(() => null)
  if (saved.ok && before !== null) {
    const applied = await followPermissionChoice(ctx, patch, before, saved.data)
    if (!applied.ok) return json(applied)
  }
  return json(saved.ok ? ok({ config: saved.data }) : saved)
}

async function handleInstructionsRoute(
  ctx: Ctx,
  checked: GuardConfig,
  request: Request,
): Promise<Response | null> {
  if (request.method === "GET") {
    const mine = await readPersonal(ctx)
    return Response.json(
      { text: mine?.text ?? "", updated: mine?.updated ?? 0 },
      { headers: { "cache-control": "no-store" } },
    )
  }
  if (request.method !== "PUT") return null
  if (sessionAuthority(request, checked)?.keyPaired !== true) {
    return new Response("Only the App and browsers it opened may change your instructions.", {
      status: 403,
    })
  }
  const input = await body(request)
  const saved = await saveInstructions(ctx, input.text, input.base)
  return Response.json(saved.body, {
    status: saved.status,
    headers: { "cache-control": "no-store" },
  })
}

async function handleSubagentsRoute(ctx: Ctx, request: Request): Promise<Response | null> {
  if (request.method === "GET") return json(ok({ agents: await subagentModels(ctx) }))
  if (request.method !== "PUT") return null
  const input = await body(request)
  const agent = String(input.agent ?? "")
  return json(
    input.effort !== undefined
      ? await setAgentEffort(ctx, agent, String(input.effort))
      : await setSubagentModel(ctx, agent, String(input.model ?? "")),
  )
}

export async function handleSettingsApiRoute(
  ctx: Ctx,
  checked: GuardConfig,
  section: string | undefined,
  request: Request,
): Promise<Response | null> {
  if (section === "config") return handleConfigRoute(ctx, checked, request)
  if (section === "instructions") return handleInstructionsRoute(ctx, checked, request)
  if (section === "subagents") return handleSubagentsRoute(ctx, request)
  return null
}
