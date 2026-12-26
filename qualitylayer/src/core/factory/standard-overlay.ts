// Personal ~/.qualitylayer/factories/standard.override.yaml (ql/standard only).
import { join } from "node:path"
import { stringify as stringifyYaml } from "yaml"
import type { Ctx } from "../../ctx.ts"
import { type FactoryDiagnostic, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { sha256Text } from "./components/digest.ts"
import { isRecord } from "./plain-record.ts"
import { withoutRetired } from "./retired-parameters.ts"
import { validateQlDef } from "./schemas.ts"
import { parseYamlCst } from "./yaml-cst.ts"

export type StandardOverlayDoc = {
  overlay: 1
  factory: typeof STANDARD_FACTORY_ID
  migrated?: {
    from: "config.json"
    defaultsVersion: number
    sha256: string
    at: string
  }
  parameters?: Record<string, string | boolean | number>
  reviews?: {
    "second-opinion"?: {
      points?: { plan?: "off" | "risky" | "always"; change?: "off" | "risky" | "always" }
      pairing?: Record<string, { agent: string; model?: string }>
    }
  }
  bindings?: Record<
    string,
    {
      smallChange?: { model: string }
      subagents?: { model: string }
      designReview?: { model: string }
      secondOpinion?: { model: string }
    }
  >
}

export function standardOverridePath(ctx: Ctx): string {
  return join(ctx.home, "factories", "standard.override.yaml")
}

export async function readStandardOverlay(ctx: Ctx): Promise<{
  overlay: StandardOverlayDoc | null
  revision: string
  diagnostics: FactoryDiagnostic[]
}> {
  const path = standardOverridePath(ctx)
  if (!(await ctx.fs.exists(path))) {
    return { overlay: null, revision: sha256Text(""), diagnostics: [] }
  }
  const text = await ctx.fs.readFile(path)
  const revision = sha256Text(text)
  const diagnostics: FactoryDiagnostic[] = []
  const parsed = parseYamlCst(text, "standard.override.yaml", diagnostics)
  if (isRecord(parsed.value)) {
    validateQlDef("standardOverlay", parsed.value, "standard.override.yaml", diagnostics)
  }
  const valid = !diagnostics.some((d) => d.severity === "error")
  const overlay = valid && isRecord(parsed.value) ? (parsed.value as StandardOverlayDoc) : null
  if (overlay?.parameters) overlay.parameters = withoutRetired(overlay.parameters)
  return {
    overlay,
    revision,
    diagnostics,
  }
}

export async function writeStandardOverlay(
  ctx: Ctx,
  overlay: StandardOverlayDoc,
): Promise<{ revision: string; path: string }> {
  const normalized: StandardOverlayDoc = {
    ...overlay,
    overlay: 1,
    factory: STANDARD_FACTORY_ID,
  }
  const diagnostics: FactoryDiagnostic[] = []
  validateQlDef("standardOverlay", normalized, "standard.override.yaml", diagnostics)
  if (diagnostics.length > 0) {
    throw new Error(`Invalid standard.override.yaml: ${diagnostics[0]?.message ?? "schema error"}`)
  }
  const path = standardOverridePath(ctx)
  await ctx.fs.mkdir(join(ctx.home, "factories"))
  const rawYaml = stringifyYaml(normalized, { version: "1.1", lineWidth: 120 })
  const content = rawYaml.endsWith("\n") ? rawYaml : `${rawYaml}\n`
  await ctx.fs.atomicWrite(path, content)
  return { revision: sha256Text(content), path }
}

/**
 * Safely updates `parameters` inside `~/.qualitylayer/factories/standard.override.yaml` while
 * preserving `overlay: 1`, `factory: ql/standard`, `migrated`, `reviews`, and `bindings`.
 * Returns a conflict descriptor when `expectedRevision` does not match the file on disk.
 */
export async function updateStandardOverlayParameters(
  ctx: Ctx,
  parameters: Record<string, string | boolean | number>,
  expectedRevision?: string,
): Promise<
  | { ok: true; revision: string; path: string; overlay: StandardOverlayDoc }
  | { ok: false; conflict: true; currentRevision: string }
> {
  const current = await readStandardOverlay(ctx)
  if (expectedRevision !== undefined && expectedRevision !== current.revision) {
    return { ok: false, conflict: true, currentRevision: current.revision }
  }
  const next: StandardOverlayDoc = {
    ...(current.overlay ?? { overlay: 1, factory: STANDARD_FACTORY_ID }),
    overlay: 1,
    factory: STANDARD_FACTORY_ID,
    parameters: {
      ...(current.overlay?.parameters ?? {}),
      ...parameters,
    },
  }
  const saved = await writeStandardOverlay(ctx, next)
  return { ok: true, revision: saved.revision, path: saved.path, overlay: next }
}
