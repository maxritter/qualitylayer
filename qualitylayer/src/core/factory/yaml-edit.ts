// Edits YAML documents in place: comments, key order and anchors stay as the author wrote them.
import { type Document, isMap, isSeq, parseDocument, YAMLMap, YAMLSeq } from "yaml"

/**
 * Edits a YAML document through its CST/AST preserving existing comments, key order, and anchors.
 * Returns the updated YAML text ending with a single LF newline.
 */
export function editYamlPreservingCst(text: string, mutate: (doc: Document) => void): string {
  const doc: Document = parseDocument(text, {
    version: "1.2",
    uniqueKeys: true,
    keepSourceTokens: true,
  })
  if (doc.errors.length > 0) {
    throw new Error(`Cannot edit invalid YAML: ${doc.errors[0]?.message ?? "parse error"}`)
  }
  mutate(doc)
  const rendered = doc.toString({ lineWidth: 120 })
  return rendered.endsWith("\n") ? rendered : `${rendered}\n`
}

/** Ensures a nested mapping path exists on a YAML `Document` without disturbing existing keys. */
export function ensureYamlMapPath(doc: Document, path: readonly string[]): YAMLMap {
  if (!doc.contents || !isMap(doc.contents)) {
    doc.contents = new YAMLMap()
  }
  let current: YAMLMap = doc.contents as YAMLMap
  for (const key of path) {
    const existing = current.get(key, true)
    if (isMap(existing)) {
      current = existing
    } else {
      const created = new YAMLMap()
      current.set(key, created)
      current = created
    }
  }
  return current
}

/** Appends an item to a YAML sequence at `path` (creating intermediate maps/seq if absent). */
export function appendYamlSeqAt(
  doc: Document,
  parentPath: readonly string[],
  seqKey: string,
  item: unknown,
): void {
  const parent = ensureYamlMapPath(doc, parentPath)
  const existing = parent.get(seqKey, true)
  const seq = isSeq(existing) ? existing : new YAMLSeq()
  if (!isSeq(existing)) parent.set(seqKey, seq)
  seq.add(doc.createNode(item))
}

/** Sets a key on a YAML mapping at `parentPath`, preserving sibling order and comments. */
export function setYamlKeyAt(
  doc: Document,
  parentPath: readonly string[],
  key: string,
  value: unknown,
): void {
  const parent = ensureYamlMapPath(doc, parentPath)
  parent.set(key, doc.createNode(value))
}
