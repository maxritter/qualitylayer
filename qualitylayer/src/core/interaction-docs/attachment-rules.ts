// What a comment may carry, shared by the server's check and the App's composer. No file system
// here, so the App's bundle can use it.

export const MAX_ATTACHMENTS = 6
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
export const TEXT_EXTENSIONS = [".txt", ".md", ".log", ".json", ".csv", ".yaml", ".yml"] as const
export const HTML_PLAN_BYTES = 4 * 1024 * 1024
export const PLAN_ATTACHMENT = /\.(?:html|markdown)$/i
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

/**
 * Why the composer cannot take these files, in a sentence for the person, or null. A first look by
 * name and size only; the server reads each file's bytes before it keeps it.
 */
export function pickProblem(
  files: readonly { name: string; size: number; type: string }[],
  options: { allowAnyType?: boolean; plan?: boolean } = {},
): string | null {
  if (files.length > MAX_ATTACHMENTS) return `Attach at most ${MAX_ATTACHMENTS} files to a comment.`
  for (const file of files) {
    const page = options.plan && /\.html$/i.test(file.name)
    if (file.size > (page ? HTML_PLAN_BYTES : MAX_ATTACHMENT_BYTES))
      return page
        ? "Choose an HTML plan of 4 MB or less, including fonts and pictures."
        : `${file.name} is larger than 10 MB.`
    if (file.size === 0) return `${file.name} is empty.`
    if (options.allowAnyType || (options.plan && PLAN_ATTACHMENT.test(file.name))) continue
    if (!knownAttachment(file))
      return `${file.name} is not an image, a PDF or a text file (${TEXT_EXTENSIONS.join(" ")}).`
  }
  return null
}

/** "84 KB", "2.4 MB". */
export const fileSize = (bytes: number): string =>
  bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`
