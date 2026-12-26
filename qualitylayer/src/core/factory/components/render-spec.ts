// A component's `render:`: its Tier 1 RenderNode tree, or its Tier 2 view.html with a static fallback.
import {
  COMPONENT_BRIDGE_LIMITS,
  type ComponentDescriptor,
  type ComponentIntentName,
  type ComponentRenderSpec,
  type FactoryDiagnostic,
  type RenderNode,
  type Tier1Primitive,
} from "../../../factory-contracts.ts"
import { resolveJsonPointer } from "../json-pointer.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import { type RawTreeFile, sha256Text } from "./digest.ts"
import { fileProblem, type ManifestSource, manifestProblem } from "./manifest-source.ts"

const EXTERNAL_VIEW_URL =
  /<(?:script|iframe|embed|object)\b[^>]*\bsrc\s*=\s*["']?https?:|<link\b[^>]*\bhref\s*=\s*["']?https?:|@import\s+(?:url\s*\(\s*)?["']?https?:/i

export function collectPrimitives(
  tree: readonly RenderNode[],
  out = new Set<Tier1Primitive>(),
): Tier1Primitive[] {
  for (const node of tree) {
    out.add(node.as)
    if (node.as === "fold") collectPrimitives(node.children, out)
    else if (node.as === "tabs") {
      for (const tab of node.tabs) collectPrimitives(tab.children, out)
    }
  }
  return [...out]
}

/** Reports each render pointer that the component's own example does not answer. */
function checkRenderPointers(
  tree: readonly RenderNode[],
  example: unknown,
  diagnostics: FactoryDiagnostic[],
): void {
  for (const node of tree) {
    if ("from" in node && typeof node.from === "string") {
      if (!resolveJsonPointer(example, node.from).found) {
        diagnostics.push(
          fileProblem(
            "component.yaml",
            "ql.component.pointer-missing",
            `Render pointer "${node.from}" does not resolve in example.json`,
          ),
        )
      }
    }
    if (node.as === "fold") checkRenderPointers(node.children, example, diagnostics)
    else if (node.as === "tabs") {
      for (const tab of node.tabs) checkRenderPointers(tab.children, example, diagnostics)
    }
  }
}

type ParsedRender = {
  spec: ComponentRenderSpec
  summary: NonNullable<ComponentDescriptor["render"]>
}

/** The view must be there, within its size limit, and load nothing from the network. */
function viewProblems(viewFile: RawTreeFile | undefined): FactoryDiagnostic[] {
  if (!viewFile) {
    return [
      fileProblem("view.html", "ql.component.view-missing", "Tier 2 component requires view.html"),
    ]
  }
  const problems: FactoryDiagnostic[] = []
  if (Buffer.byteLength(viewFile.content, "utf8") > COMPONENT_BRIDGE_LIMITS.viewBytes) {
    problems.push(
      fileProblem(
        "view.html",
        "ql.component.view-too-large",
        `view.html exceeds ${COMPONENT_BRIDGE_LIMITS.viewBytes} byte limit`,
      ),
    )
  }
  if (EXTERNAL_VIEW_URL.test(viewFile.content)) {
    problems.push(
      fileProblem(
        "view.html",
        "ql.component.view-external-url",
        "view.html must be self-contained with zero external http/https resource URLs",
      ),
    )
  }
  return problems
}

function readViewHeight(source: ManifestSource, raw: unknown): { initial: number; max: number } {
  const height = recordOrEmpty(raw)
  const initial = typeof height.initial === "number" ? height.initial : 280
  const max = typeof height.max === "number" ? height.max : 2400
  if (max < initial) {
    source.diagnostics.push(
      manifestProblem(source, {
        at: ["render", "height", "max"],
        code: "ql.component.view-height",
        message: "render.height.max must be greater than or equal to render.height.initial",
        hint: `Increase render.height.max to at least ${initial}.`,
      }),
    )
  }
  return { initial, max }
}

function parseTier1Render(tree: RenderNode[]): ParsedRender {
  return {
    spec: { tier: 1, tree },
    summary: { tier: 1, primitives: collectPrimitives(tree), intents: [] },
  }
}

function parseTier2Render(
  source: ManifestSource,
  render: Record<string, unknown>,
  fallback: RenderNode[],
): ParsedRender {
  const viewFile = source.rawFiles["view.html"]
  source.diagnostics.push(...viewProblems(viewFile))
  const height = readViewHeight(source, render.height)
  const intents = Array.isArray(render.intents) ? (render.intents as ComponentIntentName[]) : []
  return {
    spec: {
      tier: 2,
      fallback,
      height,
      intents,
      viewDigest: viewFile ? sha256Text(viewFile.content) : "",
    },
    summary: { tier: 2, primitives: collectPrimitives(fallback), intents },
  }
}

/** Builds the render spec and validates the Tier 1/2 rules; null when nothing is drawn. */
export function parseComponentRender(
  source: ManifestSource,
  example: unknown | null,
): ParsedRender | null {
  const { render } = source.manifest
  if (!isRecord(render)) return null
  const checkedAgainstExample = (tree: RenderNode[], parsed: ParsedRender): ParsedRender => {
    if (example !== null) checkRenderPointers(tree, example, source.diagnostics)
    return parsed
  }
  if (render.tier === 1 && Array.isArray(render.tree)) {
    const tree = render.tree as RenderNode[]
    return checkedAgainstExample(tree, parseTier1Render(tree))
  }
  if (render.tier === 2 && Array.isArray(render.fallback)) {
    const fallback = render.fallback as RenderNode[]
    return checkedAgainstExample(fallback, parseTier2Render(source, render, fallback))
  }
  return null
}
