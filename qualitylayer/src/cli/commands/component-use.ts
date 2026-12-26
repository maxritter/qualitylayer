// `qualitylayer component use <name|ref|path> --factory <id>`: wires a component into a factory.
import {
  validateFactoryDraftPayload,
  useComponentInFactory as wireComponentInFactory,
} from "../../core/factory/index.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { FACTORIES_REPO_DIR } from "../../factory-contracts.ts"
import { normalizeComponentRefInput } from "./component-shared.ts"
import {
  bad,
  badCause,
  flagValue,
  positionalArgs,
  resolveScope,
  validationFailed,
  writeDraftFilesTo,
} from "./factory-cli-shared.ts"

type Parameters = Record<string, string | boolean | number>

function flagValues(args: string[], flag: string): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const next = args[i + 1]
    if (args[i] === flag && next !== undefined) {
      out.push(next)
      i++
    }
  }
  return out
}

function parseWithPairs(raw: readonly string[]): Parameters {
  const out: Parameters = {}
  for (const entry of raw) {
    const eq = entry.indexOf("=")
    if (eq === -1) continue
    const key = entry.slice(0, eq).trim()
    const valRaw = entry.slice(eq + 1).trim()
    if (!key) continue
    if (valRaw === "true") out[key] = true
    else if (valRaw === "false") out[key] = false
    else if (/^-?\d+(?:\.\d+)?$/.test(valRaw)) out[key] = Number(valRaw)
    else out[key] = valRaw
  }
  return out
}

export async function handleUse(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const refRaw = positionalArgs(args, ["--factory", "--as", "--after", "--before", "--with"])[0]
  const factoryId = flagValue(args, "--factory")
  if (!refRaw || !factoryId) {
    return bad(
      "usage: qualitylayer component use <ref> --factory <id> [--as <id>] [--after <target>|--before <target>] [--with key=val]",
    )
  }
  const ref = normalizeComponentRefInput(scope.root, refRaw)
  const asId = flagValue(args, "--as")
  const after = flagValue(args, "--after")
  const before = flagValue(args, "--before")
  if (after && before) return bad("Specify only one of --after or --before")
  const withParams = parseWithPairs(flagValues(args, "--with"))

  try {
    const draft = await wireComponentInFactory(ctx, scope.root, {
      ref: { projectId: scope.projectId, checkoutId: scope.checkoutId, factoryId },
      component: ref,
      ...(asId ? { as: asId } : {}),
      ...(after ? { anchor: { side: "after", target: after } } : {}),
      ...(before ? { anchor: { side: "before", target: before } } : {}),
      ...(Object.keys(withParams).length > 0 ? { with: withParams } : {}),
    })
    const validated = await validateFactoryDraftPayload(ctx, scope.root, draft)
    if (!validated.valid) {
      return validationFailed(
        `Wiring ${ref} into factory "${factoryId}" produced validation errors`,
        validated.diagnostics,
        "Adjust target anchor, id, or parameters.",
      )
    }
    const dir = `${FACTORIES_REPO_DIR}/${factoryId}`
    const written = await writeDraftFilesTo(ctx, scope.root, dir, draft.files)
    return ok({
      factoryId,
      component: ref,
      valid: true,
      files: written,
    })
  } catch (cause) {
    return badCause(cause)
  }
}
