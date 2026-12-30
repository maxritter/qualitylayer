import { marked, type Token, type Tokens } from "marked"
import { parseArtifactReference } from "../../core/artifact/reference.ts"
import { addedBlocks } from "../../core/docs/added.ts"
import { headingAnchors } from "../../core/docs/anchor.ts"
import { fenceHeaderName } from "../../core/docs/fence-header.ts"
import { passageText, passageWords } from "../../core/docs/passage.ts"
import {
  diffHtml,
  extractNamedLens,
  htmlOf,
  inlineOf,
  labelledLines,
  neutralise,
  quoteOf,
  sanitize,
  stripFrontmatter,
} from "./doc-markdown.ts"
import { listRows, type QaRow, qaRows, type Row } from "./folding.ts"

export type Block = (
  | {
      kind: "html"
      key: string
      html: string
      text: string
      heading?: string
      slug?: string | undefined
      level?: number
      table?: true
      rows?: Row[]
      ordered?: boolean
      qa?: QaRow[]
    }
  | {
      kind: "added"
      key: string
      html: string
      text: string
      stage: string
      reason: string
      anchor: string
      rows?: Row[]
    }
  | { kind: "mermaid"; key: string; source: string; text: string; lens?: string }
  | { kind: "wireframe"; key: string; source: string; name: string; text: string }
  | { kind: "panel"; key: string; source: string; name: string; text: string }
  | { kind: "artifact"; key: string; path: string; text: string }
  | { kind: "rows"; key: string; text: string; rows: Row[]; ordered: boolean }
  | { kind: "qa"; key: string; text: string; rows: QaRow[] }
) & {
  also?: string[]
  passage?: string
  fold?: string
}

/** What the document's own markdown yields: the kinds the glance pages fold are made from these. */
export type PlainBlock = Extract<
  Block,
  { kind: "html" | "added" | "mermaid" | "artifact" | "wireframe" | "panel" }
>

function addedBlockFor(
  token: Token,
  key: string,
  nextAnchor: () => number,
): PlainBlock | undefined {
  if (token.type !== "blockquote") return undefined
  const finding = addedBlocks(token.raw)[0]
  if (finding === undefined || !token.raw.trimStart().startsWith(finding.text.split("\n")[0] ?? ""))
    return undefined
  const inner = marked.lexer(
    finding.text
      .split("\n")
      .slice(1)
      .map((line) => line.replace(/^>\s?/, ""))
      .join("\n"),
  )
  neutralise(inner)
  const body = inner.filter((t) => t.type !== "space")
  const only = body.length === 1 && body[0]?.type === "list" ? (body[0] as Tokens.List) : null
  const rows = only?.ordered === true ? listRows(only, htmlOf, inlineOf) : null
  return {
    kind: "added",
    key,
    html: htmlOf(inner),
    text: quoteOf(token.raw),
    stage: finding.stage,
    reason: finding.reason,
    anchor: `added-${nextAnchor()}`,
    ...(rows !== null ? { rows } : {}),
  }
}

function htmlCommentBlockFor(
  token: Token,
  key: string,
  allowArtifacts: boolean,
): { matched: true; block?: PlainBlock } | { matched: false } {
  if (token.type !== "html") return { matched: false }
  const trimmed = token.raw.trim()
  const artifact = allowArtifacts ? /^<!--\s*ql:artifact\s+(\S+)\s*-->/.exec(trimmed) : null
  const ref = artifact?.[1] === undefined ? null : parseArtifactReference(artifact[1])
  if (ref !== null) {
    return {
      matched: true,
      block: {
        kind: "artifact",
        key,
        path: ref.file + (ref.section ? `#${ref.section}` : ""),
        text: quoteOf(token.raw),
      },
    }
  }
  const comment = trimmed.match(/^<!--([\s\S]*?)-->$/)
  if (comment === null) return { matched: false }
  if (!/^fill:/.test((comment[1] ?? "").trim())) return { matched: true }
  return {
    matched: true,
    block: {
      kind: "html",
      key,
      html: `<p class="fill-pending">Being written</p>`,
      text: quoteOf(token.raw),
    },
  }
}

function codeBlockFor(
  token: Tokens.Code,
  key: string,
  index: number,
  lens: string | undefined,
): PlainBlock | undefined {
  const lang = token.lang?.trim().split(/\s+/)[0]?.toLowerCase()
  if (lang === "wireframe" || lang === "panel") {
    const name = fenceHeaderName(token.text) ?? `${lang}:${index}`
    return { kind: lang, key, source: token.text, name, text: `${lang} ${name}` }
  }
  if (lang === "mermaid") {
    return {
      kind: "mermaid",
      key,
      source: token.text,
      text: quoteOf(token.raw),
      ...(lens !== undefined ? { lens } : {}),
    }
  }
  if (lang === "artifact") {
    const path = token.text.trim()
    return { kind: "artifact", key, path, text: `\`\`\`artifact ${path}` }
  }
  if (lang === "diff") {
    return { kind: "html", key, html: sanitize(diffHtml(token.text)), text: quoteOf(token.raw) }
  }
  return undefined
}

function genericHtmlBlockFor(token: Token, key: string, slug: string | undefined): PlainBlock {
  const rows = token.type === "list" ? listRows(token as Tokens.List, htmlOf, inlineOf) : null
  const qa = token.type === "table" ? qaRows(token as Tokens.Table, inlineOf) : null
  return {
    kind: "html",
    key,
    html: htmlOf([token]),
    text: quoteOf(token.raw),
    ...(token.type === "heading" ? { heading: token.text, level: token.depth, slug } : {}),
    ...(token.type === "table" ? { table: true as const } : {}),
    ...(token.type === "paragraph" ? { paragraph: true as const } : {}),
    ...(rows !== null ? { rows, ordered: token.type === "list" && token.ordered } : {}),
    ...(qa !== null ? { qa } : {}),
  }
}

/** Split a document into commentable blocks; agent-written markdown is sanitised before it is rendered. */
export function toBlocks(markdown: string, options: { artifacts?: boolean } = {}): PlainBlock[] {
  const blocks: PlainBlock[] = []
  const tokens = marked.lexer(stripFrontmatter(markdown))
  const anchors = headingAnchors(tokens)
  labelledLines(tokens)
  neutralise(tokens)
  let added = 0
  let lens: string | undefined
  for (const [index, token] of tokens.entries()) {
    if (token.type === "space") continue
    lens = extractNamedLens(token, lens)
    const key = `${index}-${token.type}`
    const addedBlock = addedBlockFor(token, key, () => ++added)
    if (addedBlock !== undefined) {
      blocks.push(addedBlock)
      continue
    }
    const commentResult = htmlCommentBlockFor(token, key, options.artifacts === true)
    if (commentResult.matched) {
      if (commentResult.block !== undefined) blocks.push(commentResult.block)
      continue
    }
    const codeBlock =
      token.type === "code" ? codeBlockFor(token as Tokens.Code, key, index, lens) : undefined
    blocks.push(codeBlock ?? genericHtmlBlockFor(token, key, anchors.get(token)))
  }
  return blocks.map((block) => {
    const token = tokens[Number(block.key.split("-")[0])]
    return token === undefined
      ? block
      : { ...block, passage: passageText(passageWords([token])).trim() }
  })
}
