import { isAbsolute, join, relative, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { folderDoc } from "../docs/names.ts"
import type { Comment } from "../gate/comments.ts"
import { flattenItems } from "../items.ts"
import { archiveRecords } from "../records/archive.ts"
import { MIGRATION_FILE, type RecordOwner, token } from "../records/contract.ts"
import {
  currentRecordState,
  deriveRecordOwner,
  registeredRecordRoots,
  validateRecordOwner,
} from "../records/owner.ts"
import { sessionKey } from "./binding.ts"
import { readItemAnswers, takeItemAnswers } from "./item-answer-store.ts"
import type { ItemAnswerRecord } from "./item-answers.ts"
import type { Task } from "./store.ts"

type TaskAddress = Pick<Task, "runtimeDir"> &
  Partial<Pick<Task, "repoId" | "repoRoot" | "slug" | "dir">>

function recordHolderKind(ctx: Ctx, task: Pick<Task, "runtimeDir">) {
  const parts = relative(resolve(ctx.home), resolve(task.runtimeDir)).split(/[\\/]/)
  if (!isAbsolute(task.runtimeDir) || parts[0] !== "projects" || !token(parts[1])) return null
  if (parts.length === 4 && parts[2] === "tasks" && token(parts[3])) return "task"
  if (parts.length === 3 && (parts[2] === "artifacts" || parts[2] === "designs")) return "artifact"
  return null
}

export async function hasAnnotationMigration(ctx: Ctx, task: Pick<Task, "runtimeDir">) {
  return (
    recordHolderKind(ctx, task) !== null &&
    (await ctx.fs.exists(join(task.runtimeDir, MIGRATION_FILE)))
  )
}

export async function retiredArtifactAnnotations(ctx: Ctx, task: Pick<Task, "runtimeDir">) {
  return recordHolderKind(ctx, task) === "artifact" && (await hasAnnotationMigration(ctx, task))
}

function taskIdentity(ctx: Ctx, task: TaskAddress) {
  const runtime = resolve(task.runtimeDir)
  const parts = relative(resolve(ctx.home), runtime).split(/[\\/]/)
  const [projects, projectId, tasks, slug] = parts
  if (!isAbsolute(task.runtimeDir)) throw new Error("Task runtime must be absolute")
  if (parts.length !== 4 || projects !== "projects" || tasks !== "tasks")
    throw new Error("Task records require their exact registered runtime owner")
  if (!token(projectId) || !token(slug))
    throw new Error("Task records require their exact registered runtime owner")
  if (task.repoId !== undefined && task.repoId !== projectId)
    throw new Error("Task project identity changed")
  if (task.slug !== undefined && task.slug !== slug) throw new Error("Task slug identity changed")
  return { projectId, slug }
}

/** Runtime-only readers recover their owner from one fixed, bounded registration record. */
export async function taskRecordOwner(ctx: Ctx, task: TaskAddress): Promise<RecordOwner> {
  const { projectId, slug } = taskIdentity(ctx, task)
  const roots = await registeredRecordRoots(ctx, projectId)
  const explicit = task.repoRoot ?? (task.dir ? resolve(task.dir, "../../..") : undefined)
  const current = explicit ?? (await ctx.git.topLevel(ctx.env.cwd()))
  let candidates = roots
  if (current && roots.includes(current)) candidates = [current]
  else if (explicit) throw new Error("Task checkout is not registered")
  const owners: RecordOwner[] = []
  for (const root of new Set(candidates)) {
    if (task.dir !== undefined && resolve(task.dir) !== join(root, "docs", "plans", slug))
      throw new Error("Task documents do not match their registered owner")
    const owner = deriveRecordOwner(ctx.home, { kind: "task", projectId, root, slug })
    try {
      await validateRecordOwner(ctx, owner)
      owners.push(owner)
    } catch (cause) {
      if (explicit || candidates.length === 1) throw cause
    }
  }
  if (owners.length !== 1) throw new Error("Task records need one live registered checkout")
  return owners[0] as RecordOwner
}

// Until version 17: `item-answers.json`, where 15.x read a converted task's answers.
/** No automatic upgrade: only an explicitly completed conversion selects the new readers. */
export async function currentTaskRecordOwner(ctx: Ctx, task: TaskAddress) {
  if (recordHolderKind(ctx, task) !== "task" || !(await hasAnnotationMigration(ctx, task)))
    return null
  const owner = await taskRecordOwner(ctx, task)
  await currentRecordState(ctx, owner)
  return owner
}

/** Preparing conversion quiesces every legacy annotation writer, including standalone holders. */
export async function refuseLegacyAnnotationWrite(ctx: Ctx, holder: Pick<Task, "runtimeDir">) {
  if (recordHolderKind(ctx, holder) === "artifact")
    throw new Error("Standalone artifact feedback is retired; its history is read-only.")
  if (await hasAnnotationMigration(ctx, holder))
    throw new Error("Legacy annotation storage is read-only after conversion begins")
}

/** Original fields stay in the store; current transport contains no legacy attachment pathname. */
export async function currentAnswerViews(ctx: Ctx, owner: RecordOwner): Promise<Comment[]> {
  const answers = (await readItemAnswers(ctx, owner)).filter(
    (answer) => !(answer.binding.state === "historical" && answer.binding.reason === "external"),
  )
  const archived = answers.some((answer) => answer.archiveEntry)
    ? await archiveRecords(ctx, owner)
    : []
  return answers.map((answer) => {
    const record = answerView(answer.record)
    const attachments =
      archived.find((entry) => entry.id === answer.archiveEntry)?.attachments ?? []
    return {
      ...record,
      authorityDigest: answer.binding.state === "current" ? answer.binding.digest : "historical",
      recordAttachments:
        answer.attachments ??
        attachments.map((asset) => ({
          name: asset.name,
          type: asset.type,
          size: asset.bytes,
          state: asset.state,
          ref: { record: "annotations-v1", entry: answer.archiveEntry as string, asset: asset.id },
        })),
    }
  })
}

function answerView(record: ItemAnswerRecord): Comment {
  const {
    id,
    doc,
    quote,
    remark,
    created,
    item,
    kind,
    seen,
    immediate,
    delivered,
    pickedAt,
    answer,
    answered,
    resolved,
    originQuestion,
  } = record
  return {
    id,
    doc,
    quote,
    remark,
    created,
    item,
    kind,
    seen,
    immediate,
    delivered,
    pickedAt,
    answer,
    answered,
    resolved,
    originQuestion,
    ...(record.via === "chat" ? { via: "chat" } : {}),
    ...(typeof record.author === "string" ? { author: record.author } : {}),
    ...(record.source === "team" || record.source === "link" ? { source: record.source } : {}),
  }
}

/** Existing native session identity reserves a retryable handoff; the prepared wait cursor is not a receipt. */
export async function takeCurrentAnswerViews(ctx: Ctx, owner: RecordOwner): Promise<Comment[]> {
  if (owner.address.kind !== "task") throw new Error("Item answers belong to a task")
  const [{ loadTask }, { taskItems }, { readGate }] = await Promise.all([
    import("./store.ts"),
    import("./items.ts"),
    import("../gate/gate.ts"),
  ])
  const task = await loadTask(
    ctx,
    { root: owner.address.root, id: owner.address.projectId },
    owner.address.slug,
    true,
  )
  if (!task || task.runtimeDir !== owner.runtimeDir)
    throw new Error("Item answer task identity changed")
  const items = flattenItems(await taskItems(ctx, task, await readGate(ctx, task))).flatMap(
    (item) =>
      item.digest
        ? [
            {
              item: item.id,
              doc: item.step === "verify" ? "final" : folderDoc(item.step),
              digest: item.digest,
            },
          ]
        : [],
  )
  const picked = await takeItemAnswers(ctx, owner, items, {
    session: sessionKey(ctx.env) ?? "unbound",
    receivedIds: [],
  })
  const ids = new Set(picked.map((answer) => answer.id))
  return (await currentAnswerViews(ctx, owner)).filter((answer) => ids.has(answer.id))
}
