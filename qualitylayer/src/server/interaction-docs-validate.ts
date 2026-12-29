import { join } from "node:path"
import { documentHeadings, headingSlug } from "../core/docs/anchor.ts"
import { STEPS as docStepNames, folderDoc } from "../core/docs/names.ts"
import {
  type Incoming,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
} from "../core/interaction-docs/attachments.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { documentsFs, publicationReadRefusal } from "../publication-fs.ts"
import { type DocumentReadFailure, failDocs } from "./interaction-docs-read.ts"

export type DocumentReadContext = { doc: string; artifact: boolean; thread: unknown }

export function documentReadFailure(
  cause: unknown,
  context: DocumentReadContext | null,
): DocumentReadFailure | undefined {
  if (context === null) return undefined
  const refused = publicationReadRefusal(cause)
  if (refused === null) return undefined
  const { doc, artifact, thread } = context
  return {
    kind: "document_read_refused",
    reason: refused.reason,
    commentSaved: false,
    ...(!artifact && doc !== "final" && thread === undefined
      ? {
          recovery: {
            kind: "new_general_comment" as const,
            doc,
            clear: ["quote", "before", "after", "section", "item", "pin", "thread"],
            requiresExplicitSend: true as const,
          },
        }
      : {}),
  }
}

export type ParsedDocsInput =
  | { ok: true; body: Record<string, unknown>; files: Incoming[] }
  | { ok: false; response: Response }

async function parseMultipartComment(
  request: Request,
): Promise<{ ok: true; text: string; files: Incoming[] } | { ok: false; response: Response }> {
  const form = await request.formData()
  const part = form.get("comment")
  if (typeof part !== "string")
    return { ok: false, response: failDocs("The comment part is missing.") }
  const parts = form.getAll("file")
  if (parts.length > MAX_ATTACHMENTS)
    return {
      ok: false,
      response: failDocs(`Attach at most ${MAX_ATTACHMENTS} files to a comment.`),
    }
  const files: Incoming[] = []
  for (const file of parts) {
    if (typeof file === "string")
      return { ok: false, response: failDocs("Each attachment must be a file.") }
    if (file.size > MAX_ATTACHMENT_BYTES)
      return { ok: false, response: failDocs(`${file.name} is larger than 10 MB.`) }
    files.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })
  }
  return { ok: true, text: part, files }
}

export async function parseDocsPostInput(
  action: string,
  request: Request,
): Promise<ParsedDocsInput> {
  let files: Incoming[] = []
  let text: string
  if (
    action === "thread" &&
    request.headers.get("content-type")?.startsWith("multipart/form-data")
  ) {
    const multipart = await parseMultipartComment(request)
    if (!multipart.ok) return multipart
    text = multipart.text
    files = multipart.files
  } else {
    text = await request.text()
  }
  if (text.length > 24000) return { ok: false, response: failDocs("The comment is too long.") }
  const body = JSON.parse(text) as Record<string, unknown>
  if (body === null || typeof body !== "object" || Array.isArray(body))
    return { ok: false, response: failDocs("Expected a comment object.") }
  return { ok: true, body, files }
}

export function validateThreadContextFields(body: Record<string, unknown>): Response | null {
  if (body.for !== undefined && body.for !== "agent" && body.for !== "person")
    return failDocs("Unknown comment recipient.")
  for (const context of [body.before, body.after]) {
    if (
      context !== undefined &&
      (typeof context !== "string" || context.length > 48 || /\p{Cc}/u.test(context))
    )
      return failDocs("Passage context must be at most 48 characters without controls.")
  }
  const section = body.section
  if (section !== undefined) {
    if (typeof section !== "string") return failDocs("Invalid document section.")
    const base = section.replace(/~[1-9]\d*$/, "")
    if (!base || base.length > 80 || headingSlug(base) !== base)
      return failDocs("Invalid document section.")
  }
  return null
}

export function validateThreadCoreFields(body: Record<string, unknown>): Response | null {
  const { doc, quote, remark, item, thread, pin } = body
  const validCore =
    typeof doc === "string" &&
    typeof quote === "string" &&
    typeof remark === "string" &&
    remark.trim() !== ""
  if (!validCore || (remark as string).length > 10000 || (quote as string).length > 2000)
    return failDocs("Expected doc, quote and a comment of at most 10000 characters.")
  if (item !== undefined && (typeof item !== "string" || item.length > 200))
    return failDocs("Invalid item.")
  if (thread !== undefined && (typeof thread !== "string" || thread.length > 200))
    return failDocs("Invalid thread.")
  if (pin !== undefined && (typeof pin !== "string" || pin.length > 1000))
    return failDocs("Invalid diagram pin.")
  return null
}

function documentHasSection(markdown: string, section: string): boolean {
  return documentHeadings(markdown).some((each) => each.slug === section)
}

export async function verifyTargetDocument(
  ctx: Ctx,
  task: Task,
  doc: string,
  artifact: boolean,
  section: unknown,
): Promise<Response | null> {
  if (!artifact) {
    return doc !== "final" && !docStepNames.some((role) => folderDoc(role) === doc)
      ? failDocs("This is not a document of this task.")
      : null
  }
  const fs = documentsFs(ctx, task)
  if (!(await fs.exists(join(task.dir, doc)))) return failDocs("This artifact no longer exists.")
  // A phase note is the person's input; commentPlaces independently locates its supplied quote.
  if (
    typeof section === "string" &&
    !documentHasSection(await fs.readFile(join(task.dir, doc)), section)
  )
    return failDocs("This section is not in the document. Select the passage again.")
  return null
}
