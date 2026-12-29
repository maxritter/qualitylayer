// Repository-local Design Artifact filesystem store (`tokens.json`, `fixtures.json`,
// `components/*.json`, `flows/*.json`, `screens/*.json`) with SHA-256 revision & atomic op writes.

import { createHash } from "node:crypto"
import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { err, ok, type Result } from "../../ctx.ts"
import { withFileLock } from "../../file-lock.ts"
import { ARTIFACT_NAME, LASTING_ARTIFACTS, LASTING_CONFIG } from "../artifact/format.ts"
import { readJsonDir, readJsonFile, syncJsonDir, writeJsonFile } from "./json-files.ts"
import { applyDesignOps } from "./ops.ts"
import { assertSafePath, safeMkdir } from "./safe-fs.ts"
import type {
  DesignComponent,
  DesignFlow,
  DesignModel,
  DesignOp,
  DesignScreen,
  DesignTokens,
} from "./schema.ts"
import { starterModel } from "./starter-model.ts"
import { validateDesignModel } from "./validate-model.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })
const conflict = (message: string): Result<never> => err({ code: "held", message })

async function withDesignLock<T>(root: string, work: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const path = await assertSafePath(root, join(root, ".qualitylayer", "design.lock"))
    if (!path.ok) return path
    return await withFileLock(path.data, work)
  } catch (error) {
    return conflict(error instanceof Error ? error.message : String(error))
  }
}

export type LoadedDesign = {
  dir: string
  revision: string
  model: DesignModel
}

export function designArtifactDir(repoRoot: string, name: string): Result<string> {
  if (!ARTIFACT_NAME.test(name)) return bad(`"${name}" is not a valid artifact name`)
  return ok(join(repoRoot, LASTING_ARTIFACTS, name))
}

const sortedEntries = <T>(record: Record<string, T>): [string, T][] =>
  Object.entries(record).sort(([a], [b]) => a.localeCompare(b))

function designRevisionOf(model: DesignModel): string {
  const canonical = JSON.stringify({
    tokens: model.tokens,
    fixtures: model.fixtures,
    components: sortedEntries(model.components),
    flows: sortedEntries(model.flows),
    screens: sortedEntries(model.screens),
  })
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16)
}

/** The data of every part, or the first failure in the order they are listed. */
function allRead<T extends object>(parts: { [K in keyof T]: Result<T[K]> }): Result<T> {
  const data = {} as T
  for (const name of Object.keys(parts) as (keyof T)[]) {
    const part = parts[name]
    if (!part.ok) return part
    data[name] = part.data
  }
  return ok(data)
}

/** Read a Design Artifact folder into a validated DesignModel + revision hash. */
export async function readDesignDir(
  dir: string,
  boundaryRoot: string,
): Promise<Result<LoadedDesign>> {
  const checkedRoot = await assertSafePath(boundaryRoot, dir)
  if (!checkedRoot.ok) return checkedRoot
  const [tokens, fixtures, components, flows, screens] = await Promise.all([
    readJsonFile<DesignTokens>(boundaryRoot, join(dir, "tokens.json"), { radius: 8, spacing: 4 }),
    readJsonFile<Record<string, unknown>>(boundaryRoot, join(dir, "fixtures.json"), {}),
    readJsonDir<DesignComponent>(boundaryRoot, join(dir, "components")),
    readJsonDir<DesignFlow>(boundaryRoot, join(dir, "flows")),
    readJsonDir<DesignScreen>(boundaryRoot, join(dir, "screens")),
  ])
  const read = allRead<DesignModel>({ tokens, fixtures, components, flows, screens })
  if (!read.ok) return read
  return ok({ dir, revision: designRevisionOf(read.data), model: read.data })
}

/** Persist a validated DesignModel atomically to `dir` (validates before writing any file). */
async function writeDesignDir(
  dir: string,
  model: DesignModel,
  boundaryRoot: string,
): Promise<Result<LoadedDesign>> {
  const issues = validateDesignModel(model)
  if (issues.length > 0) {
    const first = issues[0]
    return bad(`design validation failed: ${first?.path}: ${first?.message}`)
  }
  const revision = designRevisionOf(model)
  const summary = {
    v: 1,
    kind: "design",
    revision,
    counts: {
      components: Object.keys(model.components).length,
      flows: Object.keys(model.flows).length,
      screens: Object.keys(model.screens).length,
    },
  }
  // One after the other: a refused part stops the rest, and `design.json` names what was written.
  const steps: (() => Promise<Result<unknown>>)[] = [
    () => safeMkdir(boundaryRoot, dir),
    () => writeJsonFile(boundaryRoot, join(dir, "tokens.json"), model.tokens),
    () => writeJsonFile(boundaryRoot, join(dir, "fixtures.json"), model.fixtures),
    () => syncJsonDir(boundaryRoot, join(dir, "components"), model.components),
    () => syncJsonDir(boundaryRoot, join(dir, "flows"), model.flows),
    () => syncJsonDir(boundaryRoot, join(dir, "screens"), model.screens),
    () => writeJsonFile(boundaryRoot, join(dir, "design.json"), summary),
  ]
  for (const step of steps) {
    const written = await step()
    if (!written.ok) return written
  }
  return ok({ dir, revision, model })
}

/** Create a new lasting `kind: "design"` artifact seeded with the core 22-part catalog and starter screen. */
export async function initDesignArtifact(
  repoRoot: string,
  name: string,
  options: { title?: string; purpose?: string } = {},
): Promise<Result<LoadedDesign>> {
  return withDesignLock(repoRoot, async () => {
    const dirRes = designArtifactDir(repoRoot, name)
    if (!dirRes.ok) return dirRes
    const dir = dirRes.data
    const library = await safeMkdir(repoRoot, join(repoRoot, LASTING_ARTIFACTS))
    if (!library.ok) return library
    // Claim a new leaf before writing anything. An existing name can also belong
    // to a non-design Library artifact, a symlink or an incomplete import.
    try {
      await mkdir(dir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        return conflict(
          `The name "${name}" is taken. Run qualitylayer design inspect ${name} to review an existing design or choose a new name.`,
        )
      throw error
    }
    const title = (options.title ?? name).trim()
    const purpose = (options.purpose ?? `Structured product design prototype for ${title}`).trim()
    const cfgWrite = await writeJsonFile(repoRoot, join(dir, LASTING_CONFIG), {
      v: 1,
      kind: "design",
      title,
      purpose,
    })
    if (!cfgWrite.ok) return cfgWrite
    return writeDesignDir(dir, starterModel(title), repoRoot)
  })
}

/** Apply an atomic op batch against a lasting Design Artifact with optional optimistic concurrency. */
export async function applyOpsToDesignDir(
  dir: string,
  ops: readonly DesignOp[],
  ifMatch: string | undefined,
  boundaryRoot: string,
): Promise<Result<LoadedDesign>> {
  return withDesignLock(boundaryRoot, async () => {
    const loaded = await readDesignDir(dir, boundaryRoot)
    if (!loaded.ok) return loaded
    if (ifMatch !== undefined && ifMatch !== "" && loaded.data.revision !== ifMatch) {
      return conflict(`stale design revision: expected ${loaded.data.revision}, got ${ifMatch}`)
    }
    const next = applyDesignOps(loaded.data.model, ops)
    if (!next.ok) return next
    return writeDesignDir(dir, next.data, boundaryRoot)
  })
}
