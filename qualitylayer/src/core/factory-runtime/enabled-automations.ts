// Which automations are switched on and consented to on this computer, and what each one's factory says
// of it now. Reads files only: no process starts here.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactoryRef } from "../../factory-contracts.ts"
import type { FactoryEnginePort } from "../factory/ports.ts"
import {
  type LocalAutomationToggleRecord,
  readFactoriesLocalState,
  readLocalAutomationRecord,
} from "./local-state.ts"
import type { FrozenCopy } from "./local-state-shape.ts"
import { checkoutIdOf } from "./paths.ts"
import { CONSENT_CHANGED } from "./round-contract.ts"

/** The projects this computer knows; none when their folder is missing or unreadable. */
export async function knownProjectIds(ctx: Ctx): Promise<string[]> {
  const projectsDir = join(ctx.home, "projects")
  if (!(await ctx.fs.exists(projectsDir))) return []
  try {
    return await ctx.fs.readdir(projectsDir)
  } catch {
    return []
  }
}

export const enabledAndConsented = (record: LocalAutomationToggleRecord): boolean =>
  record.enabledLocally && record.consentedDefinitionDigest !== null

/** Where a project is checked out on this computer. */
async function projectPaths(ctx: Ctx, projectId: string): Promise<string[]> {
  const file = join(ctx.home, "projects", projectId, "project.json")
  if (!(await ctx.fs.exists(file))) return []
  const meta = JSON.parse(await ctx.fs.readFile(file)) as { paths?: string[] } | null
  return Array.isArray(meta?.paths) ? meta.paths : []
}

type EnabledAutomation = { ref: FactoryRef; checkoutRoot: string; automationId: string }

/** A project's switched-on and consented automations, each with the checkout it runs in. */
export async function* enabledAutomations(
  ctx: Ctx,
  projectId: string,
): AsyncGenerator<EnabledAutomation> {
  const state = await readFactoriesLocalState(ctx, projectId)
  const paths = await projectPaths(ctx, projectId)
  for (const [checkoutId, checkout] of Object.entries(state.checkouts)) {
    const checkoutRoot =
      paths.find((p) => checkoutIdOf(p) === checkoutId) ??
      (checkoutId === "default" ? paths[0] : undefined)
    if (!checkoutRoot || !(await ctx.fs.exists(checkoutRoot))) continue
    for (const [compoundKey, record] of Object.entries(checkout.automations)) {
      const sep = compoundKey.indexOf("::")
      if (!enabledAndConsented(record) || sep <= 0) continue
      const factoryId = compoundKey.slice(0, sep)
      const automationId = compoundKey.slice(sep + 2)
      yield { ref: { projectId, checkoutId, factoryId }, checkoutRoot, automationId }
    }
  }
}

/** What a tick needs from the factory as it is now; null when it no longer runs this automation. */
export async function currentDefinition(
  ctx: Ctx,
  engine: Pick<FactoryEnginePort, "loadFactory">,
  { ref, automationId }: Pick<EnabledAutomation, "automationId" | "ref">,
) {
  const loaded = await engine.loadFactory(ctx, ref).catch(() => null)
  const automation = loaded?.spec.automations[automationId]
  if (!loaded?.spec.valid || !automation?.enabledInDefinition) return null
  const { spec, rawFiles, treeDigest } = loaded
  const { target } = automation
  const stage = target.kind === "stage" ? spec.blueprint.stages[target.stage] : undefined
  const instructions = [
    rawFiles[automation.automationFile]?.content,
    stage?.promptInline,
    stage?.promptFile ? rawFiles[stage.promptFile]?.content : undefined,
  ]
    .filter(Boolean)
    .join("\n")
  return { automation, spec, instructions, definitionDigest: treeDigest }
}

/** One yes of the person's: the factory it was for, and the copy its commands run in. */
export type Consent = { digest: string; frozen: FrozenCopy }

/**
 * Why that yes no longer covers what would run now; null while it does. Asked again right before
 * anything runs: the factory may have changed since the trigger was due.
 */
export async function consentEnded(
  ctx: Ctx,
  enabled: EnabledAutomation,
  consent: Consent,
): Promise<string | null> {
  const { ref, automationId, checkoutRoot } = enabled
  if (!(await ctx.fs.exists(checkoutRoot))) return `The checkout at ${checkoutRoot} is gone.`
  const local = await readLocalAutomationRecord(ctx, ref, ref.factoryId, automationId)
  if (!local?.enabledLocally) return "Its trigger was switched off."
  if (local.frozen?.id !== consent.frozen.id) return "Its trigger was switched on anew."
  const { factoryEngine } = await import("../factory/index.ts")
  const now = await currentDefinition(ctx, factoryEngine, enabled)
  return now?.definitionDigest === consent.digest ? null : CONSENT_CHANGED
}
