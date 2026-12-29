// What a factory needs from this machine beside its agents: capabilities and tools.
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentRef,
  ComponentScope,
  FactorySpec,
  FactoryTeammateReadiness,
} from "../../factory-contracts.ts"
import { ownValue } from "../own-value.ts"
import { type RawTreeFile, readRepoFolder } from "./components/digest.ts"
import { resolveComponent } from "./components/resolve.ts"
import { recordOrEmpty } from "./plain-record.ts"
import { parseYamlCst } from "./yaml-cst.ts"

type UnsupportedCapability = FactoryTeammateReadiness["unsupportedCapabilities"][number]
type RequiredTool = FactoryTeammateReadiness["requiredTools"][number]

const PLATFORM_MAP: Readonly<Record<string, string>> = {
  darwin: "macos",
  linux: "linux",
  win32: "windows",
}

/** OFS root capabilities that local profile 1 does not supply. */
const UNSUPPLIED_CAPABILITIES = ["hooks", "mcpServers", "secrets", "networkPolicy"] as const

function unsuppliedCapabilities(rawFiles: Record<string, RawTreeFile>): UnsupportedCapability[] {
  const factoryYaml = rawFiles["factory.yaml"]
  if (!factoryYaml) return []
  const doc = recordOrEmpty(parseYamlCst(factoryYaml.content, "factory.yaml", []).value)
  const isDeclared = (value: unknown) =>
    value !== undefined && (!Array.isArray(value) || value.length > 0)
  return UNSUPPLIED_CAPABILITIES.filter((kind) => isDeclared(doc[kind])).map((kind) => ({
    kind,
    detail: `Factory declares OFS "${kind}", which local profile 1 does not supply.`,
  }))
}

function foreignRunners(rawFiles: Record<string, RawTreeFile>): UnsupportedCapability[] {
  const currentOs = PLATFORM_MAP[process.platform] ?? process.platform
  return Object.entries(rawFiles).flatMap(([relPath, file]) => {
    if (!relPath.startsWith("runners/") || !relPath.endsWith(".yaml")) return []
    const runner = recordOrEmpty(parseYamlCst(file.content, relPath, []).value)
    const { os } = recordOrEmpty(runner.platform)
    if (typeof os !== "string" || os === currentOs) return []
    return [
      {
        kind: "runner-os" as const,
        detail: `${relPath} requires platform.os "${os}", current OS is "${currentOs}".`,
      },
    ]
  })
}

export const unsupportedCapabilitiesOf = (
  rawFiles: Record<string, RawTreeFile>,
): UnsupportedCapability[] => [...unsuppliedCapabilities(rawFiles), ...foreignRunners(rawFiles)]

/** Each local tool the suites use, once, as required as the first step that names it. */
function localToolNeeds(spec: FactorySpec): Map<string, boolean> {
  const needs = new Map<string, boolean>()
  for (const step of Object.values(spec.suites).flatMap((suite) => suite.steps)) {
    if (step.kind !== "custom") continue
    for (const tool of step.localTools ?? []) if (!needs.has(tool)) needs.set(tool, step.required)
  }
  return needs
}

async function localTool(
  ctx: Ctx,
  tool: string,
  required: boolean,
  mapped: string | undefined,
): Promise<RequiredTool> {
  if (mapped && (await ctx.fs.exists(mapped))) return { tool, available: true, required }
  return {
    tool,
    available: false,
    required,
    reason: mapped
      ? `Mapped path ${mapped} does not exist.`
      : `Local tool "${tool}" is not mapped in factories.local.json.`,
    remediation: `Map tool "${tool}" in Factory Readiness or Settings.`,
  }
}

function forgeCliTool(ctx: Ctx, { forge }: NonNullable<FactorySpec["pr"]>): RequiredTool {
  const tool = forge === "bitbucket" ? "bkt" : "gh"
  if (Bun.which(tool, { PATH: ctx.env.get("PATH") ?? "" }) !== null)
    return { tool, available: true, required: false }
  return {
    tool,
    available: false,
    required: false,
    reason: `Forge CLI "${tool}" was not found on PATH.`,
    remediation: `Install and sign in to ${tool} to create ${forge} pull requests.`,
  }
}

/** The local tools of the suites, then the forge's CLI. */
export async function requiredToolsOf(
  ctx: Ctx,
  spec: FactorySpec,
  toolPaths: Readonly<Record<string, string>>,
): Promise<RequiredTool[]> {
  const tools: RequiredTool[] = []
  for (const [tool, required] of localToolNeeds(spec))
    tools.push(await localTool(ctx, tool, required, ownValue(toolPaths, tool)))
  if (spec.pr) tools.push(forgeCliTool(ctx, spec.pr))
  return tools
}

/** The files of the repository's own components a factory uses. */
export async function localComponentFiles(
  ctx: Ctx,
  checkoutRoot: string,
  spec: FactorySpec,
  scope: ComponentScope,
): Promise<string[]> {
  const relPaths: string[] = []
  for (const ref of Object.keys(spec.components)) {
    if (!ref.startsWith("local/")) continue
    const component = await resolveComponent(ctx, checkoutRoot, scope, ref as ComponentRef)
    const relDir = component?.descriptor.relDir
    if (!relDir) continue
    const { files } = await readRepoFolder(ctx, checkoutRoot, relDir)
    relPaths.push(...Object.keys(files).map((rel) => `${relDir}/${rel}`))
  }
  return relPaths
}
