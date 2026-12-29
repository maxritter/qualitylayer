import { createHash } from "node:crypto"
import type {
  AssetId,
  AssetSource,
  AssetTransform,
  WorkflowAsset,
  WorkflowBundle,
} from "./asset-contract.ts"

const HASH = /^[a-f0-9]{64}$/
const ID = /^(phase|template|skill|native|bootstrap):[a-zA-Z0-9][a-zA-Z0-9._/-]*$/

export const assetHash = (text: string): string => createHash("sha256").update(text).digest("hex")

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function composeAsset(transform: AssetTransform, inputs: string[]): string {
  if (inputs.length === 0) throw new Error("An asset needs at least one source")
  if (transform === "join") return `${inputs.map((text) => text.trimEnd()).join("\n\n")}\n`
  if (inputs.length !== 1) throw new Error(`${transform} requires exactly one source`)
  return inputs[0] as string
}

function safeSourcePath(path: unknown): path is string {
  if (typeof path !== "string") return false
  if (!path.startsWith("src/") && !path.startsWith("scripts/public/")) return false
  return path.split("/").every((part) => {
    if (["", ".", ".."].includes(part)) return false
    return !/[\\\0]/.test(part)
  })
}

function source(value: unknown): AssetSource {
  if (typeof value !== "object" || value === null) throw new Error("Invalid asset source")
  const { path, sha256 } = value as Record<string, unknown>
  if (!safeSourcePath(path) || typeof sha256 !== "string" || !HASH.test(sha256))
    throw new Error("Invalid asset source path or hash")
  return { path, sha256 }
}

function sources(value: unknown): AssetSource[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("Missing asset sources")
  const seen = new Set<string>()
  return value.map((entry) => {
    const parsed = source(entry)
    if (seen.has(parsed.path)) throw new Error(`Duplicate source: ${parsed.path}`)
    seen.add(parsed.path)
    return parsed
  })
}

function asset(value: unknown): WorkflowAsset {
  if (typeof value !== "object" || value === null) throw new Error("Invalid workflow asset")
  const { id, transform, text, sha256 } = value as Record<string, unknown>
  if (typeof id !== "string" || !ID.test(id)) throw new Error("Invalid workflow asset id")
  if (transform !== "join" && transform !== "verbatim") throw new Error(`Invalid transform: ${id}`)
  if (typeof text !== "string" || typeof sha256 !== "string" || assetHash(text) !== sha256)
    throw new Error(`Asset content changed: ${id}`)
  const inputs = sources((value as Record<string, unknown>).sources)
  if (transform !== "join" && inputs.length !== 1) throw new Error(`Invalid sources: ${id}`)
  return { id: id as AssetId, transform, sources: inputs, sha256, text }
}

type BundleBody = Omit<WorkflowBundle, "digest">

function canonicalBody(body: BundleBody): BundleBody {
  if (body.version.trim() === "" || body.version !== body.version.trim())
    throw new Error("An exact workflow version is required")
  const assets = body.assets.map(asset).sort((a, b) => compare(a.id, b.id))
  if (assets.length === 0) throw new Error("A workflow bundle cannot be empty")
  for (let index = 1; index < assets.length; index++)
    if (assets[index]?.id === assets[index - 1]?.id)
      throw new Error(`Duplicate asset: ${assets[index]?.id}`)
  const composition = sources(body.composition).sort((a, b) => compare(a.path, b.path))
  return { format: 1, version: body.version, assets, composition }
}

export function createAssetBundle(
  version: string,
  assets: WorkflowAsset[],
  composition: AssetSource[],
): WorkflowBundle {
  const body = canonicalBody({ format: 1, version, assets, composition })
  return { ...body, digest: assetHash(JSON.stringify(body)) }
}

export function serializeAssetBundle(bundle: WorkflowBundle): string {
  const checked = createAssetBundle(bundle.version, bundle.assets, bundle.composition)
  if (checked.digest !== bundle.digest) throw new Error("Workflow bundle digest changed")
  return JSON.stringify(checked)
}

/** Expected identity comes from the official build, never from the supplied document itself. */
export function readAssetBundle(
  text: string,
  expected: { version: string; digest: string; ids: readonly string[] },
): WorkflowBundle {
  const value: unknown = JSON.parse(text)
  if (typeof value !== "object" || value === null) throw new Error("Invalid workflow bundle")
  const fields = value as Record<string, unknown>
  if (fields.format !== 1 || typeof fields.version !== "string" || !Array.isArray(fields.assets))
    throw new Error("Unsupported workflow bundle")
  const parsed = createAssetBundle(
    fields.version,
    fields.assets.map(asset),
    sources(fields.composition),
  )
  if (
    parsed.version !== expected.version ||
    parsed.digest !== fields.digest ||
    parsed.digest !== expected.digest
  )
    throw new Error("Workflow bundle identity changed")
  const ids = parsed.assets.map((entry) => entry.id)
  if (JSON.stringify(ids) !== JSON.stringify([...expected.ids].sort(compare)))
    throw new Error("Workflow bundle asset membership changed")
  return parsed
}
