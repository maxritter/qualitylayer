// The open components as one catalog: the only reader of factory/ for the build, the
// tests and the committed index. Data only: it follows no link, leaves its root for nothing and
// refuses an encrypted or binary file, so no private source can reach what the binary later ejects
// as plain text.
import { createHash } from "node:crypto"
import { lstatSync, realpathSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { listFiles, readOpenText } from "./component-files.ts"

// `import.meta.dir`, never `fileURLToPath(import.meta.url)`: a compiled CLI carries the build machine's
// address here, and Windows throws on a Linux one while the CLI loads.
export const PACKAGE_ROOT = resolve(import.meta.dir, "../..")
// The catalog sits at the repository root, beside the package: `factory/`.
export const COMPONENTS_ROOT = resolve(PACKAGE_ROOT, "..", "factory")
export const INDEX_FILE = "index.json"

const MAX_TOTAL_BYTES = 16 * 1024 * 1024
const MAX_FILES = 5000

/** Folder of a built-in component, and the family its reference carries: checks/qlty -> ql/check/qlty. */
const FAMILIES: ReadonlyArray<readonly [string, string]> = [
  ["blocks/plan", "plan"],
  ["blocks/build", "build"],
  ["blocks/verify", "verify"],
  ["checks", "check"],
  ["reviews", "review"],
  ["stages", "stage"],
  ["skills", "skill"],
  ["blueprints", "blueprint"],
]

export type CatalogFile = { path: string; sha256: string; text: string }
export type CatalogComponent = { ref: string; dir: string; digest: string }
export type ComponentCatalog = {
  format: 1
  protocol: 1
  version: string
  files: CatalogFile[]
  components: CatalogComponent[]
  digest: string
}
export type ComponentIndex = {
  format: 1
  protocol: 1
  files: Record<string, string>
  components: Record<string, string>
}

const sha = (bytes: string | Uint8Array): string => createHash("sha256").update(bytes).digest("hex")
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** sha256 over sorted `<path>\0<sha256>\n` lines of one folder. Shared by built-in and local pins. */
export function treeDigest(
  files: ReadonlyArray<{ path: string; sha256: string }>,
  dir: string,
): string {
  const lines = files
    .filter((file) => file.path.startsWith(`${dir}/`))
    .map((file) => `${file.path.slice(dir.length + 1)}\0${file.sha256}\n`)
    .sort(compare)
  return sha(lines.join(""))
}

function builtins(files: CatalogFile[]): CatalogComponent[] {
  const found: CatalogComponent[] = []
  for (const file of files) {
    const parts = file.path.split("/")
    if (parts.at(-1) !== "component.yaml") continue
    const dir = parts.slice(0, -1).join("/")
    const family = FAMILIES.find(
      ([folder]) => dir.startsWith(`${folder}/`) && !dir.slice(folder.length + 1).includes("/"),
    )
    if (dir.startsWith("examples/")) continue
    if (family === undefined)
      throw new Error(`component.yaml outside a component folder: ${file.path}`)
    found.push({
      ref: `ql/${family[1]}/${dir.slice(family[0].length + 1)}`,
      dir,
      digest: treeDigest(files, dir),
    })
  }
  return found.sort((a, b) => compare(a.ref, b.ref))
}

/** The committed index: hashes only, no version, so only a changed component changes it. */
export function componentIndex(catalog: ComponentCatalog): ComponentIndex {
  return {
    format: 1,
    protocol: 1,
    files: Object.fromEntries(catalog.files.map((file) => [file.path, file.sha256])),
    components: Object.fromEntries(
      catalog.components.map((component) => [component.ref, component.digest]),
    ),
  }
}

export const serializeIndex = (index: ComponentIndex): string =>
  `${JSON.stringify(index, null, 2)}\n`

/** Expected identity comes from the build's defines, never from the document itself. */
export function readComponentCatalog(
  text: string,
  expected: { version: string; digest: string },
): ComponentCatalog {
  const value = JSON.parse(text) as ComponentCatalog
  if (
    value.format !== 1 ||
    value.protocol !== 1 ||
    !Array.isArray(value.files) ||
    !Array.isArray(value.components)
  )
    throw new Error("Unsupported component catalog")
  const { digest, ...body } = value
  for (const file of value.files)
    if (sha(file.text) !== file.sha256) throw new Error(`Component file changed: ${file.path}`)
  if (
    value.version !== expected.version ||
    digest !== expected.digest ||
    sha(JSON.stringify(body)) !== digest
  )
    throw new Error("Component catalog identity changed")
  return value
}

/** Synchronous catalog loader for source-mode imports (avoids top-level await in bytecode builds). */
export function generateComponentCatalogSync(
  version: string,
  root = COMPONENTS_ROOT,
): ComponentCatalog {
  if (version.trim() === "" || version !== version.trim())
    throw new Error("An exact version is required")
  const real = realpathSync(root)
  if (lstatSync(root).isSymbolicLink()) throw new Error("The open components root is a link")
  const paths = listFiles(real)
    .filter((path) => path !== INDEX_FILE)
    .sort(compare)
  if (paths.length === 0 || paths.length > MAX_FILES)
    throw new Error("Open component file count is out of bounds")
  const files: CatalogFile[] = []
  let total = 0
  for (const path of paths) {
    const text = readOpenText(real, path)
    total += Buffer.byteLength(text)
    if (total > MAX_TOTAL_BYTES) throw new Error("Open component byte budget exceeded")
    files.push({ path, sha256: sha(text), text })
  }
  const body = {
    format: 1 as const,
    protocol: 1 as const,
    version,
    files,
    components: builtins(files),
  }
  return { ...body, digest: sha(JSON.stringify(body)) }
}

/** The same catalog as a promise, whose refusals are rejections. */
export async function generateComponentCatalog(
  version: string,
  root = COMPONENTS_ROOT,
): Promise<ComponentCatalog> {
  return generateComponentCatalogSync(version, root)
}

async function runCliMain(): Promise<void> {
  const args = process.argv.slice(2)
  const value = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
  const root = value("--root") ?? COMPONENTS_ROOT
  const catalog = await generateComponentCatalog(value("--version") ?? "0.0.0-index", root)
  const index = serializeIndex(componentIndex(catalog))
  if (args.includes("--write-index")) await writeFile(join(root, INDEX_FILE), index)
  else if (args.includes("--check")) {
    const committed = await readFile(join(root, INDEX_FILE), "utf8").catch(() => "")
    if (committed !== index) {
      console.error("factory/index.json is stale: run `bun run sync:components`")
      process.exit(1)
    }
  } else if (value("--out") !== undefined && value("--version") !== undefined)
    await writeFile(value("--out") as string, JSON.stringify(catalog))
  else
    throw new Error(
      "Usage: bun scripts/public/factory-components.ts --check | --write-index | --version <exact-version> --out <file>",
    )
  console.log(
    `${catalog.digest}  ${catalog.files.length} files  ${catalog.components.length} components`,
  )
}

// No top-level await: imported by `src/core/factory/catalog-embedded.ts` in bytecode builds.
if (import.meta.main) {
  runCliMain().catch((cause: unknown) => {
    console.error(cause instanceof Error ? cause.message : String(cause))
    process.exit(1)
  })
}
