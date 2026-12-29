export type AssetKind = "phase" | "template" | "skill" | "native" | "bootstrap"
export type AssetId = `${AssetKind}:${string}`
export type AssetTransform = "join" | "verbatim"

export type AssetSource = {
  path: string
  sha256: string
}

export type WorkflowAsset = {
  id: AssetId
  transform: AssetTransform
  sources: AssetSource[]
  sha256: string
  text: string
}

export type WorkflowBundle = {
  format: 1
  version: string
  assets: WorkflowAsset[]
  composition: AssetSource[]
  digest: string
}

export type AssetDefinition = {
  id: AssetId
  transform: AssetTransform
  sources: string[]
}
