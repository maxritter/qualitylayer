import text from "../../dist/.workflow/local-assets.workflow.json" with { type: "text" }
import { readAssetBundle } from "./asset-bundle.ts"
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

export function phaseText(name: string): string | undefined {
  const body = texts.get(`phase:${name}`)
  return body === undefined ? undefined : `${LICENCE_NOTICE}\n\n${body}`
}

export const templateText = (name: string): string | undefined => texts.get(`template:${name}`)
export const schemaText = (name: string): string | undefined => texts.get(`schema:${name}`)
export const skillText = (): string => texts.get("skill:main") ?? ""
export const artifactSkillText = (): string => texts.get("skill:artifact") ?? ""
export const manageSkillText = (): string => texts.get("skill:manage") ?? ""
export const qualitySkillText = (): string => texts.get("skill:quality") ?? ""
export const chatSkillText = (): string => texts.get("skill:chat") ?? ""
