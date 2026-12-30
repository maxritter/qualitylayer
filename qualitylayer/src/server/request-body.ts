// Bounded request bodies for the local routes that take files or JSON: the stream is counted before
// any text or multipart decoding, so a dishonest Content-Length cannot make the server read more.

import {
  type Incoming,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
} from "../core/interaction-docs/attachments.ts"
import { SHARE_PAGE_MAX_BYTES } from "../core/share/limits.ts"

export class ArtifactBodyError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

/** Actual stream bytes are bounded before text or multipart decoding, including dishonest lengths. */
export async function readArtifactBody(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const declared = Number(request.headers.get("content-length") ?? 0)
  if (!Number.isFinite(declared) || declared < 0 || declared > maxBytes) {
    await request.body?.cancel().catch(() => {})
    throw new ArtifactBodyError("The artifact request is too large.", 413)
  }
  const reader = request.body?.getReader()
  if (!reader) return new Uint8Array()
  let size = 0
  const chunks: Uint8Array[] = []
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new ArtifactBodyError("The artifact request is too large.", 413)
      }
      chunks.push(chunk.value)
    }
  } finally {
    reader.releaseLock()
  }
  return new Uint8Array(Buffer.concat(chunks, size))
}

/** The largest body with files: as many attachments as a message takes, and its words. */
const UPLOAD_BYTES = MAX_ATTACHMENTS * MAX_ATTACHMENT_BYTES + 128 * 1024
/** An export sends its pages with their pictures in the text. */
export const EXPORT_BYTES = 28 * 1024 * 1024
/** Any other body is text: a whole factory or a long document fits many times over. */
const TEXT_BYTES = 8 * 1024 * 1024
/** The routes whose one body is a page or its pictures. */
const LARGE_BODIES = new Map([
  ["/api/export", EXPORT_BYTES],
  ["/api/export/check", EXPORT_BYTES],
  ["/api/shared/preview", SHARE_PAGE_MAX_BYTES],
])

/**
 * The request with its body read up to the limit of its kind, or the refusal. Every route of the
 * server gets its request through here, so one that reads the body whole cannot be made to read
 * more; routes that take less check that themselves.
 */
export async function withinBodyLimit(request: Request, path: string): Promise<Request | Response> {
  if (request.body === null) return request
  const upload = request.headers.get("content-type")?.startsWith("multipart/form-data") === true
  const most = upload ? UPLOAD_BYTES : (LARGE_BODIES.get(path) ?? TEXT_BYTES)
  try {
    const body = await readArtifactBody(request, most)
    const { method, headers, signal } = request
    return new Request(request.url, { method, headers, signal, body })
  } catch (cause) {
    if (!(cause instanceof ArtifactBodyError)) throw cause
    return Response.json(
      { ok: false, error: { code: "too_large", message: "This is too large to send to the App." } },
      { status: cause.status, headers: { "cache-control": "no-store" } },
    )
  }
}

export async function readArtifactInput(
  request: Request,
  field: "comment" | "action",
  textLimit = 24000,
) {
  const multipart = request.headers.get("content-type")?.startsWith("multipart/form-data")
  const bytes = await readArtifactBody(
    request,
    multipart ? MAX_ATTACHMENT_BYTES * MAX_ATTACHMENTS + textLimit : textLimit * 4,
  )
  const files: Incoming[] = []
  let text: string
  if (multipart) {
    const form = await new Response(bytes, {
      headers: { "content-type": request.headers.get("content-type") ?? "" },
    }).formData()
    if (
      [...form.keys()].some((key) => key !== field && key !== "file") ||
      typeof form.get(field) !== "string"
    )
      throw new ArtifactBodyError(`Expected ${field} and optional attached files.`)
    text = String(form.get(field))
    const attached = form.getAll("file")
    if (attached.length > MAX_ATTACHMENTS)
      throw new ArtifactBodyError(`Attach at most ${MAX_ATTACHMENTS} files.`)
    for (const file of attached) {
      if (typeof file === "string" || file.size > MAX_ATTACHMENT_BYTES)
        throw new ArtifactBodyError("Each attachment must be a file of at most 10 MB.")
      files.push({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })
    }
  } else text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  if (text.length > textLimit) throw new ArtifactBodyError("The artifact request is too long.")
  const body = JSON.parse(text) as unknown
  if (!body || typeof body !== "object" || Array.isArray(body))
    throw new ArtifactBodyError("Expected an artifact request object.")
  return { body: body as Record<string, unknown>, files }
}
