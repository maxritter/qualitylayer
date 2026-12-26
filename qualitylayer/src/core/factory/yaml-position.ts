// Where a path of a YAML document stands in its file, as 1-indexed lines and columns.
import { isMap, isNode, isPair, isScalar, isSeq, type Pair, type YAMLMap } from "yaml"
import type { SourceSpan } from "../../factory-contracts.ts"
import type { ParsedYamlDocument } from "./yaml-cst.ts"

/** Decodes an RFC 6901 JSON Pointer (e.g. `/blueprint/stages/plan`) into path segments. */
export function decodeJsonPointer(pointer: string): string[] {
  if (!pointer || pointer === "/") return []
  const trimmed = pointer.startsWith("/") ? pointer.slice(1) : pointer
  return trimmed.split("/").map((seg) => seg.replace(/~1/g, "/").replace(/~0/g, "~"))
}

type YamlStep = { matched: boolean; next: unknown; anchor?: unknown }

const NO_MATCH: YamlStep = { matched: false, next: undefined }

const pairAt = (map: YAMLMap, seg: string | number) =>
  map.items.find(
    (item) => isPair(item) && isScalar(item.key) && String(item.key.value) === String(seg),
  )

/** The node whose place stands for the pair: a scalar value at the end of the path, else the key. */
function anchorOfPair(pair: Pair, isLast: boolean): unknown {
  if (isLast && isScalar(pair.value) && pair.value.range) return pair.value
  return isNode(pair.key) && pair.key.range ? pair.key : pair.value
}

function seqIndexOf(seg: string | number): number {
  if (typeof seg === "number") return seg
  return /^\d+$/.test(seg) ? Number(seg) : -1
}

function stepYamlNode(current: unknown, seg: string | number, isLast: boolean): YamlStep {
  if (isMap(current)) {
    const pair = pairAt(current, seg)
    if (!pair) return NO_MATCH
    return { matched: true, next: pair.value, anchor: anchorOfPair(pair, isLast) }
  }
  if (!isSeq(current)) return NO_MATCH
  const idx = seqIndexOf(seg)
  if (idx < 0 || idx >= current.items.length) return NO_MATCH
  const item = current.items[idx]
  return { matched: true, next: item, anchor: isNode(item) && item.range ? item : undefined }
}

/**
 * Resolves the 1-indexed line and column of a path inside a parsed YAML CST document.
 * By default (`strict: false`), falls back to the deepest matched ancestor node so missing
 * required properties still point directly at their enclosing block instead of line 1.
 */
export function yamlPositionAt(
  parsed: ParsedYamlDocument | null | undefined,
  pathSegments: readonly (string | number)[],
  options?: { strict?: boolean },
): { line: number; column?: number } | undefined {
  if (!parsed?.doc) return undefined
  let current: unknown = parsed.doc.contents
  let bestNode: unknown = isNode(current) ? current : undefined

  for (let i = 0; i < pathSegments.length; i++) {
    const seg = pathSegments[i]
    if (seg === undefined) continue
    const step = stepYamlNode(current, seg, i === pathSegments.length - 1)
    if (!step.matched) {
      if (options?.strict) return undefined
      break
    }
    if (step.anchor !== undefined) bestNode = step.anchor
    current = step.next
  }

  if (!isNode(bestNode) || !bestNode.range) return undefined
  const pos = parsed.lineCounter.linePos(bestNode.range[0])
  return {
    line: pos.line + parsed.lineOffset,
    column: pos.col,
  }
}

/** Resolves the exact 1-indexed SourceSpan of a JSON-pointer-like path inside a parsed YAML doc. */
export function yamlSpanAt(
  parsed: ParsedYamlDocument | null,
  pathSegments: readonly (string | number)[],
  file: string,
): SourceSpan | undefined {
  if (!parsed?.doc) return undefined
  let current: unknown = parsed.doc.contents
  for (const seg of pathSegments) {
    if (isMap(current)) {
      const pair = pairAt(current, seg)
      if (!pair) return undefined
      current = pair.value
    } else if (isSeq(current) && typeof seg === "number") {
      current = current.items[seg]
    } else {
      return undefined
    }
  }
  if (!isNode(current) || !current.range) return undefined
  const [startOffset, endOffset] = current.range
  const start = parsed.lineCounter.linePos(startOffset)
  const end = parsed.lineCounter.linePos(Math.max(startOffset, endOffset - 1))
  return {
    file,
    startLine: start.line + parsed.lineOffset,
    endLine: end.line + parsed.lineOffset,
  }
}
