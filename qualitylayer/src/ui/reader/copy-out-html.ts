import { marked } from "marked"
import { evidenceName } from "../../core/docs/names.ts"
import { artifactName } from "./ArtifactFrame.tsx"
import { mockupLine } from "./copy-out.ts"
import type { PlainBlock } from "./DocReader.tsx"
import { escapeHtml } from "./html-escape.ts"
import type { Renderer } from "./MermaidBlock.tsx"

/** Resolve local pictures through the task's existing read capability; copy never publishes them. */
export async function copyPictureBody(
  body: string,
  load: (name: string) => Promise<{ kind: string; type?: string; base64?: string }>,
): Promise<string> {
  const images: { raw: string; name: string; title: string }[] = []
  void marked.walkTokens(marked.lexer(body), (token) => {
    if (token.type === "image" && !/^(https?:|data:)/i.test(token.href))
      images.push({ raw: token.raw, name: token.href, title: token.text || "Picture" })
  })
  let result = body
  for (const image of images) {
    let replacement = `Picture: ${image.title} (not included in this copy)`
    try {
      const found = await load(evidenceName(image.name))
      if (
        found.kind === "image" &&
        /^image\/(?:png|jpeg|webp|gif)$/.test(found.type ?? "") &&
        found.base64 &&
        /^[A-Za-z0-9+/=]+$/.test(found.base64)
      )
        replacement = `![${image.title.replace(/[\\[\]]/g, "\\$&")}](data:${found.type};base64,${found.base64})`
    } catch {
      /* The copied document names the omitted picture. */
    }
    result = result.replace(image.raw, replacement)
  }
  return result
}

/** What draws the pictures: a canvas, which a test DOM does not have. Each returns a PNG data URI. */
export type Rasterise = {
  diagram(svg: string): Promise<string>
  mockup(html: string): Promise<string>
}

export type Formatted = {
  html: string
  /** What went as an image, and the mockups that went as their line instead. */
  diagrams: number
  mockups: number
  lines: number
}

type Host = {
  artifactPicture?: (path: string) => Promise<string>
  theme: string
  renderMermaid: Renderer
  loadArtifact: (name: string) => Promise<string>
  rasterise: Rasterise
}

type Piece = { html: string; made?: "diagram" | "mockup" | "line" }

async function mermaidPiece(
  block: Extract<PlainBlock, { kind: "mermaid" }>,
  host: Host,
): Promise<Piece> {
  try {
    // A document leaves the App drawn light, whatever the App's theme: it lands on a white page.
    const svg = await host.renderMermaid(`copy-${block.key}`, block.source, "light")
    const png = await host.rasterise.diagram(svg)
    return {
      html: `<p><img src="${png}" alt="Diagram" data-export-block="${escapeHtml(block.key)}" data-export-scale="2"></p>`,
      made: "diagram",
    }
  } catch {
    return { html: `<pre><code>${escapeHtml(block.source)}</code></pre>` }
  }
}

async function artifactPiece(
  block: Extract<PlainBlock, { kind: "artifact" }>,
  host: Host,
): Promise<Piece> {
  const name = artifactName(block.path)
  try {
    const png = host.artifactPicture
      ? await host.artifactPicture(block.path)
      : await host.rasterise.mockup(await host.loadArtifact(name))
    return {
      html: `<p><img src="${png}" alt="Mockup: ${escapeHtml(name)}" data-export-block="${escapeHtml(block.key)}"></p>`,
      made: "mockup",
    }
  } catch {
    return { html: `<p>${escapeHtml(mockupLine(name))}</p>`, made: "line" }
  }
}

async function piece(block: PlainBlock, host: Host): Promise<Piece> {
  if (block.kind === "mermaid") return mermaidPiece(block, host)
  if (block.kind === "artifact") return artifactPiece(block, host)
  if (block.kind === "added") {
    const why = block.reason !== "" ? `: ${escapeHtml(block.reason)}` : ""
    const head = `<p><b>Added in ${escapeHtml(block.stage)}${why}</b></p>`
    return { html: `<blockquote>${head}${block.html}</blockquote>` }
  }
  if (block.kind === "wireframe" || block.kind === "panel")
    return { html: `<pre><code>${escapeHtml(`${block.kind}\n${block.source}`)}</code></pre>` }
  return { html: block.html }
}

/** The document as HTML, its pictures drawn at the same time. */
export async function toFormatted(blocks: PlainBlock[], host: Host): Promise<Formatted> {
  const pieces: Piece[] = []
  for (const block of blocks) pieces.push(await piece(block, host))
  const count = (made: Piece["made"]) => pieces.filter((p) => p.made === made).length
  return {
    html: pieces.map((p) => p.html).join("\n"),
    diagrams: count("diagram"),
    mockups: count("mockup"),
    lines: count("line"),
  }
}
