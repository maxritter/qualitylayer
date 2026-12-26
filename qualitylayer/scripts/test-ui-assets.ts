import { realpathSync } from "node:fs"
import { basename, isAbsolute, join, resolve } from "node:path"
import {
  assetName,
  FILE_MAX,
  hash,
  loadUiReceipt,
  MODULE,
  type Proof,
  ROUTE_INDEX,
  regular,
  routeFile,
} from "./test-ui-receipt.ts"

function canonicalOrNull(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

function resolveVerifiedUiImport(
  path: string,
  load: () => Proof,
  verified: Set<string>,
): { path: string } | undefined {
  if (isAbsolute(path) && verified.has(realpathSync(path))) return undefined
  if (!path.startsWith("./ui/") || !assetName(path.slice(5)))
    throw new Error(`Unexpected generated UI import: ${path}`)
  const current = load()
  const name = basename(path)
  const asset = current.assets[name]
  if (!asset) throw new Error(`Generated UI asset is absent from its receipt: ${name}`)
  const target = join(current.uiRoot, name)
  const bytes = regular(target, FILE_MAX)
  if (
    realpathSync(target) !== target ||
    bytes.length !== asset.bytes ||
    hash(bytes) !== asset.sha256
  )
    throw new Error(`Generated UI asset changed since its build: ${name}`)
  verified.add(target)
  return { path: target }
}

/** The import of the split build's module map, or of a route module by that map; undefined for any other. */
function routeImport(
  proof: Proof,
  owner: string | null,
  path: string,
  verified: ReadonlySet<string>,
): string | undefined {
  const index = `./ui/${ROUTE_INDEX}`
  if (owner === join(proof.origin, "src/server/serve-stream.ts") && path === index) return path
  if (owner !== join(proof.uiRoot, ROUTE_INDEX) || !verified.has(owner)) return undefined
  if (!path.startsWith("./") || !routeFile(path.slice(2)))
    throw new Error("Unexpected route module import")
  return `./ui/${path.slice(2)}`
}

/** Resolve only the live UI import module's declared files, retaining Bun's file loader. */
export function testUiResolver(packageRoot: string, env: NodeJS.ProcessEnv) {
  const origin = realpathSync(packageRoot)
  const importer = resolve(origin, MODULE)
  let proof: Proof | undefined
  const verified = new Set<string>()
  const load = () => {
    proof ??= loadUiReceipt(origin, importer, env)
    return proof
  }
  if (env.QUALITYLAYER_TEST_UI_RECEIPT) load()
  return (path: string, from: string): { path: string } | undefined => {
    if (!from) return undefined
    const owner = canonicalOrNull(from)
    const routePath = proof && routeImport(proof, owner, path, verified)
    if (routePath) return resolveVerifiedUiImport(routePath, load, verified)
    if (owner !== importer) return undefined
    if (proof && hash(regular(importer, 128 * 1024)) !== proof.moduleSha256)
      throw new Error("Source UI module changed after its private build")
    return resolveVerifiedUiImport(path, load, verified)
  }
}
