// Changing a factory by asking: the draft its agent works on, read for the drawing, saved into the
// repository or discarded. The agent itself starts through `POST /api/agent-runs`, with its licence question.

import { beginWithOwnYaml, discardFactoryDraft, followLiveFactory } from "../core/factory/draft.ts"
import { saveWaitingDraft, waitingDraft } from "../core/factory/draft-waiting.ts"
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

export async function handleDraftRead(deps: FactoryRouteDeps, url: URL): Promise<Response> {
  const ref = parseFactoryRefFromParams(url)
  if (!ref) return errJson(400, "bad_args", "projectId and factoryId are required.")
  const place = await resolveCheckout(deps.ctx, ref.projectId, ref.checkoutId)
  if (!place) return NO_PLACE()
  return okJson({ draft: await waitingDraft(deps.ctx, place, ref.factoryId) })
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
  const result = await saveWaitingDraft(deps.ctx, place, factory, input.over === true)
  if (!result) return errJson(404, "not_found", "This draft is no longer there.")
  if ("saved" in result) deps.onMutated?.()
  return okJson({ result })
}
