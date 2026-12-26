// The lint of a component's `render`: its Tier 1 tree, the pointers into its example data and the
// Tier 2 view.
import { PLAN_MARKDOWN_FORMATS } from "../../src/factory-contracts.ts"
import { type Example, isRecord, type Lint, recordOf } from "./component-lint.ts"

const TIER1_PRIMITIVES = new Set([
  ...PLAN_MARKDOWN_FORMATS,
  "cards",
  "checklist",
  "diff",
  "metrics-strip",
  "diagram",
  "callout",
  "tabs",
])
const EXTERNAL_VIEW_URL =
  /<(?:script|iframe|embed|object)\b[^>]*\bsrc\s*=\s*["']?https?:|<link\b[^>]*\bhref\s*=\s*["']?https?:|@import\s+(?:url\s*\(\s*)?["']?https?:/i
const POINTER = /^(\/([^/~]|~[01])*)*$/
const MAX_VIEW_BYTES = 512 * 1024

function pointerValue(data: unknown, pointer: string): { found: boolean; value: unknown } {
  if (pointer === "") return { found: true, value: data }
  if (!pointer.startsWith("/")) return { found: false, value: undefined }
  let current: unknown = data
  for (const raw of pointer.slice(1).split("/")) {
    const token = raw.replace(/~1/g, "/").replace(/~0/g, "~")
    if (Array.isArray(current)) {
      const idx = Number(token)
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length)
        return { found: false, value: undefined }
      current = current[idx]
    } else if (isRecord(current) && Object.hasOwn(current, token)) {
      current = current[token]
    } else {
      return { found: false, value: undefined }
    }
  }
  return { found: true, value: current }
}

function lintNodePointers(node: Record<string, unknown>, loc: string, example: Example): string[] {
  const errors: string[] = []
  if (typeof node.from === "string") {
    if (!POINTER.test(node.from)) errors.push(`${loc}: invalid JSON pointer ${node.from}`)
    else if (example && !pointerValue(example.data, node.from).found)
      errors.push(`${loc}: pointer ${node.from} not found in example.json`)
  }
  if (typeof node.when === "string" && !POINTER.test(node.when)) {
    errors.push(`${loc}: invalid when JSON pointer ${node.when}`)
  }
  return errors
}

function lintRenderNode(node: unknown, loc: string, example: Example): string[] {
  if (!isRecord(node) || typeof node.as !== "string" || !TIER1_PRIMITIVES.has(node.as)) {
    return [`${loc}: invalid Tier 1 primitive`]
  }
  const errors = lintNodePointers(node, loc, example)
  if (node.as === "fold") {
    errors.push(...lintRenderTree(node.children, `${loc}.children`, example))
  } else if (node.as === "tabs" && Array.isArray(node.tabs)) {
    for (const [idx, tab] of node.tabs.entries()) {
      if (isRecord(tab))
        errors.push(...lintRenderTree(tab.children, `${loc}.tabs[${idx}].children`, example))
    }
  }
  return errors
}

function lintRenderTree(tree: unknown, where: string, example: Example): string[] {
  if (!Array.isArray(tree) || tree.length === 0) {
    return [`${where}: render tree must be a non-empty array`]
  }
  return tree.flatMap((node, idx) => lintRenderNode(node, `${where}[${idx}]`, example))
}

function lintView({ dir, byPath, errors }: Lint): void {
  const view = byPath.get(`${dir}/view.html`)
  if (view === undefined) {
    errors.push(`${dir}: Tier 2 component missing view.html`)
    return
  }
  if (Buffer.byteLength(view) > MAX_VIEW_BYTES)
    errors.push(`${dir}/view.html: exceeds ${MAX_VIEW_BYTES} byte limit`)
  if (EXTERNAL_VIEW_URL.test(view))
    errors.push(`${dir}/view.html: external http/https resource references are forbidden`)
}

export function lintManifestRender(
  lint: Lint,
  parsed: Record<string, unknown>,
  example: Example,
): void {
  const { dir, errors } = lint
  const render = recordOf(parsed.render)
  if (!render) return
  if (typeof recordOf(parsed.data)?.source !== "string") {
    errors.push(`${dir}/component.yaml: render requires data.source`)
  }
  if (render.tier === 1) {
    errors.push(...lintRenderTree(render.tree, `${dir}/component.yaml#render.tree`, example))
  } else if (render.tier === 2) {
    const where = `${dir}/component.yaml#render.fallback`
    errors.push(...lintRenderTree(render.fallback, where, example))
    lintView(lint)
  } else {
    errors.push(`${dir}/component.yaml: render.tier must be 1 or 2`)
  }
}
