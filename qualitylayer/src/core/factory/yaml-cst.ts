// YAML 1.2 CST parser & comment/order/anchor-preserving editor built on `yaml`.
// Tracks exact 1-indexed line/column spans and verifies YAML 1.1 compatibility (`ql.yaml11`).
import { type Document, LineCounter, parseDocument, parse as parseYamlRaw, visit } from "yaml"
import type { FactoryDiagnostic } from "../../factory-contracts.ts"

export {
  appendYamlSeqAt,
  editYamlPreservingCst,
  ensureYamlMapPath,
  setYamlKeyAt,
} from "./yaml-edit.ts"
export { yamlPositionAt, yamlSpanAt } from "./yaml-position.ts"

export type ParsedYamlDocument = {
  value: unknown
  doc: Document.Parsed | null
  lineCounter: LineCounter
  lineOffset: number
}

function stableJson(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return ""
  }
}

/** 1-indexed line of the first plain key or value that a YAML 1.1 parser reads differently. */
function yaml11DivergentLine(doc: Document.Parsed, lineCounter: LineCounter): number | null {
  let found: number | null = null
  visit(doc, {
    Scalar(_key, node) {
      if (found !== null) return visit.BREAK
      if (node.type !== "PLAIN" || !node.range || typeof node.source !== "string") return
      const source = node.source
      let differs = false
      try {
        differs =
          stableJson(parseYamlRaw(source, { version: "1.1" })) !==
          stableJson(parseYamlRaw(source, { version: "1.2" }))
      } catch {
        differs = true
      }
      if (differs) {
        found = lineCounter.linePos(node.range[0]).line
        return visit.BREAK
      }
    },
  })
  return found
}

/**
 * Parses YAML 1.2 with `uniqueKeys: true` and `keepSourceTokens: true` (preserving CST).
 * Emits `ofs.yaml` on syntax/duplicate-key errors and `ql.yaml11` if a YAML 1.1 parser
 * would coerce bare `off`/`on`/`yes`/`no` differently.
 */
export function parseYamlCst(
  text: string,
  file: string,
  diagnostics: FactoryDiagnostic[],
  lineOffset = 0,
): ParsedYamlDocument {
  const lineCounter = new LineCounter()
  const doc = parseDocument(text, {
    version: "1.2",
    uniqueKeys: true,
    keepSourceTokens: true,
    lineCounter,
  })
  if (doc.errors.length > 0) {
    for (const error of doc.errors) {
      const pos = error.linePos?.[0]
      diagnostics.push({
        severity: "error",
        code: "ofs.yaml",
        message: String(error.message).split("\n")[0] ?? "YAML parse error",
        file,
        line: pos ? pos.line + lineOffset : lineOffset + 1,
        ...(pos ? { column: pos.col } : {}),
      })
    }
    return { value: null, doc: null, lineCounter, lineOffset }
  }
  const value = doc.toJS() ?? {}
  try {
    const older = parseYamlRaw(text, { version: "1.1", uniqueKeys: true }) ?? {}
    if (stableJson(older) !== stableJson(value)) {
      const line = yaml11DivergentLine(doc, lineCounter)
      diagnostics.push({
        severity: "error",
        code: "ql.yaml11",
        message: "a YAML 1.1 parser reads other values here (quote off, on, yes, no)",
        file,
        line: (line ?? 1) + lineOffset,
      })
    }
  } catch {
    diagnostics.push({
      severity: "error",
      code: "ql.yaml11",
      message: "a YAML 1.1 parser cannot read this file",
      file,
      line: lineOffset + 1,
    })
  }
  return { value, doc, lineCounter, lineOffset }
}

export type FrontmatterDocument = {
  frontmatter: Record<string, unknown> | null
  body: string
  parsed: ParsedYamlDocument | null
}

/** Splits `---` YAML frontmatter from Markdown body using the YAML 1.2 CST parser. */
export function splitFrontmatterCst(
  text: string,
  file: string,
  diagnostics: FactoryDiagnostic[],
  required: boolean,
): FrontmatterDocument {
  const lf = text.replace(/\r\n?/g, "\n")
  if (!lf.startsWith("---\n")) {
    if (required) {
      diagnostics.push({
        severity: "error",
        code: "ofs.frontmatter",
        message: "the file must begin with a --- fence",
        file,
        line: 1,
      })
    }
    return { frontmatter: null, body: lf, parsed: null }
  }
  const end = lf.indexOf("\n---\n", 3)
  const tail = end === -1 && lf.endsWith("\n---") ? lf.length - 4 : end
  if (tail === -1) {
    diagnostics.push({
      severity: "error",
      code: "ofs.frontmatter",
      message: "no closing --- fence",
      file,
      line: 1,
    })
    return { frontmatter: null, body: lf, parsed: null }
  }
  const yamlSlice = lf.slice(4, tail + 1)
  const parsed = parseYamlCst(yamlSlice, file, diagnostics, 1)
  const fm =
    parsed.value !== null && typeof parsed.value === "object" && !Array.isArray(parsed.value)
      ? (parsed.value as Record<string, unknown>)
      : null
  return { frontmatter: fm, body: lf.slice(tail + 5), parsed }
}
