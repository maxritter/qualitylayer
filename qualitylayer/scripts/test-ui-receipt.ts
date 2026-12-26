// The receipt of the UI a test run builds from its captured source: what it holds, how it is written
// and how it is checked before an import may use it.
import { createHash } from "node:crypto"
import { lstatSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { dirname, isAbsolute, join, relative, sep } from "node:path"

export const MODULE = "src/server/ui-assets.ts"
const ENTRY = `qualitylayer/${MODULE}`
export const FILE_MAX = 64 * 1024 * 1024
const TOTAL_MAX = 256 * 1024 * 1024
export const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const digest = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
export const ROUTE_INDEX = "route-chunks.generated.js"
export const routeFile = (value: string) => /^route-\d+\.js\.bundle$/.test(value)
export const assetName = (value: string) =>
  value === ROUTE_INDEX || /^[A-Za-z0-9][A-Za-z0-9.-]*\.bundle$/.test(value)
const inside = (root: string, path: string) => {
  const rel = relative(root, path)
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

type Source = {
  origin: string
  packageRoot: string
  info: { digest: string }
  entries: ReadonlyMap<string, { sha256: string }>
}
type Asset = { sha256: string; bytes: number }
export type Proof = {
  schema: 1
  origin: string
  sourceRoot: string
  sourceDigest: string
  moduleSha256: string
  uiRoot: string
  assetsDigest: string
  assets: Record<string, Asset>
}

export function regular(path: string, cap: number): Buffer {
  const info = lstatSync(path)
  if (!info.isFile() || info.isSymbolicLink() || info.size > cap)
    throw new Error(`Unsafe or oversized generated UI input: ${path}`)
  const bytes = readFileSync(path)
  if (bytes.length > cap) throw new Error(`Generated UI input grew beyond its cap: ${path}`)
  return bytes
}
function directory(path: string): string {
  const info = lstatSync(path)
  if (!info.isDirectory() || info.isSymbolicLink())
    throw new Error(`Generated UI directory must not be a link: ${path}`)
  return realpathSync(path)
}

/** One receipt for UI emitted by this run's captured source, never a live-output alias. */
export function writeTestUiReceipt(source: Source, file: string): Proof | undefined {
  const module = source.entries.get(ENTRY)
  if (module === undefined) return undefined
  const origin = directory(source.origin)
  const sourceRoot = directory(source.packageRoot)
  const run = directory(dirname(file))
  if (!inside(run, sourceRoot) || sourceRoot === origin || !digest(source.info.digest))
    throw new Error("Generated UI must belong to this run's private source capture")
  const moduleBytes = regular(join(sourceRoot, MODULE), 128 * 1024)
  if (
    hash(moduleBytes) !== module.sha256 ||
    hash(regular(join(origin, MODULE), 128 * 1024)) !== module.sha256
  )
    throw new Error("src/server/ui-assets.ts changed since the private source capture")
  const names = [
    ...new Set(
      [
        ...moduleBytes.toString().matchAll(/["']\.\/ui\/([A-Za-z0-9][A-Za-z0-9.-]*\.bundle)["']/g),
      ].map((m) => m[1] as string),
    ),
  ].sort()
  const uiRoot = directory(join(sourceRoot, "src/server/ui"))
  if (uiRoot !== join(sourceRoot, "src/server/ui"))
    throw new Error("Generated UI output escaped its private source capture")
  // The split browser build emits the module map beside the named static assets.
  // Keep the map and all its modules in this build's integrity receipt.
  const routes = readdirSync(uiRoot).filter((name) => name === ROUTE_INDEX || routeFile(name))
  names.push(...routes.sort((a, b) => a.localeCompare(b, "en")))
  if (names.length === 0 || names.length > 128)
    throw new Error("Invalid generated UI asset inventory")
  const assets: Record<string, Asset> = {}
  let total = 0
  for (const name of names) {
    const bytes = regular(join(uiRoot, name), FILE_MAX)
    total += bytes.length
    if (total > TOTAL_MAX) throw new Error(`Generated UI exceeds its total byte cap: ${name}`)
    assets[name] = { sha256: hash(bytes), bytes: bytes.length }
  }
  const proof: Proof = {
    schema: 1,
    origin,
    sourceRoot,
    sourceDigest: source.info.digest,
    moduleSha256: module.sha256,
    uiRoot,
    assetsDigest: hash(Buffer.from(JSON.stringify(assets))),
    assets,
  }
  writeFileSync(file, `${JSON.stringify(proof)}\n`, { flag: "wx", mode: 0o600 })
  return proof
}

function assertReceiptIdentity(parsed: Proof, origin: string, expectedDigest: string): void {
  const validMeta = parsed.schema === 1 && parsed.origin === origin
  const validDigests =
    digest(parsed.sourceDigest) &&
    parsed.sourceDigest === expectedDigest &&
    digest(parsed.moduleSha256) &&
    digest(parsed.assetsDigest)
  if (!validMeta || !validDigests)
    throw new Error("Generated UI receipt does not match this source capture")
}

function assertReceiptRoots(
  parsed: Proof,
  origin: string,
  file: string,
  env: NodeJS.ProcessEnv,
): void {
  const validSource =
    isAbsolute(parsed.sourceRoot) &&
    inside(directory(dirname(file)), directory(parsed.sourceRoot)) &&
    parsed.sourceRoot !== origin
  if (!validSource) throw new Error("Generated UI receipt has an unsafe or mismatched root")
  const validUi =
    parsed.uiRoot === join(parsed.sourceRoot, "src/server/ui") &&
    env.QUALITYLAYER_TEST_UI_ROOT === parsed.uiRoot &&
    parsed.uiRoot === directory(parsed.uiRoot)
  if (!validUi) throw new Error("Generated UI receipt has an unsafe or mismatched root")
}

function assertReceiptAssets(parsed: Proof): void {
  const isObject =
    Boolean(parsed.assets) && !Array.isArray(parsed.assets) && typeof parsed.assets === "object"
  const keys = isObject ? Object.keys(parsed.assets) : []
  const validInventory =
    keys.length > 0 &&
    keys.length <= 128 &&
    hash(Buffer.from(JSON.stringify(parsed.assets))) === parsed.assetsDigest
  if (!isObject || !validInventory) throw new Error("Invalid generated UI receipt inventory")
  let total = 0
  for (const [name, asset] of Object.entries(parsed.assets)) {
    const validEntry = assetName(name) && digest(asset?.sha256)
    const validSize =
      Number.isSafeInteger(asset?.bytes) && asset.bytes >= 0 && asset.bytes <= FILE_MAX
    if (!validEntry || !validSize) throw new Error("Invalid generated UI asset receipt")
    total += asset.bytes
  }
  if (total > TOTAL_MAX) throw new Error("Generated UI receipt exceeds its total byte cap")
}

export function loadUiReceipt(origin: string, importer: string, env: NodeJS.ProcessEnv): Proof {
  const file = env.QUALITYLAYER_TEST_UI_RECEIPT
  const expectedDigest = env.QUALITYLAYER_TEST_SOURCE_DIGEST
  if (!file || !isAbsolute(file) || !expectedDigest)
    throw new Error(
      "Source UI imports need a private build receipt; run bun run test without a supplied runtime",
    )
  const parsed = JSON.parse(regular(file, 128 * 1024).toString()) as Proof
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Invalid generated UI receipt")
  assertReceiptIdentity(parsed, origin, expectedDigest)
  assertReceiptRoots(parsed, origin, file, env)
  assertReceiptAssets(parsed)
  if (
    hash(regular(importer, 128 * 1024)) !== parsed.moduleSha256 ||
    hash(regular(join(parsed.sourceRoot, MODULE), 128 * 1024)) !== parsed.moduleSha256
  )
    throw new Error("Source UI module no longer matches its private build")
  return parsed
}
