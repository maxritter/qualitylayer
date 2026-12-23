import { createHash } from "node:crypto"
import { rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { ARTIFACT_NAME, LASTING_CONFIG } from "../artifact/format.ts"
import { isSafeId } from "../design/schema.ts"
import { writePrivateFile } from "../platform.ts"
import { safeMkdir, safeReadText } from "./safe-fs.ts"

export const MAX_ENTRIES = 5000
export const JOURNAL = ".qualitylayer/product-import-transaction.json"
export const checksum = (text: string) => createHash("sha256").update(text).digest("hex")
export type FileEntry = { path: string; before: string | null; checksum: string | null }
export type Transaction = { v: 1; token: string; entries: FileEntry[] }

export function files(root: string, token: string, path: string) {
  const full = join(root, path)
  return { path: full, next: `${full}.import-${token}`, backup: `${full}.backup-${token}` }
}

const PRODUCT_FILES = new Set([
  "product.json",
  "prd.json",
  "principles.md",
  "research.json",
  "makekit-import.json",
  "research-links.json",
  "product-context.json",
])
const AGENT_FILES = new Set([
  "brief.md",
  "principles.md",
  "design-rules.md",
  "personas.md",
  "manifest.json",
])
const DESIGN_FILES = new Set(["tokens.json", "fixtures.json", "design.json", LASTING_CONFIG])
const RECORD_COLLECTIONS = new Set(["components", "flows", "screens"])

function managedProductPath(artifact?: string, collection?: string, file?: string) {
  if (artifact === "initiatives" && collection?.endsWith(".json") && !file)
    return isSafeId(collection.slice(0, -5))
  if (artifact === "agent" && !file) return AGENT_FILES.has(collection ?? "")
  return !collection && PRODUCT_FILES.has(artifact ?? "")
}

function managedArtifactPath(artifact?: string, collection?: string, file?: string) {
  if (!ARTIFACT_NAME.test(artifact ?? "")) return false
  if (!file) return DESIGN_FILES.has(collection ?? "")
  return (
    RECORD_COLLECTIONS.has(collection ?? "") &&
    file.endsWith(".json") &&
    isSafeId(file.slice(0, -5))
  )
}

export function managedPath(path: string): boolean {
  const parts = path.split("/")
  if (parts.some((part) => part === "")) return false
  const [scope, area, artifact, collection, file, ...rest] = parts
  if (scope !== ".qualitylayer" || rest.length > 0) return false
  if (area === "product") return managedProductPath(artifact, collection, file)
  return area === "artifacts" && managedArtifactPath(artifact, collection, file)
}

export async function readFile(root: string, path: string): Promise<string | null> {
  const result = await safeReadText(root, path)
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

export async function writeFile(root: string, path: string, data: string) {
  const parent = await safeMkdir(root, dirname(path))
  if (!parent.ok) throw new Error(parent.error.message)
  await writePrivateFile(path, data, true)
}

export async function hasPendingImport(root: string): Promise<boolean> {
  return (await readFile(root, join(root, JOURNAL))) !== null
}

export async function cleanup(root: string, transaction: Transaction) {
  await Promise.all(
    transaction.entries.flatMap(({ path }) => {
      const { next, backup } = files(root, transaction.token, path)
      return [next, backup].map((file) => rm(file, { force: true }).catch(() => undefined))
    }),
  )
}
