// Component data projection (`ql-data` fenced JSON block, `data/<stage>.json`, or native Markdown)
// with strict document-first degradation and zero personal memory / secret leakage.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentDataSource,
  ComponentRef,
  ComponentRenderSpec,
  ComponentSectionView,
  FactoryDiagnostic,
} from "../../factory-contracts.ts"
import { renderFallbackMarkdown } from "../factory/component-render.ts"
import type { ComponentEnginePort } from "../factory/ports.ts"
import { resolveContainedPath } from "./paths.ts"
import { extractQlDataFences } from "./ql-data-fences.ts"

export { extractQlDataFences } from "./ql-data-fences.ts"

const MAX_DATA_FILE_BYTES = 192 * 1024

/** Read `.qualitylayer/tasks/<slug>/data/<stage>.json` safely within the checkout boundary. */
export async function readStageDataFile(
  ctx: Ctx,
  repoRoot: string,
  taskSlug: string,
  stageId: string,
): Promise<string | null> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(taskSlug)) return null
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(stageId)) return null
  const rel = join(".qualitylayer", "tasks", taskSlug, "data", `${stageId}.json`)
  try {
    const abs = resolveContainedPath(repoRoot, rel)
    const size = (await ctx.fs.stat?.(abs))?.size ?? 0
    if (size > MAX_DATA_FILE_BYTES) return null
    return await ctx.fs.readFile(abs)
  } catch {
    return null
  }
}

type SectionInput = {
  component: ComponentRef
  componentDigest: string
  title: string
  render: ComponentRenderSpec
  source: ComponentDataSource
  markdown: string
  fileContent?: string | null
  explicitData?: unknown
  readOnly?: boolean
}

type SectionData = {
  data: unknown | null
  fallbackMarkdown: string
  diagnostics: FactoryDiagnostic[]
}

/** Data handed over as it is; the Markdown is drawn from it when that gives any. */
function explicitSectionData(input: SectionInput): SectionData {
  const tree = input.render.tier === 1 ? input.render.tree : input.render.fallback
  const generated = renderFallbackMarkdown(tree, input.explicitData)
  const fallbackMarkdown = generated.trim().length > 0 ? generated : input.markdown
  return { data: input.explicitData, fallbackMarkdown, diagnostics: [] }
}

/** The data as the component engine reads it; null when it cannot. */
function engineSectionData(
  input: SectionInput,
  port: Pick<ComponentEnginePort, "resolveSectionData">,
): SectionData | null {
  try {
    const res = port.resolveSectionData({
      render: input.render,
      source: input.source,
      markdown: input.markdown,
      file: input.fileContent ?? null,
    })
    return {
      data: res.data,
      fallbackMarkdown: res.fallbackMarkdown || input.markdown,
      diagnostics: [...res.diagnostics],
    }
  } catch {
    // Fall back to direct fence/file parsing.
    return null
  }
}

function fenceData(input: SectionInput): Pick<SectionData, "data" | "diagnostics"> {
  const hit = extractQlDataFences(input.markdown).get(input.component)
  if (!hit?.error) return { data: hit?.data ?? null, diagnostics: [] }
  const file = `${input.component}:ql-data`
  return {
    data: null,
    diagnostics: [{ severity: "warning", code: "ql-data-invalid-json", message: hit.error, file }],
  }
}

function fileData(
  component: ComponentRef,
  content: string,
): Pick<SectionData, "data" | "diagnostics"> {
  try {
    return { data: JSON.parse(content), diagnostics: [] }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid stage data JSON."
    const file = `${component}:data`
    return {
      data: null,
      diagnostics: [{ severity: "warning", code: "stage-data-invalid-json", message, file }],
    }
  }
}

/** The data read straight from the document's fence or the stage's data file. */
function parsedSectionData(input: SectionInput): SectionData {
  const fallbackMarkdown = input.markdown
  if (input.source === "fence") return { ...fenceData(input), fallbackMarkdown }
  if (input.source === "file" && input.fileContent)
    return { ...fileData(input.component, input.fileContent), fallbackMarkdown }
  return { data: null, fallbackMarkdown, diagnostics: [] }
}

/**
 * Project one component section safely with document-first degradation:
 * Missing or malformed `ql-data` NEVER blanks or rejects the section — the human-readable
 * Markdown always survives cleanly alongside non-blocking diagnostics.
 */
export function projectComponentSection(
  input: SectionInput,
  port?: Pick<ComponentEnginePort, "resolveSectionData">,
): { view: ComponentSectionView; diagnostics: FactoryDiagnostic[] } {
  const { data, fallbackMarkdown, diagnostics } =
    input.explicitData !== undefined
      ? explicitSectionData(input)
      : ((port ? engineSectionData(input, port) : null) ?? parsedSectionData(input))
  return {
    view: {
      component: input.component,
      componentDigest: input.componentDigest,
      title: input.title,
      render: input.render,
      data,
      fallbackMarkdown: fallbackMarkdown || input.markdown,
      readOnly: input.readOnly ?? true,
    },
    diagnostics,
  }
}
