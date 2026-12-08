import text from "../../dist/.workflow/local-assets.workflow.json" with { type: "text" }
import { verify } from "../core/licence/verify.ts"
import { type Ctx, type HarnessError, ok, type Result } from "../ctx.ts"
import { readAssetBundle } from "./asset-bundle.ts"
import type { AssetId, WorkflowAdmission } from "./asset-contract.ts"
import { LICENCE_NOTICE } from "./notice.ts"

declare const QUALITYLAYER_VERSION: string
declare const QUALITYLAYER_ASSET_DIGEST: string
declare const QUALITYLAYER_ASSET_IDS: string[]

const bundle = readAssetBundle(text, {
  version: QUALITYLAYER_VERSION,
  digest: QUALITYLAYER_ASSET_DIGEST,
  ids: QUALITYLAYER_ASSET_IDS,
})
const texts = new Map(bundle.assets.map((asset) => [asset.id, asset.text]))

export const isDevBuild = false
export const PHASES: string[] = []
let entitled = false

/** Licensing supplies admission only; instruction content comes from the local public bundle. */
export async function loadWorkflow(ctx: Ctx): Promise<Result<void>> {
  entitled = false
  const checked: WorkflowAdmission<HarnessError> = await verify(ctx)
  if (!checked.ok) return checked
  entitled = true
  return ok(undefined)
}

function admittedText(id: AssetId): string | undefined {
  if (!entitled) throw new Error("workflow not loaded")
  return texts.get(id)
}

export function phaseText(name: string): string | undefined {
  const body = admittedText(`phase:${name}`)
  return body === undefined ? undefined : `${LICENCE_NOTICE}\n\n${body}`
}

export const templateText = (name: string): string | undefined => admittedText(`template:${name}`)
export const schemaText = (name: string): string | undefined => texts.get(`schema:${name}`)
export const skillText = (): string => texts.get("skill:main") ?? ""
export const artifactSkillText = (): string => texts.get("skill:artifact") ?? ""
export const manageSkillText = (): string => texts.get("skill:manage") ?? ""
export const qualitySkillText = (): string => texts.get("skill:quality") ?? ""
export const chatSkillText = (): string => texts.get("skill:chat") ?? ""
