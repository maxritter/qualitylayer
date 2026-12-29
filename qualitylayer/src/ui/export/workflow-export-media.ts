import { marked } from "marked"
import { artifactMeta } from "../../core/artifact/format.ts"
import { parseArtifactReference } from "../../core/artifact/reference.ts"
import { evidenceName } from "../../core/docs/names.ts"
import type { Evidence } from "../api.ts"
import { artifactName } from "../reader/ArtifactFrame.tsx"
import type { PlainBlock } from "../reader/DocReader.tsx"
import type { ExportWriter } from "./ShareCard.tsx"

export type WorkflowContentInput = {
  body: string
  signal?: AbortSignal
  write: ExportWriter
  loadArtifact: (name: string) => Promise<string>
  loadEvidence?: (name: string) => Promise<Evidence>
}

export function checkCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError")
}

async function pictureData(source: string): Promise<string> {
  const image = new Image()
  image.src = source
  await image.decode()
  const invalidSize =
    !image.naturalWidth ||
    !image.naturalHeight ||
    image.naturalWidth * image.naturalHeight > 32_000_000
  if (invalidSize) throw new Error("A picture is too large to export.")
  const canvas = document.createElement("canvas")
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext("2d")
  if (!context) throw new Error("The picture could not be prepared.")
  context.drawImage(image, 0, 0)
  return canvas.toDataURL("image/png")
}

async function resolveImageData(
  image: { name: string; title: string },
  load: WorkflowContentInput["loadEvidence"],
  signal?: AbortSignal,
) {
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(image.name)) return image.name
  if (!load || /^(?:[a-z]+:|\/|\\)/i.test(image.name))
    throw new Error(`Save “${image.title}” in the task before exporting.`)
  const evidence = await load(evidenceName(image.name))
  checkCancelled(signal)
  if (
    evidence.kind !== "image" ||
    !evidence.base64 ||
    !/^image\/(?:png|jpeg|webp|gif)$/.test(evidence.type ?? "")
  ) {
    throw new Error(`Could not include “${image.title}”. Check the evidence file and try again.`)
  }
  return `data:${evidence.type};base64,${evidence.base64}`
}

export async function includePictures(
  body: string,
  load: WorkflowContentInput["loadEvidence"],
  signal?: AbortSignal,
) {
  const images: { raw: string; name: string; title: string }[] = []
  void marked.walkTokens(marked.lexer(body), (token) => {
    if (token.type === "image")
      images.push({ raw: token.raw, name: token.href, title: token.text || "Picture" })
  })
  let prepared = body
  for (const image of images) {
    checkCancelled(signal)
    const data = await resolveImageData(image, load, signal)
    const png = await pictureData(data)
    checkCancelled(signal)
    prepared = prepared.replace(image.raw, `![${image.title.replace(/[[\]\\]/g, "")}](${png})`)
  }
  return prepared
}

export async function artifactPictures(blocks: PlainBlock[], input: WorkflowContentInput) {
  const sources = new Map<string, string>()
  const pictures = new Map<string, string>()
  for (const block of blocks) {
    if (block.kind !== "artifact") continue
    checkCancelled(input.signal)
    const name = artifactName(block.path)
    if (pictures.has(name)) continue
    const reference =
      parseArtifactReference(block.path) ?? parseArtifactReference(`artifacts/${name}`)
    if (!reference) throw new Error("The design reference could not be read.")
    const html = sources.get(reference.file) ?? (await input.loadArtifact(name))
    checkCancelled(input.signal)
    sources.set(reference.file, html)
    const image = await input.write(
      {
        format: "png",
        title: "Design",
        name: "design",
        pages: [
          {
            title: "Design",
            html,
            width: artifactMeta(html).width ?? 1280,
            section: reference.section,
          },
        ],
      },
      input.signal,
    )
    checkCancelled(input.signal)
    if (image.type !== "image/png") throw new Error("The design could not be captured.")
    pictures.set(name, `data:image/png;base64,${image.base64}`)
  }
  return pictures
}

export function verifyFormattedImages(html: string) {
  const page = new DOMParser().parseFromString(html, "text/html")
  let pixels = 0
  for (const image of page.querySelectorAll("img")) {
    const encoded = /^data:image\/png;base64,([a-z0-9+/=]+)$/i.exec(image.src)?.[1]
    if (!encoded)
      throw new Error("A picture is not available offline. Save it in the task and try again.")
    const header = Uint8Array.from(atob(encoded).slice(0, 24), (char) => char.charCodeAt(0))
    if (header.length < 24) throw new Error("A picture could not be prepared.")
    const view = new DataView(header.buffer)
    pixels += view.getUint32(16) * view.getUint32(20)
    if (pixels > 64_000_000) throw new Error("The document's pictures exceed the pixel limit.")
  }
}
