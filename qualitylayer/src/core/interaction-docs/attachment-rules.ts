// What a comment may carry, shared by the server's check and the App's composer. No file system
// here, so the App's bundle can use it.

import { SHARE_PAGE_MAX_BYTES } from "../share/limits.ts"

export const MAX_ATTACHMENTS = 6
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
export const TEXT_EXTENSIONS = [".txt", ".md", ".log", ".json", ".csv", ".yaml", ".yml"] as const
export const HTML_PLAN_BYTES = 4 * 1024 * 1024
export const PLAN_ATTACHMENT = /\.(?:html|markdown)$/i
/** The name a plan someone shared travels under: a whole page with its designs, so it may be larger. */
export const SHARED_PLAN_FILE = "shared-plan.html"
/** How a start from it is asked for; what the person adds follows. */
export const SHARED_PLAN_ASK = "from the plan someone shared with me."
/** What one file may weigh on its way to the server. */
export const uploadLimit = (name: string, plan = false): number =>
  plan && name === SHARED_PLAN_FILE ? SHARE_PAGE_MAX_BYTES : MAX_ATTACHMENT_BYTES
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const
/** What the file picker offers; the server still checks every file's bytes. */
export const ATTACHMENT_ACCEPT = `${IMAGE_TYPES.join(",")},.pdf,${TEXT_EXTENSIONS.join(",")}`

const extension = (name: string) => {
  const dot = name.lastIndexOf(".")
  return dot <= 0 ? "" : name.slice(dot).toLowerCase()
}

function knownAttachment(file: { name: string; type: string }) {
  const ext = extension(file.name)
  return (
    (IMAGE_TYPES as readonly string[]).includes(file.type) ||
    ext === ".pdf" ||
    file.type === "application/pdf" ||
    (TEXT_EXTENSIONS as readonly string[]).includes(ext)
  )
}

type PickedFile = { name: string; size: number; type: string }
type PickOptions = { allowAnyType?: boolean; plan?: boolean }

function sizeProblem(file: PickedFile, options: PickOptions): string | null {
  const page = options.plan && file.name !== SHARED_PLAN_FILE && /\.html$/i.test(file.name)
  if (page && file.size > HTML_PLAN_BYTES)
    return "Choose an HTML plan of 4 MB or less, including fonts and pictures."
  if (!page && file.size > uploadLimit(file.name, options.plan))
    return `${file.name} is larger than 10 MB.`
  return file.size === 0 ? `${file.name} is empty.` : null
}

function typeProblem(file: PickedFile, options: PickOptions): string | null {
  if (options.allowAnyType || (options.plan && PLAN_ATTACHMENT.test(file.name))) return null
  return knownAttachment(file)
    ? null
    : `${file.name} is not an image, a PDF or a text file (${TEXT_EXTENSIONS.join(" ")}).`
}

/**
 * Why the composer cannot take these files, in a sentence for the person, or null. A first look by
 * name and size only; the server reads each file's bytes before it keeps it.
 */
export function pickProblem(
  files: readonly PickedFile[],
  options: PickOptions = {},
): string | null {
  if (files.length > MAX_ATTACHMENTS) return `Attach at most ${MAX_ATTACHMENTS} files to a comment.`
  for (const file of files) {
    const problem = sizeProblem(file, options) ?? typeProblem(file, options)
    if (problem !== null) return problem
  }
  return null
}

/** "84 KB", "2.4 MB". */
export const fileSize = (bytes: number): string =>
  bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`
