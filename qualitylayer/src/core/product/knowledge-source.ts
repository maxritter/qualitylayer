import { lstat, readdir } from "node:fs/promises"
import { join } from "node:path"
import { type DesignModel, isSafeId } from "../design/schema.ts"
import { fingerprint } from "./library-files.ts"
import { makekitText } from "./makekit-records.ts"
import { assertSafePath, MAX_STORE_FILE_BYTES } from "./safe-fs.ts"

const designCollections = ["components", "flows", "screens"] as const
const collections = [
  ...designCollections.map((name) => [name, ".json"] as const),
  ["prd", ".md"],
  ["research/analyses", ".md"],
  ["research/insights", ".md"],
] as const
const files = [
  "product.json",
  "principles.md",
  "tokens.json",
  "fixtures.json",
  "research/sources.json",
  "research/journey.json",
]
const MAX_ENTRIES = 5000
const MAX_BYTES = 64 * 1024 * 1024

async function optionalStat(root: string, relative: string) {
  const checked = await assertSafePath(root, join(root, relative))
  if (!checked.ok) throw new Error(checked.error.message)
  return lstat(checked.data, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null
    throw error
  })
}

/** Detect a save that overlaps a read without loading raw research or waiting in the background. */
export async function makekitEpoch(root: string) {
  const dirs = await Promise.all(
    collections.map(async ([name, extension]) => {
      const stat = await optionalStat(root, name)
      if (!stat) return [name, [] as string[]] as const
      if (!stat.isDirectory()) throw new Error("Invalid MakeKit collection.")
      const files = (await readdir(join(root, name)))
        .filter((file) => file.endsWith(extension))
        .sort((a, b) => a.localeCompare(b))
      return [name, files] as const
    }),
  )
  const paths = [
    ...files,
    ...dirs.flatMap(([name, members]) => members.map((file) => `${name}/${file}`)),
  ]
  if (paths.length > MAX_ENTRIES) throw new Error("The MakeKit copy contains too many records.")
  let bytes = 0
  const facts: string[] = []
  for (let at = 0; at < paths.length; at += 16) {
    const chunk = await Promise.all(
      paths.slice(at, at + 16).map(async (path) => {
        const stat = await optionalStat(root, path)
        if (!stat) return `${path}:missing`
        if (!stat.isFile() || stat.size > MAX_STORE_FILE_BYTES)
          throw new Error("Invalid MakeKit record.")
        bytes += Number(stat.size)
        return `${path}:${stat.ino}:${stat.mtimeNs}:${stat.ctimeNs}:${stat.size}`
      }),
    )
    if (bytes > MAX_BYTES) throw new Error("The MakeKit copy exceeds the Product read limit.")
    facts.push(...chunk)
  }
  return { epoch: fingerprint(facts), dirs: new Map(dirs) }
}

/** The editable design reader salvages malformed entries. Linked reads refuse the incomplete save. */
export async function assertLinkedDesignComplete(
  root: string,
  snapshot: Awaited<ReturnType<typeof makekitEpoch>>,
  design: DesignModel,
) {
  for (const kind of designCollections) {
    const names = (snapshot.dirs.get(kind) ?? []).map((file) => file.slice(0, -5))
    if (
      names.some((id) => !isSafeId(id) || !Object.hasOwn(design[kind], id)) ||
      names.length !== Object.keys(design[kind]).length
    )
      throw new Error("The MakeKit design is incomplete.")
  }
  for (const name of ["tokens.json", "fixtures.json"]) {
    const raw = await makekitText(root, name)
    if (raw === null) continue
    const data: unknown = JSON.parse(raw)
    if (!data || typeof data !== "object" || Array.isArray(data))
      throw new Error("The MakeKit design is incomplete.")
  }
}
