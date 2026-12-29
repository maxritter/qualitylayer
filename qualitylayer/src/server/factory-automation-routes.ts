// `/api/factories/automations*`: a factory's triggers on this machine, their switch and a dry run.

import { reportPage } from "../core/automations/report-page.ts"
import { canonicalFactoryId } from "../core/factory/discovery.ts"
import { factoryEngine } from "../core/factory/index.ts"
import { readReportPage } from "../core/factory-runtime/automation-runs.ts"
import {
  listAutomationRuntimeStates,
  setAutomationLocallyEnabled,
  simulateAutomationTrigger,
} from "../core/factory-runtime/inbound-scheduler.ts"
import { type AutomationState, roundTerms } from "../core/factory-runtime/round-terms.ts"
import { ownValue } from "../core/own-value.ts"
import type { FactoryRef, LocalAutomationRuntimeState } from "../factory-contracts.ts"
import {
  errJson,
  forbiddenWatchOnly,
  okJson,
  parseFactoryRefFromParams,
  resolveCheckout,
} from "./factory-helpers.ts"
import type { FactoryRouteDeps } from "./factory-routes.ts"
import { body } from "./http-result.ts"

export async function handleAutomationReport(deps: FactoryRouteDeps, url: URL) {
  const checkout = await resolveCheckout(deps.ctx, url.searchParams.get("projectId") ?? "")
  const page =
    checkout &&
    (await readReportPage(deps.ctx, checkout.projectId, url.searchParams.get("runId") ?? ""))
  if (!page) return errJson(404, "not_found", "Report unavailable. The summary is still in Runs.")
  return okJson({ html: reportPage(page) })
}

/** The state with what the trigger does without asking, when it starts a background factory. */
async function withTerms(
  { ctx }: FactoryRouteDeps,
  factory: Parameters<typeof roundTerms>[1],
  state: LocalAutomationRuntimeState,
): Promise<AutomationState> {
  const automation = ownValue(factory.spec.automations, state.automationId)
  return factory.spec.background && automation
    ? { ...state, round: await roundTerms(ctx, factory, automation) }
    : state
}

export async function handleAutomationsList(deps: FactoryRouteDeps, url: URL): Promise<Response> {
  const rawRef = parseFactoryRefFromParams(url)
  if (!rawRef) return errJson(400, "bad_args", "projectId and factoryId are required.")
  const checkout = await resolveCheckout(deps.ctx, rawRef.projectId, rawRef.checkoutId)
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const ref: FactoryRef = {
    projectId: checkout.projectId,
    checkoutId: checkout.checkoutId,
    factoryId: rawRef.factoryId,
  }
  const engine = deps.engine ?? factoryEngine
  const loaded = await engine.loadFactory(deps.ctx, ref)
  const items = await listAutomationRuntimeStates(deps.ctx, {
    ref,
    checkoutRoot: checkout.root,
    spec: loaded.spec,
    definitionDigest: loaded.treeDigest,
  })
  const factory = { ...loaded, ref, checkoutRoot: checkout.root }
  return okJson({
    items: await Promise.all(items.map((item) => withTerms(deps, factory, item))),
  })
}

const text = (value: unknown): string => (typeof value === "string" ? value : "")

type Toggle = {
  projectId: string
  checkoutId: string
  factoryId: string
  automationId: string
  definitionDigest: string
  enabled: boolean
}

/** The switch a request asks for, or why it cannot be asked. */
async function toggleOf(deps: FactoryRouteDeps, request: Request): Promise<Toggle | Response> {
  const raw = await body(request)
  const named = {
    projectId: text(raw.projectId),
    factoryId: text(raw.factoryId),
    automationId: text(raw.automationId),
    definitionDigest: text(raw.definitionDigest),
  }
  const enabled = typeof raw.enabled === "boolean" ? raw.enabled : null
  // It then works on this computer by itself, so switching it on is the person's own act, as allowing
  // a component's commands is. Anyone who may change things may switch it off.
  if (enabled === true && deps.humanSessionId === null)
    return errJson(403, "forbidden", "Only the person switches an automation on, in the App.")
  if (!Object.values(named).every(Boolean) || enabled === null)
    return errJson(
      400,
      "bad_args",
      "projectId, factoryId, automationId, enabled, and definitionDigest are required.",
    )
  return { ...named, checkoutId: text(raw.checkoutId), enabled }
}

/** Switches one trigger of the factory as it is now. */
async function applyToggle(deps: FactoryRouteDeps, toggle: Toggle): Promise<Response> {
  const { automationId, enabled, definitionDigest } = toggle
  const checkout = await resolveCheckout(deps.ctx, toggle.projectId, toggle.checkoutId)
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const ref: FactoryRef = {
    projectId: checkout.projectId,
    checkoutId: checkout.checkoutId,
    factoryId: toggle.factoryId,
  }
  const engine = deps.engine ?? factoryEngine
  const loaded = await engine.loadFactory(deps.ctx, ref)
  if (enabled && definitionDigest !== loaded.treeDigest)
    return errJson(
      409,
      "conflict",
      "This factory changed since the page showed it. Read it again, then switch the automation on.",
    )
  const factory = { ...loaded, ref, checkoutRoot: checkout.root }
  const automation = ownValue(loaded.spec.automations, automationId)
  const terms =
    enabled && loaded.spec.background && automation
      ? await roundTerms(deps.ctx, factory, automation)
      : null
  // Why it cannot be on: who works in it, or a repository that cannot be copied.
  const item =
    terms?.refusal ??
    (await setAutomationLocallyEnabled(
      deps.ctx,
      { ...factory, definitionDigest: loaded.treeDigest },
      { automationId, enabled },
    ).catch((error: Error) => error.message))
  if (typeof item === "string") return errJson(409, "conflict", item)
  if (!item) return errJson(404, "not_found", `Automation "${automationId}" not found.`)
  deps.onMutated?.()
  return okJson({ item: await withTerms(deps, factory, item) })
}

export async function handleAutomationToggle(
  deps: FactoryRouteDeps,
  request: Request,
): Promise<Response> {
  if (!deps.mayChange) return forbiddenWatchOnly()
  const toggle = await toggleOf(deps, request)
  return toggle instanceof Response ? toggle : applyToggle(deps, toggle)
}

export async function handleAutomationTest(
  deps: FactoryRouteDeps,
  request: Request,
): Promise<Response> {
  const raw = await body(request)
  const projectId = text(raw.projectId)
  const checkoutId = text(raw.checkoutId)
  const factoryId = text(raw.factoryId)
  const automationId = text(raw.automationId)
  const sampleEvent =
    raw.sampleEvent && typeof raw.sampleEvent === "object" && !Array.isArray(raw.sampleEvent)
      ? (raw.sampleEvent as Record<string, unknown>)
      : undefined
  // A dry run reads only the definition, so a built-in needs no repository: the shipped one is used.
  const builtIn = canonicalFactoryId(factoryId).startsWith("ql/")
  if (!factoryId || !automationId || (!projectId && !builtIn)) {
    return errJson(400, "bad_args", "projectId, factoryId, and automationId are required.")
  }
  const checkout = projectId
    ? await resolveCheckout(deps.ctx, projectId, checkoutId)
    : { projectId: "", checkoutId: "", root: deps.ctx.home }
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const engine = deps.engine ?? factoryEngine
  const loaded = await engine.loadFactory(deps.ctx, {
    projectId: checkout.projectId,
    checkoutId: checkout.checkoutId,
    factoryId,
  })
  return okJson(simulateAutomationTrigger(loaded.spec, automationId, sampleEvent))
}
