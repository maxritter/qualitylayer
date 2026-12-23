// Changing a factory by asking: the draft its agent works on, read for the drawing, saved into the
// repository or discarded. The agent itself starts through `POST /api/agent-runs`, with its licence question.

import {
  beginWithOwnYaml,
  type DraftPlace,
  discardFactoryDraft,
  followLiveFactory,
  readFactoryDraft,
  saveFactoryDraft,
} from "../core/factory/draft.ts"
import { factoryLeaseKey, runTaskLeaseKey } from "../core/run/lease-checks.ts"
import { activeRun, listRuns } from "../core/run/registry.ts"
import type { Ctx } from "../ctx.ts"
import type { FactoryRef } from "../factory-contracts.ts"
import {
  errJson,
  forbiddenWatchOnly,
  okJson,
  parseFactoryRefFromParams,
  resolveCheckout,
} from "./factory-helpers.ts"
import type { FactoryRouteDeps } from "./factory-routes.ts"
import { body } from "./http-result.ts"

const NO_PLACE = () => errJson(404, "not_found", "Project or checkout not found.")

/** Whether an agent still works on this draft: without changes and without one there is none. */
function agentWorksOn(ctx: Ctx, place: DraftPlace, factory: string): boolean {
  const key = factoryLeaseKey({
    kind: "factory",
    project: place.projectId,
    checkout: place.checkoutId,
    factory,
    request: "",
  })
  return listRuns(ctx.home).some((run) => runTaskLeaseKey(run) === key && activeRun(ctx.home, run))
}

export async function handleDraftRead(deps: FactoryRouteDeps, url: URL): Promise<Response> {
  const ref = parseFactoryRefFromParams(url)
  if (!ref) return errJson(400, "bad_args", "projectId and factoryId are required.")
  const place = await resolveCheckout(deps.ctx, ref.projectId, ref.checkoutId)
  if (!place) return NO_PLACE()
  const draft = await readFactoryDraft(deps.ctx, place, ref.factoryId)
  const open = draft && (draft.files.length > 0 || agentWorksOn(deps.ctx, place, ref.factoryId))
  return okJson({ draft: open ? draft : null })
}

export async function handleDraftWrite(
  deps: FactoryRouteDeps,
  request: Request,
  action: "begin" | "merge" | "save" | "discard",
): Promise<Response> {
  if (!deps.mayChange) return forbiddenWatchOnly()
  const input = (await body(request)) as {
    ref?: FactoryRef
    yaml?: string
    digest?: string | null
    over?: boolean
  }
  const factory = input.ref?.factoryId
  if (!input.ref || !factory) return errJson(400, "bad_args", "Expected the factory's ref.")
  const place = await resolveCheckout(deps.ctx, input.ref.projectId, input.ref.checkoutId)
  if (!place) return NO_PLACE()
  if (action === "begin") {
    const { yaml, digest = null } = input
    if (typeof yaml !== "string") return errJson(400, "bad_args", "Expected the factory.yaml.")
    await beginWithOwnYaml(deps.ctx, place, factory, { yaml, digest })
    return okJson({ begun: true })
  }
  if (action === "merge") {
    await followLiveFactory(deps.ctx, place, factory, true)
    return okJson({ merging: true })
  }
  if (action === "discard") {
    await discardFactoryDraft(deps.ctx, place, factory)
    return okJson({ discarded: true })
  }
  const result = await saveFactoryDraft(deps.ctx, place, factory, input.over === true)
  if (!result) return errJson(404, "not_found", "This draft is no longer there.")
  if ("saved" in result) {
    if (!agentWorksOn(deps.ctx, place, factory)) await discardFactoryDraft(deps.ctx, place, factory)
    deps.onMutated?.()
  }
  return okJson({ result })
}
