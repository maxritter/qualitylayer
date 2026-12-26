import { lstat, readFile, stat } from "node:fs/promises"
import { join } from "node:path"
import { ok, type Result } from "../../ctx.ts"
import {
  ARTIFACT_FILE_MAX_BYTES,
  ARTIFACT_PAGE_NAME,
  DESIGN_ENTRY,
  LASTING_CONFIG,
  LASTING_CONFIG_MAX_BYTES,
} from "./format.ts"
import { bad, listFiles, pageWithFiles, topPages } from "./lasting-files.ts"

export type GatheredSource = {
  files: { rel: string; bytes?: Buffer }[]
  dir: string | null
  entry: string
  /** A structured design that was opened from a share: in the Library it is one again. */
  design?: true
}

/** What a folder says about itself; one that does not read leaves the defaults. */
async function folderConfig(from: string): Promise<{ entry?: unknown; kind?: unknown }> {
  const path = join(from, LASTING_CONFIG)
  try {
    if ((await stat(path)).size > LASTING_CONFIG_MAX_BYTES) return {}
    const said = JSON.parse(await readFile(path, "utf8")) as {
      entry?: unknown
      kind?: unknown
    } | null
    return said ?? {}
  } catch {
    return {}
  }
}

async function gatherFolder(from: string): Promise<Result<GatheredSource>> {
  const listed = await listFiles(from)
  if (!listed.ok) return listed
  const pages = (await topPages(from)).filter((page) => listed.data.includes(page))
  const [first] = pages
  if (first === undefined) return bad("the folder holds no page to keep")
  const { entry, kind } = listed.data.includes(LASTING_CONFIG) ? await folderConfig(from) : {}
  const named = pages.find((page) => page === entry)
  return ok({
    files: listed.data.filter((rel) => rel !== LASTING_CONFIG).map((rel) => ({ rel })),
    dir: from,
    entry: named ?? (pages.includes("index.html") ? "index.html" : first),
    ...(kind === "design" && listed.data.includes(DESIGN_ENTRY) ? { design: true } : {}),
  })
}

/** A folder or one `.html` file to keep, read: its files and its entry page. */
export async function gatherArtifactSource(from: string): Promise<Result<GatheredSource>> {
  const info = await lstat(from).catch(() => null)
  if (info === null) return bad("the artifact to keep does not exist")
  if (info.isSymbolicLink()) return bad("an artifact to keep cannot be a symbolic link")
  if (info.isFile()) {
    if (!from.endsWith(".html")) return bad("only an artifact's page can be kept")
    return info.size > ARTIFACT_FILE_MAX_BYTES
      ? bad("the page is over 10 MiB")
      : ok({
          files: [{ rel: "index.html", bytes: await readFile(from) }],
          dir: null,
          entry: "index.html",
        })
  }
  return info.isDirectory()
    ? gatherFolder(from)
    : bad("the artifact to keep is neither a page nor a folder")
}

export async function applyKeepPageFilter(
  source: GatheredSource,
  requested: string[] | undefined,
): Promise<Result<void>> {
  if (requested === undefined) return ok(undefined)
  if (!Array.isArray(requested) || requested.length === 0)
    return bad("Choose at least one page to save")
  const pages = [...new Set(requested)]
  const available = source.files.filter((f) => ARTIFACT_PAGE_NAME.test(f.rel)).map((f) => f.rel)
  if (pages.some((page) => !ARTIFACT_PAGE_NAME.test(page) || !available.includes(page)))
    return bad("Choose pages that belong to this artifact")
  if (source.dir !== null) {
    const selected = new Set<string>()
    for (const page of pages) {
      const used = await pageWithFiles(source.dir, page)
      if (!used.ok) return used
      for (const rel of used.data) selected.add(rel)
    }
    source.files = source.files.filter((f) => selected.has(f.rel))
  }
  if (!pages.includes(source.entry)) source.entry = pages[0] as string
  return ok(undefined)
}
