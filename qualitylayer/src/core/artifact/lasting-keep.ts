import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { carryReceived } from "../share/received.ts"
import {
  ARTIFACT_NAME,
  type KeepResult,
  LASTING_ARTIFACTS,
  LASTING_CONFIG,
  LASTING_NAME_MAX,
  LASTING_PER_PROJECT_MAX,
  LASTING_PURPOSE_MAX,
  LASTING_TITLE_MAX,
  PROJECT_ARTIFACTS,
  withMeta,
  withTitle,
} from "./format.ts"
import { cleanLink, listLasting } from "./lasting.ts"
import { appearing, bad, ensureFolders, failure, keepAllFiles, taken } from "./lasting-files.ts"
import { applyKeepPageFilter, type GatheredSource, gatherArtifactSource } from "./lasting-gather.ts"
import { excludeArtifacts } from "./store.ts"

export type KeepInput = {
  name: string
  title: string
  purpose: string
  where: "repository" | "mac"
  claudeDesign?: string
  /** Save only these pages and the local files they use. Omitted: the complete artifact. */
  pages?: string[]
}

function validateKeepMetadata(
  root: string,
  from: string,
  input: KeepInput,
): Result<{ title: string; purpose: string; link?: string }> {
  if (!ARTIFACT_NAME.test(input.name) || input.name.length > LASTING_NAME_MAX)
    return bad(`"${input.name}" is not an artifact name (lower-case letters, digits and dashes)`)
  const title = input.title.replace(/\s+/g, " ").trim()
  const purpose = input.purpose.replace(/\s+/g, " ").trim()
  if (title === "" || title.length > LASTING_TITLE_MAX)
    return bad(`a title has 1 to ${LASTING_TITLE_MAX} characters`)
  if (purpose.length > LASTING_PURPOSE_MAX)
    return bad(`what it shows has at most ${LASTING_PURPOSE_MAX} characters`)
  let link: string | undefined
  if (input.claudeDesign !== undefined && input.claudeDesign !== "") {
    const checked = cleanLink(input.claudeDesign)
    if (!checked.ok) return bad(`Claude Design link: ${checked.error.message}`)
    link = checked.data
  }
  const personal = resolve(from).startsWith(`${resolve(root, PROJECT_ARTIFACTS)}/`)
  return input.where === "mac" && personal
    ? bad("this artifact is already on this computer")
    : ok({ title, purpose, ...(link !== undefined ? { link } : {}) })
}

type KeepTargetMeta = { name: string; title: string; purpose: string; link?: string }

async function readSourceBytes(source: GatheredSource, rel: string): Promise<Buffer> {
  return source.dir === null
    ? (source.files.find((f) => f.rel === rel)?.bytes as Buffer)
    : await readFile(join(source.dir, rel))
}

async function keepInRepository(
  root: string,
  source: GatheredSource,
  meta: KeepTargetMeta,
): Promise<Result<KeepResult>> {
  if ((await listLasting(root)).length >= LASTING_PER_PROJECT_MAX)
    return bad(
      `A project may hold at most ${LASTING_PER_PROJECT_MAX} Library artifacts, including archived and recoverable deleted entries`,
    )
  const parts = LASTING_ARTIFACTS.split("/")
  const target = join(root, ...parts, meta.name)
  const problem = await ensureFolders(root, parts)
  if (problem !== null) return bad(problem)
  if (await taken(target))
    return bad(`${LASTING_ARTIFACTS}/${meta.name} already exists: choose another name`)
  try {
    await keepAllFiles(root)
    await appearing(target, async (staging) => {
      for (const file of source.files) {
        await mkdir(dirname(join(staging, file.rel)), { recursive: true })
        await writeFile(join(staging, file.rel), await readSourceBytes(source, file.rel))
      }
      const config = {
        v: 1,
        ...(source.design ? { kind: "design" } : {}),
        title: meta.title,
        purpose: meta.purpose,
        entry: source.entry,
        ...(meta.link !== undefined ? { claudeDesign: meta.link } : {}),
      }
      await writeFile(join(staging, LASTING_CONFIG), `${JSON.stringify(config, null, 2)}\n`)
    })
  } catch (cause) {
    return failure(cause)
  }
  return ok({
    name: meta.name,
    where: "repository",
    path: `${LASTING_ARTIFACTS}/${meta.name}`,
    files: source.files.length + 1,
  })
}

async function keepOnMac(
  ctx: Ctx,
  root: string,
  source: GatheredSource,
  meta: KeepTargetMeta,
): Promise<Result<KeepResult>> {
  // Only on this computer: today's docs/artifacts, which git does not see.
  const folder = join(root, ...PROJECT_ARTIFACTS.split("/"))
  const single = source.dir === null
  const page = `${meta.name}.html`
  if ((await taken(join(folder, meta.name))) || (await taken(join(folder, page))))
    return bad(`${PROJECT_ARTIFACTS}/${meta.name} already exists: choose another name`)
  const described = (html: string) =>
    withMeta(withTitle(html, meta.title), "description", meta.purpose)
  try {
    await mkdir(folder, { recursive: true })
    if (single) {
      const bytes = await readSourceBytes(source, "index.html")
      await writeFile(join(folder, page), described(bytes.toString("utf8")))
    } else {
      await appearing(join(folder, meta.name), async (staging) => {
        for (const file of source.files) {
          await mkdir(dirname(join(staging, file.rel)), { recursive: true })
          const bytes = await readSourceBytes(source, file.rel)
          await writeFile(
            join(staging, file.rel),
            file.rel === source.entry ? described(bytes.toString("utf8")) : bytes,
          )
        }
        const config = { v: 1, title: meta.title, purpose: meta.purpose, entry: source.entry }
        await writeFile(join(staging, LASTING_CONFIG), `${JSON.stringify(config, null, 2)}\n`)
      })
    }
  } catch (cause) {
    return failure(cause)
  }
  const common = await ctx.git.commonDir(root)
  if (common !== null) await excludeArtifacts(ctx, common, "project")
  return ok({
    name: meta.name,
    where: "mac",
    path: single ? `${PROJECT_ARTIFACTS}/${page}` : `${PROJECT_ARTIFACTS}/${meta.name}`,
    files: single ? 1 : source.files.length + 1,
  })
}

/**
 * Keep a task's draft or a personal artifact as a lasting artifact. In the repository it becomes
 * `.qualitylayer/artifacts/<name>/` with its files and a `artifact.json`; on this computer it goes to the
 * project's `docs/artifacts/`, which git does not see. An existing name is refused. `from` is the
 * draft's folder or its one page, as an absolute path; `root` is the checkout the artifact is kept in.
 */
export async function keepArtifact(
  ctx: Ctx,
  root: string,
  from: string,
  input: KeepInput,
): Promise<Result<KeepResult>> {
  const meta = validateKeepMetadata(root, from, input)
  if (!meta.ok) return meta
  const source = await gatherArtifactSource(from)
  if (!source.ok) return source
  const filtered = await applyKeepPageFilter(source.data, input.pages)
  if (!filtered.ok) return filtered
  const targetMeta: KeepTargetMeta = { name: input.name, ...meta.data }
  const kept =
    input.where === "repository"
      ? await keepInRepository(root, source.data, targetMeta)
      : await keepOnMac(ctx, root, source.data, targetMeta)
  if (kept.ok) await carryReceived(ctx, from, join(root, kept.data.path))
  return kept
}
