// `/api/factories/automations*`: a factory's triggers on this machine, their switch and a dry run.

import { reportPage } from "../core/automations/report-page.ts"
import { canonicalFactoryId } from "../core/factory/discovery.ts"
import { factoryEngine } from "../core/factory/index.ts"
import { runAutomationNow } from "../core/factory-runtime/automation-now.ts"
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
  const loaded = await factoryEngine.loadFactory(deps.ctx, ref)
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

type Named = {
  projectId: string
  checkoutId: string
  factoryId: string
  automationId: string
  /** The factory as the page showed it. */
  definitionDigest: string
}

const namedIn = (raw: Record<string, unknown>): Named => ({
  projectId: text(raw.projectId),
  checkoutId: text(raw.checkoutId),
  factoryId: text(raw.factoryId),
  automationId: text(raw.automationId),
  definitionDigest: text(raw.definitionDigest),
})

const isComplete = ({ checkoutId: _optional, ...needed }: Named): boolean =>
  Object.values(needed).every(Boolean)

/** The factory as its checkout holds it now, with the trigger that is named. */
async function factoryOf(deps: FactoryRouteDeps, named: Named) {
  const checkout = await resolveCheckout(deps.ctx, named.projectId, named.checkoutId)
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const ref: FactoryRef = {
    projectId: checkout.projectId,
    checkoutId: checkout.checkoutId,
    factoryId: named.factoryId,
  }
  const loaded = await factoryEngine.loadFactory(deps.ctx, ref)
  const automation = ownValue(loaded.spec.automations, named.automationId)
  if (!automation) return errJson(404, "not_found", `Automation "${named.automationId}" not found.`)
  const factory = { ...loaded, ref, checkoutRoot: checkout.root }
  return { factory, automation, unseen: named.definitionDigest !== loaded.treeDigest }
}
type Found = Exclude<Awaited<ReturnType<typeof factoryOf>>, Response>

const changedSince = (then: string) =>
  errJson(
    409,
    "conflict",
    `This factory changed since the page showed it. Read it again, then ${then}.`,
  )

/** Switches one trigger of the factory as it is now. */
async function applyToggle(
  deps: FactoryRouteDeps,
  named: Named,
  enabled: boolean,
): Promise<Response> {
  const found = await factoryOf(deps, named)
  if (found instanceof Response) return found
  const { factory, automation, unseen } = found
  if (enabled && unseen) return changedSince("switch the automation on")
  const terms =
    enabled && factory.spec.background ? await roundTerms(deps.ctx, factory, automation) : null
  // Why it cannot be on: who works in it, or a repository that cannot be copied.
  const item =
    terms?.refusal ??
    (await setAutomationLocallyEnabled(
      deps.ctx,
      { ...factory, definitionDigest: factory.treeDigest },
      { automationId: named.automationId, enabled },
    ).catch((error: Error) => error.message))
  if (typeof item === "string") return errJson(409, "conflict", item)
  if (!item) return errJson(404, "not_found", `Automation "${named.automationId}" not found.`)
  deps.onMutated?.()
  return okJson({ item: await withTerms(deps, factory, item) })
}

export async function handleAutomationToggle(
  deps: FactoryRouteDeps,
  request: Request,
): Promise<Response> {
  if (!deps.mayChange) return forbiddenWatchOnly()
  const raw = await body(request)
  const named = namedIn(raw)
  const { enabled } = raw
  // It then works on this computer by itself, so switching it on is the person's own act, as allowing
  // a component's commands is. Anyone who may change things may switch it off.
  if (enabled === true && deps.humanSessionId === null)
    return errJson(403, "forbidden", "Only the person switches an automation on, in the App.")
  if (!isComplete(named) || typeof enabled !== "boolean")
    return errJson(
      400,
      "bad_args",
      "projectId, factoryId, automationId, enabled, and definitionDigest are required.",
    )
  return applyToggle(deps, named, enabled)
}

/** Runs one round of the trigger as its factory is now. */
async function runOnce(deps: FactoryRouteDeps, { factory, automation }: Found): Promise<Response> {
  const terms = factory.spec.background ? await roundTerms(deps.ctx, factory, automation) : null
  if (terms?.refusal) return errJson(409, "conflict", terms.refusal)
  const { ref, checkoutRoot } = factory
  const result = await runAutomationNow(
    deps.ctx,
    { ref, checkoutRoot, automationId: automation.id },
    { digest: factory.treeDigest },
  )
  deps.onMutated?.()
  const items = await listAutomationRuntimeStates(deps.ctx, {
    ...factory,
    definitionDigest: factory.treeDigest,
  })
  const item = items.find(({ automationId }) => automationId === automation.id)
  return okJson({ result, item: item && (await withTerms(deps, factory, item)) })
}

/** One round now. The press is the person's yes to this one; the switch stays as it is. */
export async function handleAutomationRun(
  deps: FactoryRouteDeps,
  request: Request,
): Promise<Response> {
  if (!deps.mayChange) return forbiddenWatchOnly()
  if (deps.humanSessionId === null)
    return errJson(403, "forbidden", "Only the person starts a round here, in the App.")
  const named = namedIn(await body(request))
  if (!isComplete(named))
    return errJson(
      400,
      "bad_args",
      "projectId, factoryId, automationId, and definitionDigest are required.",
    )
  const found = await factoryOf(deps, named)
  if (found instanceof Response) return found
  return found.unseen ? changedSince("run it") : runOnce(deps, found)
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
  const loaded = await factoryEngine.loadFactory(deps.ctx, {
    projectId: checkout.projectId,
    checkoutId: checkout.checkoutId,
    factoryId,
  })
  return okJson(simulateAutomationTrigger(loaded.spec, automationId, sampleEvent))
}
