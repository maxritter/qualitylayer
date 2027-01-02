// What a factory needs from this machine beside its agents: capabilities and tools.
import type { Ctx } from "../../ctx.ts"
import type {
  ComponentRef,
  ComponentScope,
  FactorySpec,
  FactoryTeammateReadiness,
} from "../../factory-contracts.ts"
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

/**
 * OFS root capabilities that local profile 1 does not supply. `hooks` and `networkPolicy` are not among them:
 * validation names both, and a factory that still has one starts (retired-keys.ts).
 */
const UNSUPPLIED_CAPABILITIES = ["mcpServers", "secrets"] as const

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

/** What the factory starts beside its agents: the forge's CLI. */
export const requiredToolsOf = (ctx: Ctx, { pr }: FactorySpec): RequiredTool[] =>
  pr ? [forgeCliTool(ctx, pr)] : []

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
