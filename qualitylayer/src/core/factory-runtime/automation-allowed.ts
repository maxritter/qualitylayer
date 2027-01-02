// Whether a trigger may start something now without a further yes. The scheduler, Run now in the App, the
// command and the Automations tab all ask here, so none of them starts what another holds back.

import type { Ctx } from "../../ctx.ts"
import type { FactoryAutomationDef } from "../../factory-contracts.ts"
import type { TickInput } from "./automation-start.ts"
import { loginOf } from "./github-event-names.ts"
import { signedInLogin } from "./github-events.ts"
import { readLocalAutomationRecord } from "./local-state.ts"
import { readSchedulerEntry } from "./scheduler-state.ts"

/** `failed`: nobody can say now; the next look asks again. */
export type NotAllowed = { outcome: "blocked-consent" | "failed" | "paused"; why: string }

type Trigger = Pick<TickInput, "checkoutRoot" | "definitionDigest" | "ref" | "spec"> & {
  automation: Pick<FactoryAutomationDef, "id">
}

const blocked = (why: string): NotAllowed => ({ outcome: "blocked-consent", why })

/** Why it may not; null when it may. `kept`: the account `gh` named minutes ago will do. */
export async function notAllowed(
  ctx: Ctx,
  { ref, checkoutRoot, automation, definitionDigest, spec }: Trigger,
  kept = false,
): Promise<NotAllowed | null> {
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automation.id)
  if (!local?.enabledLocally) return { outcome: "paused", why: "It is switched off." }
  const covered =
    local.consentedDefinitionDigest === definitionDigest &&
    (spec?.background !== true || local.frozen !== undefined)
  if (!covered) return blocked("The factory changed since your yes.")
  const atYes = (await readSchedulerEntry(ctx, ref, automation.id))?.events?.login
  if (atYes === undefined) return null
  try {
    const login = await signedInLogin(ctx, checkoutRoot, kept)
    if (login === null) throw Error("gh could not say which account is signed in.")
    return loginOf(login) === loginOf(atYes)
      ? null
      : blocked(`gh is signed in as ${login} now, and your yes was for what ${atYes} does.`)
  } catch (error) {
    return { outcome: "failed", why: error instanceof Error ? error.message : String(error) }
  }
}
