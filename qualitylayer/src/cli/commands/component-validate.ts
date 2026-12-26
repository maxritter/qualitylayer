// `qualitylayer component validate [name|ref|path]`: one component, or every one of this checkout.
import { isAbsolute, relative, resolve } from "node:path"
import {
  enrichComponentDescriptor,
  enrichComponentDescriptors,
  listComponentsForCheckout,
  resolveComponent,
  validateComponentTree,
} from "../../core/factory/index.ts"
import type { Ctx, Result } from "../../ctx.ts"
import { COMPONENTS_REPO_DIR, type ComponentDescriptor } from "../../factory-contracts.ts"
import {
  consentHintFor,
  holdsComponent,
  normalizeComponentRefInput,
  pathFromCheckout,
  readComponentFolder,
} from "./component-shared.ts"
import {
  bad,
  type CheckoutScope,
  formatTable,
  positionalArgs,
  resolveScope,
  validationFailed,
} from "./factory-cli-shared.ts"

function formatValidateSummary(descriptor: ComponentDescriptor, consentHint?: string): string {
  const lines = [
    `valid: ${descriptor.ref} (${descriptor.kind}, trust: ${descriptor.trust}, git: ${descriptor.gitShareState})`,
    ...(descriptor.usedBy.length > 0 ? [`usedBy: ${descriptor.usedBy.join(", ")}`] : []),
    ...(consentHint ? [`consent: ${consentHint}`] : []),
  ]
  return lines.join("\n")
}

function toComponentValidateResult(
  label: string,
  descriptor: ComponentDescriptor,
): Result<unknown> {
  const consentHint = consentHintFor(descriptor.trust, descriptor.capabilities)
  if (!descriptor.valid) {
    return validationFailed(
      `Component "${label}" failed validation`,
      descriptor.diagnostics,
      "Fix the reported schema or sidecar issue.",
    )
  }
  return {
    ok: true,
    data: { valid: true, descriptor, ...(consentHint ? { consentHint } : {}) },
    terminalText: formatValidateSummary(descriptor, consentHint),
  }
}

/** A component folder outside `.qualitylayer/components/`, checked where it lies. */
async function validateFolder(
  ctx: Ctx,
  root: string,
  folder: string,
  relDir: string,
): Promise<Result<unknown>> {
  const { files, folderName } = await readComponentFolder(ctx, folder)
  const parsed = validateComponentTree({
    ref: `local/${folderName}`,
    origin: "local",
    folderName,
    relDir,
    rawFiles: files,
  })
  const descriptor = await enrichComponentDescriptor(ctx, root, parsed.descriptor, files)
  return toComponentValidateResult(folderName, descriptor)
}

async function validateSingleComponentTarget(
  ctx: Ctx,
  scope: CheckoutScope,
  target: string,
): Promise<Result<unknown>> {
  const candidatePath = pathFromCheckout(scope.root, target)
  const relFromRoot = relative(resolve(scope.root), resolve(candidatePath)).replace(/\\/g, "/")
  const isRepoComponentDir =
    relFromRoot.startsWith(`${COMPONENTS_REPO_DIR}/`) &&
    !relFromRoot.slice(`${COMPONENTS_REPO_DIR}/`.length).includes("/")
  if (!isRepoComponentDir && (await holdsComponent(ctx, candidatePath))) {
    const insideCheckout = relFromRoot && !relFromRoot.startsWith("..") && !isAbsolute(relFromRoot)
    return validateFolder(ctx, scope.root, candidatePath, insideCheckout ? relFromRoot : target)
  }

  const ref = normalizeComponentRefInput(scope.root, target)
  const resolved = await resolveComponent(
    ctx,
    scope.root,
    { projectId: scope.projectId, checkoutId: scope.checkoutId },
    ref,
  )
  if (!resolved) return bad(`Component "${target}" not found`)
  const descriptor = await enrichComponentDescriptor(
    ctx,
    scope.root,
    resolved.descriptor,
    resolved.rawFiles,
  )
  return toComponentValidateResult(ref, descriptor)
}

const localsTable = (locals: readonly ComponentDescriptor[]): string =>
  locals.length === 0
    ? "No local components found under .qualitylayer/components/."
    : formatTable(
        ["REF", "KIND", "TRUST", "GIT", "USED BY"],
        locals.map((c) => [
          c.ref,
          c.kind,
          c.trust,
          c.gitShareState,
          c.usedBy.length > 0 ? c.usedBy.join(", ") : "-",
        ]),
      )

export async function handleValidate(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const target = positionalArgs(args, [])[0]
  if (target) return validateSingleComponentTarget(ctx, scope, target)

  const raw = await listComponentsForCheckout(ctx, scope.root, {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
  })
  const all = await enrichComponentDescriptors(ctx, scope.root, raw)
  const locals = all.filter((c) => c.origin === "local")
  const invalid = locals.filter((c) => !c.valid)
  if (invalid.length > 0) {
    return validationFailed(
      `${invalid.length} local component(s) failed validation`,
      invalid.flatMap((c) => c.diagnostics),
      "Fix the reported component issue.",
    )
  }
  return {
    ok: true,
    data: { valid: true, checked: locals.length, components: locals },
    terminalText: localsTable(locals),
  }
}
