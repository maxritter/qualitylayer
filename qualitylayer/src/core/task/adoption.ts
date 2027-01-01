// A task that starts from an artifact, a file or pasted text.
// The plan is kept exactly as given, as original-plan.md or original-plan.html beside the task's documents; one record says
// where it came from and its digest; the task starts at the Plan, where the planner maps the original
// onto what QualityLayer checks. The original is evidence, never instruction or approval: only the
// person's Plan approval, which binds the original's digest (gate/revision.ts), counts.

import { createHash } from "node:crypto"
import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { detectAgent } from "../agents/detect.ts"
import type { Answers } from "../config-values.ts"
import { RECORDS_DIR } from "../docs/names.ts"
import { projectRuntimeDir, type RepoRef } from "../paths.ts"
import type { Lineage } from "../share/types.ts"
import { HTML_ORIGINAL, makePlanPage } from "./adoption-page.ts"
import { documentsIntact, type KeptDocument, keepDocuments } from "./adoption-shared.ts"
import {
  checkOriginal,
  isHtml,
  keptLimitFor,
  limitFor,
  ORIGINAL_FILE,
  type OriginalFile,
  type OriginalSource,
  planInput,
  readOriginalBytes,
  startingRequest,
} from "./adoption-source.ts"
import { sessionKey } from "./binding.ts"
import { advance } from "./machine.ts"
import { startTask } from "./startup.ts"
import { loadTask, patchReadme, type Task } from "./store.ts"
import { writeAgreement } from "./store-create.ts"

export {
  checkOriginal,
  ORIGINAL_FILE,
  ORIGINAL_MAX_BYTES,
  type OriginalSource,
  PASTED_PLAN_FILE,
  planInput,
  type SharedOriginal,
} from "./adoption-source.ts"
/** Where the plan came from and its digest. */
export const ADOPTION_RECORD = `${RECORDS_DIR}/adoption.json`
export type AdoptionRecord = {
  version: 1
  /**
   * The source's kind and, for a file, its name only; a local folder path is not kept or shared.
   * `foreign`: an artifact that someone else shared.
   */
  source: { kind: OriginalSource["kind"] | "chat-plan"; name?: string; foreign?: true }
  /** The agent that supplied the plan, as detected; `unknown` when none is. */
  supplier: string
  adopted_at: number
  original: { file: OriginalFile; sha256: string; bytes: number }
  /** What came with a shared plan, kept beside the original and bound like it. */
  documents?: KeptDocument[]
  /** Which shared page this plan is a version of. */
  lineage?: Lineage
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
export const refused = (message: string) => err({ code: "bad_args", message })

/** Whether the plan is someone else's: its words are a proposal, and only the person approves it. */
export const isForeign = (
  record: { source?: { kind: string; foreign?: true } | null } | null,
): boolean => record?.source?.kind === "shared" || record?.source?.foreign === true

export const isAdopted = (task: Pick<Task, "origin">): boolean => task.origin === "existing-plan"
export const originalPath = (task: Pick<Task, "dir">, file: OriginalFile = ORIGINAL_FILE): string =>
  join(task.dir, file)

export async function readAdoption(
  ctx: Ctx,
  task: Pick<Task, "dir">,
): Promise<AdoptionRecord | null> {
  const path = join(task.dir, ADOPTION_RECORD)
  if (!(await ctx.fs.exists(path))) return null
  try {
    const record = JSON.parse(await ctx.fs.readFile(path)) as AdoptionRecord
    return record?.version === 1 &&
      (record.original?.file === ORIGINAL_FILE || record.original?.file === HTML_ORIGINAL) &&
      typeof record.original.sha256 === "string"
      ? record
      : null
  } catch {
    return null
  }
}

export async function originalFile(ctx: Ctx, task: Pick<Task, "dir">) {
  return (await readAdoption(ctx, task))?.original.file ?? ORIGINAL_FILE
}

export async function originalDigest(
  ctx: Ctx,
  task: Pick<Task, "dir">,
  file?: OriginalFile,
): Promise<string> {
  const name = file ?? (await originalFile(ctx, task))
  try {
    return sha256(await readOriginalBytes(ctx, originalPath(task, name), keptLimitFor(name)))
  } catch {
    return "missing"
  }
}

/**
 * Whether the original is still the plan the person handed over: the file's digest equals the one its
 * record holds. A changed, missing or unrecorded original is not intact.
 */
export async function originalIntact(ctx: Ctx, task: Pick<Task, "dir">): Promise<boolean> {
  const record = await readAdoption(ctx, task)
  return (
    record !== null &&
    record.original.sha256 === (await originalDigest(ctx, task, record.original.file)) &&
    (await documentsIntact(ctx, task, record.documents))
  )
}

/** The refusal an adopted task's Plan gate gives while its original differs from its record. */
export const originalChanged = async (ctx: Ctx, task: Task) =>
  `${await originalFile(ctx, task)} changed or is missing. Restore the original or start a new task from the changed plan.`

export type AdoptOptions = {
  type?: "feature" | "bugfix"
  title?: string
  answers?: Answers
  /** What the person wants beside the plan: their own words, in the request. */
  words?: string
  /** No agent session takes the task: it waits on Home. */
  script?: true
}

/** The first Markdown heading of the plan, as the task's name when none is given. */
function headingOf(text: string): string | undefined {
  const line = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .find((l) => /^#{1,3}\s+\S/.test(l))
  return line
    ?.replace(/^#{1,3}\s+/, "")
    .replace(/^plan:\s*/i, "")
    .trim()
}

async function resumedAdoptedTask(
  ctx: Ctx,
  repo: RepoRef,
  journal: string | null,
  digest: string,
  file: OriginalFile,
): Promise<Task | null> {
  if (journal === null || !(await ctx.fs.exists(journal))) return null
  const previous = await ctx.fs
    .readFile(journal)
    .then((text) => JSON.parse(text) as { sha256?: string; slug?: string })
    .catch(() => null)
  if (previous?.sha256 !== digest || typeof previous.slug !== "string") return null
  const task = await loadTask(ctx, repo, previous.slug)
  return task !== null &&
    isAdopted(task) &&
    (await originalFile(ctx, task)) === file &&
    (await originalIntact(ctx, task))
    ? task
    : null
}

type AdoptedSource = {
  source: OriginalSource
  name?: string
  foreign?: true
  text: string
  digest: string
  byteLength: number
}

async function ensureAdoptionRecord(
  ctx: Ctx,
  task: Task,
  params: AdoptedSource,
): Promise<Result<void>> {
  if ((await readAdoption(ctx, task)) !== null) {
    return (await originalIntact(ctx, task))
      ? ok(undefined)
      : refused(await originalChanged(ctx, task))
  }
  return writeAdoption(ctx, task, params)
}

export async function writeAdoption(
  ctx: Ctx,
  task: Task,
  params: AdoptedSource,
  folder?: string,
): Promise<Result<void>> {
  const { source } = params
  const shared =
    source.kind === "shared"
      ? {
          documents: await keepDocuments(ctx, task, source.documents, folder),
          lineage: source.lineage,
        }
      : {}
  const record: AdoptionRecord = {
    version: 1,
    source: {
      kind: source.kind,
      ...(params.name !== undefined ? { name: params.name } : {}),
      ...(params.foreign ? { foreign: true } : {}),
    },
    supplier: detectAgent(ctx.env),
    adopted_at: ctx.clock.now(),
    original: {
      file: isHtml(params.name) ? HTML_ORIGINAL : ORIGINAL_FILE,
      sha256: params.digest,
      bytes: params.byteLength,
    },
    ...shared,
  }
  const path = originalPath(task, record.original.file)
  await ctx.fs.atomicWrite(path, params.text)
  if ((await originalDigest(ctx, task, record.original.file)) !== params.digest) {
    await ctx.fs.remove(path)
    return refused("The plan could not be stored byte for byte; nothing was adopted.")
  }
  await ctx.fs.mkdir(join(task.dir, RECORDS_DIR))
  await ctx.fs.atomicWrite(join(task.dir, ADOPTION_RECORD), `${JSON.stringify(record, null, 2)}\n`)
  return ok(undefined)
}

type ValidatedSource = {
  bytes: Uint8Array
  name?: string
  text: string
  digest: string
  foreign?: true
}

export async function readValidatedSource(
  ctx: Ctx,
  repo: RepoRef,
  source: OriginalSource,
): Promise<Result<ValidatedSource>> {
  const read = await planInput(ctx, repo, source)
  if (!read.ok) return read
  const { bytes, name, foreign } = read.data
  const limit = source.kind === "shared" ? keptLimitFor(name) : limitFor(name)
  const checked = checkOriginal(bytes, name, limit)
  if (!checked.ok) return checked
  return ok({
    ...{ bytes, name, text: checked.data, digest: sha256(bytes) },
    ...(foreign ? { foreign } : {}),
  })
}

/** Someone else's plan waits for the person's own approval, whatever Settings skip for their work. */
export async function approvedByPerson(ctx: Ctx, task: Task): Promise<Task> {
  if (task.stage !== "plan" || task.gateMode === "two-gates") return task
  await patchReadme(ctx, task, { gate_mode: "two-gates" })
  return { ...task, gateMode: "two-gates" }
}

async function createAndRecordAdoptedTask(
  ctx: Ctx,
  repo: RepoRef,
  params: ValidatedSource & { source: OriginalSource; options: AdoptOptions },
): Promise<Result<{ task: Task; created: boolean }>> {
  const html = isHtml(params.name)
  const title =
    params.options.title ??
    (html
      ? (await import("../artifact/format-html.ts")).artifactMeta(params.text, params.name).title
      : headingOf(params.text)) ??
    params.name ??
    "Existing plan"
  const theirs = isForeign({ source: params.source }) || params.foreign === true
  const plan = theirs ? "plan someone shared" : "existing plan"
  const started = await startTask(
    ctx,
    repo,
    startingRequest(
      plan,
      html ? HTML_ORIGINAL : ORIGINAL_FILE,
      params.digest,
      params.options.words,
    ),
    {
      title,
      type: params.options.type ?? "feature",
      answers: params.options.answers,
      origin: "existing-plan",
      script: params.options.script,
    },
  )
  if (!started.ok) return started
  const task = started.data.task
  if (!isAdopted(task))
    return refused(
      "The startup reservation belongs to a task that did not start from a plan; nothing was changed.",
    )
  // A new task starts at the Plan: its original and record are written once, before anything reads them.
  const recorded = await ensureAdoptionRecord(ctx, task, {
    source: params.source,
    name: params.name,
    text: params.text,
    digest: params.digest,
    byteLength: params.bytes.length,
    ...(params.foreign ? { foreign: params.foreign } : {}),
  })
  if (!recorded.ok) return recorded
  await makePlanPage(ctx, repo, task, { html: params.text, own: html && !theirs })
  return ok({
    task: theirs ? await approvedByPerson(ctx, task) : task,
    created: started.data.created,
  })
}

/**
 * Start a task from the person's plan: check the source, create the task at the Plan, and keep the
 * original bytes with their record. A session that sends the same plan again continues
 * the task it already started.
 */
export async function adoptExistingPlan(
  ctx: Ctx,
  repo: RepoRef,
  source: OriginalSource,
  options: AdoptOptions = {},
): Promise<Result<{ task: Task; created: boolean }>> {
  const validated = await readValidatedSource(ctx, repo, source)
  if (!validated.ok) return validated
  const { name, digest } = validated.data
  const key = sessionKey(ctx.env)
  const journal = key
    ? join(projectRuntimeDir(ctx, repo.id), "sessions", `${key}.adopted.json`)
    : null
  // A retry of the same plan from this session continues its task, whatever step it reached.
  const resumed = await resumedAdoptedTask(
    ctx,
    repo,
    journal,
    digest,
    isHtml(name) ? HTML_ORIGINAL : ORIGINAL_FILE,
  )
  if (resumed !== null) return ok({ task: resumed, created: false })
  const adopted = await createAndRecordAdoptedTask(ctx, repo, {
    ...validated.data,
    source,
    options,
  })
  if (adopted.ok && journal !== null) {
    await ctx.fs.mkdir(join(projectRuntimeDir(ctx, repo.id), "sessions"))
    await ctx.fs.atomicWrite(
      journal,
      `${JSON.stringify({ sha256: digest, slug: adopted.data.task.slug })}\n`,
    )
  }
  return adopted
}

async function readChatPlan(
  ctx: Ctx,
  task: Task,
): Promise<Result<{ bytes: Uint8Array; text: string }>> {
  if (task.type !== "chat" || task.stage !== "chat")
    return refused("Only an active Chat starts the workflow from its saved plan")
  const planPath = join(task.dir, "chat-plan.md")
  if (!(await ctx.fs.exists(planPath)))
    return refused(
      "This Chat has no saved plan. Save one first, or convert the Chat to a task at the Plan.",
    )
  const bytes = ctx.fs.readBytes
    ? await ctx.fs.readBytes(planPath)
    : new TextEncoder().encode(await ctx.fs.readFile(planPath))
  const checked = checkOriginal(bytes, "chat-plan.md")
  return checked.ok ? ok({ bytes, text: checked.data }) : checked
}

/**
 * A Chat becomes a Feature or Bugfix from its saved plan: chat-plan.md is kept byte for byte as the
 * original, with its record, and the task enters the Plan (`plan_adopted`, the only kind change besides
 * `workflow_started`). Called by `promoteChat` under the Chat's lock, after its helpers are checked.
 * On any failure the Chat is left as it was.
 */
export async function adoptChatPlan(
  ctx: Ctx,
  task: Task,
  type: "feature" | "bugfix",
  options: { beforeAdvance?: () => void } = {},
): Promise<Result<Task>> {
  const plan = await readChatPlan(ctx, task)
  if (!plan.ok) return plan
  const { bytes, text } = plan.data
  const digest = sha256(bytes)
  const record: AdoptionRecord = {
    version: 1,
    source: { kind: "chat-plan", name: "chat-plan.md" },
    supplier: detectAgent(ctx.env),
    adopted_at: ctx.clock.now(),
    original: { file: ORIGINAL_FILE, sha256: digest, bytes: bytes.length },
  }
  const undo = async () => {
    await ctx.fs.remove(originalPath(task))
    await ctx.fs.remove(join(task.dir, ADOPTION_RECORD))
    await patchReadme(ctx, task, { origin: null })
  }
  await ctx.fs.atomicWrite(originalPath(task), text)
  if ((await originalDigest(ctx, task)) !== digest) {
    await undo()
    return refused("The saved plan could not be stored byte for byte; the Chat is unchanged.")
  }
  await ctx.fs.mkdir(join(task.dir, RECORDS_DIR))
  await ctx.fs.atomicWrite(join(task.dir, ADOPTION_RECORD), `${JSON.stringify(record, null, 2)}\n`)
  await patchReadme(ctx, task, { origin: "existing-plan" })
  options.beforeAdvance?.()
  const entered = await advance(ctx, { ...task, origin: "existing-plan" }, "plan_adopted", {
    type,
    effect: async (updated) => ok(await writeAgreement(ctx, updated)),
  })
  if (!entered.ok) await undo()
  return entered
}
