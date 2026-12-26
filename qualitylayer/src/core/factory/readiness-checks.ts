// What a factory needs from this machine beside its agents: capabilities, tools and the person's consent.
import type { Ctx } from "../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  type ComponentRef,
  type ComponentScope,
  type FactorySpec,
  type FactoryTeammateReadiness,
} from "../../factory-contracts.ts"
import { ownValue } from "../own-value.ts"
import { commandSetDigest, runnerDocuments } from "./command-set.ts"
import { type RawTreeFile, readRepoFolder } from "./components/digest.ts"
import { type readLocalFactoryState, resolveComponent } from "./components/resolve.ts"
import { recordOrEmpty } from "./plain-record.ts"
import { parseYamlCst } from "./yaml-cst.ts"

type LocalFactoryState = Awaited<ReturnType<typeof readLocalFactoryState>>
type UnsupportedCapability = FactoryTeammateReadiness["unsupportedCapabilities"][number]
type RequiredTool = FactoryTeammateReadiness["requiredTools"][number]
type UnconsentedItem = FactoryTeammateReadiness["unconsentedItems"][number]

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
  return runnerDocuments(rawFiles).flatMap(({ relPath, runner }) => {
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
  toolPaths: LocalFactoryState["tools"],
): Promise<RequiredTool[]> {
  const tools: RequiredTool[] = []
  for (const [tool, required] of localToolNeeds(spec))
    tools.push(await localTool(ctx, tool, required, ownValue(toolPaths, tool)))
  if (spec.pr) tools.push(forgeCliTool(ctx, spec.pr))
  return tools
}

/** The factory's own commands, until the person has allowed exactly these. */
export function unconsentedCommands(
  spec: FactorySpec,
  rawFiles: Record<string, RawTreeFile>,
  grants: LocalFactoryState["grants"],
): UnconsentedItem[] {
  if (spec.builtIn) return []
  const { hasCustomCommands, digest, summary } = commandSetDigest(spec, rawFiles)
  const isGranted = grants.some(
    (grant) => grant.kind === "command-set" && grant.id === spec.id && grant.digest === digest,
  )
  if (!hasCustomCommands || isGranted) return []
  return [{ kind: "command-set", id: spec.id, digest, summary, sourceFile: "factory.yaml" }]
}

/** The repository's own components a factory uses: which need consent, and the files they consist of. */
export async function localComponentNeeds(
  ctx: Ctx,
  checkoutRoot: string,
  spec: FactorySpec,
  at: { scope: ComponentScope; grants: LocalFactoryState["grants"] },
): Promise<{ unconsented: UnconsentedItem[]; relPaths: string[] }> {
  const unconsented: UnconsentedItem[] = []
  const relPaths: string[] = []
  for (const ref of Object.keys(spec.components)) {
    if (!ref.startsWith("local/")) continue
    const component = await resolveComponent(ctx, checkoutRoot, at.scope, ref as ComponentRef, {
      grants: at.grants,
    })
    if (!component) continue
    const { trust, digest, capabilities, name, relDir } = component.descriptor
    if (trust === "needs-consent" || trust === "drifted") {
      unconsented.push({
        kind: "component",
        id: ref,
        digest,
        summary: `Local component ${ref} (${capabilities.join(", ")})`,
        sourceFile: `${COMPONENTS_REPO_DIR}/${name}/component.yaml`,
      })
    }
    if (relDir) {
      const { files } = await readRepoFolder(ctx, checkoutRoot, relDir)
      relPaths.push(...Object.keys(files).map((rel) => `${relDir}/${rel}`))
    }
  }
  return { unconsented, relPaths }
}
