import { join } from "node:path"
import { SHOW_ME_PAGES } from "../core/artifact/format.ts"
import { activeChatHelpers } from "../core/chat/build.ts"
import { currentChat } from "../core/chat/documents.ts"
import { promoteChat } from "../core/chat/promote.ts"
import { readConfig } from "../core/config.ts"
import { validateDoc } from "../core/docs/validate.ts"
import { artifactPath } from "../core/docs/visuals.ts"
import { checkOriginal, ORIGINAL_MAX_BYTES } from "../core/task/adoption.ts"
import { HTML_LIMIT, HTML_ORIGINAL, packPlanPage, tooLarge } from "../core/task/adoption-page.ts"
import { isCurrentLayout, type Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { publicationContext } from "../publication-fs.ts"
import { EVIDENCE_NAME } from "./api-detail-helpers.ts"
import { locate, refuseArchived } from "./api-projects.ts"
import { EARLIER_AGENT_NAME, NUMBERED_DOC_NAME } from "./api-summary-helpers.ts"
import type { Evidence } from "./api-types.ts"
import { type Opener, type OpenHow, openablePath, openFile } from "./open-file.ts"
import { openInEditor } from "./open-in-editor.ts"

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
}
const EVIDENCE_MAX_BYTES = 4 * 1024 * 1024
const DOC_NAME =
  /^(?:original-plan\.html|(?:\d{2}-[a-z-]+|plan|chat-plan|chat-slices|original-plan|[a-z0-9][a-z0-9._-]*)\.(?:md|mmd))$/
const PLAIN_WORKSPACE_DOC =
  /^(?:plan\.md|[a-z0-9][a-z0-9._-]*\.mmd|(?:diagrams\/)?[a-z0-9][a-z0-9._-]*\.mmd)$/
const REVIEW_NAME = /^reviews\/(?:plan|outline|verify)\.md$/
const AGENT_NAME = /^agents\/\d{2}-[a-z-]+\.md$/
const SHOW_ME_NAME = /^show-me-[a-z0-9-]+\.html$/

async function readImageEvidence(
  ctx: Ctx,
  path: string,
  name: string,
  type: string,
): Promise<Result<Evidence>> {
  if (ctx.fs.readBytes === undefined) {
    return err({ code: "bad_args", message: "this server cannot read binary evidence" })
  }
  const bytes = await ctx.fs.readBytes(path)
  if (bytes.byteLength > EVIDENCE_MAX_BYTES) {
    return err({ code: "bad_args", message: `evidence/${name} is larger than 4 MB` })
  }
  return ok({ name, kind: "image", type, base64: Buffer.from(bytes).toString("base64") })
}

async function readEvidence(ctx: Ctx, id: string, name: string): Promise<Result<Evidence>> {
  if (!EVIDENCE_NAME.test(name)) {
    return err({ code: "bad_args", message: `"${name}" is not an evidence file` })
  }
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const path = join(found.data.task.dir, "evidence", name)
  if (!(await ctx.fs.exists(path))) {
    return err({ code: "no_task", message: `evidence/${name} does not exist` })
  }
  const extension = name.split(".").pop()?.toLowerCase() ?? ""
  const type = IMAGE_TYPES[extension]
  if (type !== undefined) return readImageEvidence(ctx, path, name, type)
  const text = await ctx.fs.readFile(path)
  return ok({ name, kind: "text", text: text.slice(0, 200_000) })
}

export async function evidenceContent(
  ctx: Ctx,
  id: string,
  name: string,
): Promise<Result<Evidence>> {
  try {
    return await readEvidence(ctx, id, name)
  } catch (cause) {
    return err({
      code: "bad_args",
      message: `Cannot read evidence/${name}: ${cause instanceof Error ? cause.message : String(cause)}`,
    })
  }
}

async function loadDocumentText(
  ctx: Ctx,
  task: Task,
  name: string,
  regular: boolean,
): Promise<Result<string>> {
  const path = join(task.dir, name)
  try {
    if (!(await ctx.fs.exists(path))) {
      const fallback = name === "01-plan.md" ? join(task.dir, "plan.md") : null
      if (fallback !== null && (await ctx.fs.exists(fallback))) {
        return ok(await ctx.fs.readFile(fallback))
      }
      return err({ code: "no_task", message: `${name} does not exist yet` })
    }
    const text =
      regular && ctx.fs.readRegularFile
        ? new TextDecoder("utf-8", { fatal: true }).decode(
            await ctx.fs.readRegularFile(
              path,
              name === HTML_ORIGINAL ? HTML_LIMIT : ORIGINAL_MAX_BYTES,
            ),
          )
        : await ctx.fs.readFile(path)
    return ok(text)
  } catch {
    return err({ code: "no_task", message: `${name} is missing or outside the task` })
  }
}

function wrapMermaidDocument(name: string, text: string): string {
  if (!name.endsWith(".mmd")) return text
  const title =
    name
      .split("/")
      .pop()
      ?.replace(/\.mmd$/i, "") ?? "Diagram"
  return `# ${title}\n\n\`\`\`mermaid\n${text.trim()}\n\`\`\`\n`
}

async function readDocument(ctx: Ctx, task: Task, name: string) {
  const original = name === "original-plan.md" || name === HTML_ORIGINAL
  if (original && task.origin !== "existing-plan")
    return err({ code: "no_task", message: "This task has no original plan." })
  const archivedDoc =
    !isCurrentLayout(task) && (NUMBERED_DOC_NAME.test(name) || EARLIER_AGENT_NAME.test(name))
  if (archivedDoc || name === "chat-plan.md" || name === "chat-slices.md" || original) {
    ctx = publicationContext(ctx, task)
  }
  const regular = archivedDoc || original || AGENT_NAME.test(name) || PLAIN_WORKSPACE_DOC.test(name)
  const loaded = await loadDocumentText(ctx, task, name, regular)
  if (!loaded.ok) return loaded
  const markdown = wrapMermaidDocument(name, loaded.data)
  const report = regular
    ? null
    : await validateDoc(ctx, task.dir, name, { runtimeDir: task.runtimeDir })
  return ok({
    name,
    markdown,
    validation:
      report === null
        ? { valid: true, doc: name, errors: [] }
        : report.ok
          ? report.data
          : { valid: false, doc: name, errors: [] },
  })
}

/** Read exactly one registered page, without adding the viewer's script or policy to the original. */
export async function originalArtifact(
  ctx: Ctx,
  scope: "task" | "project",
  id: string,
  file: string,
) {
  const { locateArtifact } = await import("./artifacts-locate.ts")
  const { safeArtifactPath, artifactAnchor } = await import("../core/artifact/workspace.ts")
  const found = await locateArtifact(ctx, scope, id, file)
  if (!found.ok) return found
  const { home, path } = found.data
  try {
    await safeArtifactPath(ctx, artifactAnchor(home), path)
    if (!ctx.fs.readRegularFile) throw Error("Cannot verify the original file.")
    const checked = checkOriginal(await ctx.fs.readRegularFile(path, HTML_LIMIT), HTML_ORIGINAL)
    if (!checked.ok) return checked
    const packed = await packPlanPage(ctx, path, checked.data)
    return packed.ok ? ok({ html: packed.data }) : packed
  } catch (error) {
    return err({
      code: "bad_args",
      message:
        error instanceof Error && error.message.includes("oversized")
          ? tooLarge
          : "Could not read this artifact. Choose another page or attach a file.",
    })
  }
}

export async function docContent(ctx: Ctx, id: string, name: string) {
  const earlierAgent = EARLIER_AGENT_NAME.test(name)
  if (
    !DOC_NAME.test(name) &&
    !PLAIN_WORKSPACE_DOC.test(name) &&
    !REVIEW_NAME.test(name) &&
    !earlierAgent
  )
    return err({ code: "bad_args", message: `"${name}" is not a task document` })
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  if (isCurrentLayout(task) && name.startsWith("agent/"))
    return err({ code: "bad_args", message: `"${name}" is not a task document` })
  return readDocument(ctx, task, name)
}

export async function postChatPromote(ctx: Ctx, id: string, input: unknown) {
  const type = (input as { type?: unknown } | null)?.type
  const fromSavedPlan = (input as { fromSavedPlan?: unknown } | null)?.fromSavedPlan
  if (fromSavedPlan !== undefined && typeof fromSavedPlan !== "boolean")
    return err({ code: "bad_args", message: "fromSavedPlan must be true or false" })
  if (type !== "feature" && type !== "bugfix")
    return err({ code: "bad_args", message: "Choose feature or bugfix" })
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const refused = await refuseArchived(ctx, found.data.task, "starting the workflow")
  if (!refused.ok) return refused
  return promoteChat(ctx, found.data.task, type, { fromSavedPlan })
}

export async function chatPromotionState(ctx: Ctx, id: string) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const current = await currentChat(ctx, found.data.task)
  const active = current ? await activeChatHelpers(ctx, current) : []
  return ok({
    allowed: current !== null && active.length === 0,
    running: active,
  })
}

async function openTaskDocument(
  task: Task,
  input: Record<string, unknown>,
  opener: Opener,
): Promise<Result<Record<string, never>>> {
  const path = await openablePath(task, input.file, input.how)
  if (!path.ok) return path
  return openFile(input.how as OpenHow, path.data, opener.platform, opener.run)
}

export async function openTaskFile(
  ctx: Ctx,
  id: string,
  input: Record<string, unknown>,
  opener: Opener,
): Promise<Result<Record<string, never>>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  return input.how === "editor"
    ? openInEditor(
        found.data.task,
        input.editor,
        input.file,
        opener,
        input.editor === "custom" ? (await readConfig(ctx)).customEditor : undefined,
      )
    : openTaskDocument(found.data.task, input, opener)
}

export async function artifactContent(
  ctx: Ctx,
  id: string,
  name: string,
): Promise<Result<{ html: string }>> {
  const resolved = name.startsWith("artifacts/")
    ? artifactPath({ kind: "artifact", lang: "artifact", body: name, line: 0, endLine: 0 })
    : SHOW_ME_NAME.test(name)
      ? { path: `${SHOW_ME_PAGES}/${name}` }
      : { error: "not a show-me page" }
  if ("error" in resolved) {
    return err({ code: "bad_args", message: `"${name}" is not an artifact of this task` })
  }
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const path = join(found.data.task.dir, resolved.path)
  if (!(await ctx.fs.exists(path)))
    return err({ code: "no_task", message: `${resolved.path} does not exist` })
  return ok({ html: await ctx.fs.readFile(path) })
}
