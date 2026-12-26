// What the `qualitylayer component` subcommands share: how a component is named, and found,
// and what the person is told about its consent.
import { isAbsolute, join, relative, resolve } from "node:path"
import { readTreeFilesSafe } from "../../core/factory/index.ts"
import { trimEndCharacters } from "../../core/text-boundaries.ts"
import type { Ctx } from "../../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  type ComponentCapability,
  type ComponentRef,
  type ComponentTrustState,
} from "../../factory-contracts.ts"

function consentSubject(capabilities: readonly ComponentCapability[]): string {
  const hasView = capabilities.includes("view")
  const hasCommands = capabilities.includes("commands")
  if (hasView && hasCommands) return "Tier 2 sandboxed view and executable check command"
  if (hasView) return "Tier 2 sandboxed view"
  return hasCommands ? "Executable check command" : "Component"
}

export function consentHintFor(
  trust: ComponentTrustState,
  capabilities: readonly ComponentCapability[] = [],
): string | undefined {
  if (trust !== "needs-consent" && trust !== "drifted") return undefined
  const subject = consentSubject(capabilities)
  // Consent is given on the stage that runs it; Settings › Permissions only lists and revokes it.
  const where =
    "in the QualityLayer App: Factories › the factory that uses it › the stage that runs it › Allow on this computer"
  if (trust === "drifted") {
    return `${subject} changed since consent was granted. Allow it again ${where}.`
  }
  return `${subject} requires one-time human consent before execution. Allow it ${where} (or when prompted on first run).`
}

export function normalizeComponentRefInput(checkoutRoot: string, raw: string): ComponentRef {
  const trimmed = raw.trim()
  if (trimmed.startsWith("ql/") || trimmed.startsWith("local/")) {
    return trimmed as ComponentRef
  }
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    const abs = isAbsolute(trimmed) ? resolve(trimmed) : resolve(checkoutRoot, trimmed)
    const rel = relative(resolve(checkoutRoot), abs).replace(/\\/g, "/")
    const prefix = `${COMPONENTS_REPO_DIR}/`
    if (rel.startsWith(prefix)) {
      const rest = trimEndCharacters(rel.slice(prefix.length), "/")
      if (rest && !rest.includes("/")) return `local/${rest}` as ComponentRef
    }
    return trimmed as ComponentRef
  }
  return `local/${trimmed}` as ComponentRef
}

/** A path the person typed, read from the checkout root when it is relative. */
export const pathFromCheckout = (checkoutRoot: string, target: string): string =>
  isAbsolute(target) ? target : resolve(checkoutRoot, target)

export const holdsComponent = (ctx: Ctx, folder: string): Promise<boolean> =>
  ctx.fs.exists(join(folder, "component.yaml"))

/** A component folder's files, under the name its last path part gives it. */
export async function readComponentFolder(ctx: Ctx, folder: string) {
  const tree = await readTreeFilesSafe(ctx, folder)
  const folderName = folder.split(/[\\/]/).filter(Boolean).at(-1) ?? "component"
  return { files: tree.files, folderName }
}
