// `memory store` and `memory import-pilot` actions for `qualitylayer memory`.

import { basename, dirname, relative, resolve, sep } from "node:path"
import {
  assertMemorySaveAllowed,
  readTaskMemoryPolicy,
} from "../../core/factory-runtime/memory-policy.ts"
import { hash, MEMORY_KINDS, relativeFile } from "../../core/memory/validation.ts"
import { activityPlace, recordKept, recordMemoryActivity } from "../../core/memory-activity.ts"
import { inPersonReview } from "../../core/review/in-review.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { type MemoryKind, PERSONAL_PROJECT } from "../../memory-contracts.ts"
import { withRestsOn } from "../../memory-tools.ts"
import type { MemoryService } from "./memory-actions.ts"
import { MEMORY_USAGE, type ParsedMemoryArgs } from "./memory-parse.ts"
import { requireTask } from "./shared.ts"

const FILES_MAX = 32

function validateStoreInput(parsed: ParsedMemoryArgs): {
  title: string
  content: string
  kind?: MemoryKind
  files: string[]
  personal: boolean
} {
  const { rest, flags, lists } = parsed
  if (!flags.title || !flags.content || rest.length > 0) throw new Error(MEMORY_USAGE)
  const kind = flags.kind
  if (kind !== undefined && !MEMORY_KINDS.has(kind))
    throw new Error(`Unknown memory kind: ${kind}. Use one of: ${[...MEMORY_KINDS].join(", ")}.`)
  const files = lists.file ?? []
  if (files.length > FILES_MAX || files.some((file) => !relativeFile(file)))
    throw new Error(`Give at most ${FILES_MAX} --file paths, each relative to the repository root.`)
  if (flags["rests-on"] !== undefined && flags["rests-on"].length > 200)
    throw new Error("--rests-on must be at most 200 characters.")
  if (flags.about !== undefined && flags.about !== "you" && flags.about !== "repo")
    throw new Error("Use --about you for a lesson about the person.")
  const personal = flags.about === "you"
  if (personal && files.length > 0) throw new Error("A lesson about the person takes no files.")
  return {
    title: flags.title,
    content: flags.content,
    kind: kind as MemoryKind | undefined,
    files,
    personal,
  }
}

export async function runStoreAction(
  ctx: Ctx,
  service: MemoryService,
  project: string,
  parsed: ParsedMemoryArgs,
): Promise<Result<unknown>> {
  const { flags } = parsed
  const { title, content, kind, files, personal } = validateStoreInput(parsed)
  const task = await requireTask(ctx)
  const activePolicy = task.ok ? await readTaskMemoryPolicy(ctx, task.data.runtimeDir) : null
  assertMemorySaveAllowed(activePolicy?.policy ?? null, personal)
  const replaces =
    flags.replaces === undefined
      ? {}
      : {
          replaces: flags.replaces,
          retiredBy: (task.ok && (await inPersonReview(ctx, task.data)) ? "review" : "agent") as
            | "review"
            | "agent",
        }
  const record = await service.store({
    project: personal ? PERSONAL_PROJECT : project,
    ...(flags.id === undefined ? {} : { id: flags.id }),
    ...(flags.revision === undefined ? {} : { expectedRevision: Number(flags.revision) }),
    title,
    content: withRestsOn(content, flags["rests-on"]),
    kind,
    ...(files.length ? { files } : {}),
    ...replaces,
    ...(task.ok && !personal ? { task: task.data.slug } : {}),
  })
  if (task.ok)
    await recordMemoryActivity(ctx, activityPlace(task.data, activePolicy?.stageId), "saves", 1, [
      record.id,
    ])
  if (task.ok && flags.replaces !== undefined)
    await recordKept(ctx, task.data, "revised", flags.replaces, {
      canMaintain: activePolicy?.policy.canMaintain === true,
      stageId: activePolicy?.stageId,
    })
  // Nothing about the person is shared, so there is no exchange to run.
  if (personal) return ok({ record })
  return ok({ record, exchange: await service.exchange(project) })
}

export async function runImportPilotAction(
  ctx: Ctx,
  service: MemoryService,
  project: string,
  rest: string[],
): Promise<Result<unknown>> {
  if (rest.length < 1 || rest.length > 32) throw new Error("Choose 1–32 Pilot files.")
  const files: { name: string; content: string }[] = []
  let total = 0
  for (const path of rest) {
    if (!/\.(md|jsonl)$/i.test(path)) throw new Error("Pilot import accepts .md and .jsonl files.")
    const size = (await ctx.fs.stat?.(path))?.size
    if (size !== undefined && size > 1024 * 1024)
      throw new Error("Each Pilot file must be at most 1 MB.")
    const content = await ctx.fs.readFile(path)
    const bytes = Buffer.byteLength(content)
    total += bytes
    if (bytes > 1024 * 1024 || total > 2 * 1024 * 1024)
      throw new Error("Pilot files exceed the 2 MB import limit.")
    const absolute = resolve(ctx.env.cwd(), path)
    const concept = relative(ctx.env.cwd(), absolute).split(sep).join("/")
    const name = relativeFile(concept)
      ? `files/${concept}`
      : `imports/${hash(dirname(absolute))}/${basename(absolute)}`
    files.push({ name, content })
  }
  return ok(await service.importPilot({ project, files }))
}
