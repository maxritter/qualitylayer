// `qualitylayer component` CLI: list, schema, init, validate, preview, use, eject, sync, grants, revoke.
import {
  applyGitignoreVisibilityPatch,
  computeGitVisibility,
  enrichComponentDescriptors,
  listComponentsForCheckout,
  readRepoFolder,
} from "../../core/factory/index.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { COMPONENTS_REPO_DIR, type ComponentDescriptor } from "../../factory-contracts.ts"
import { handleEject, handleInit } from "./component-create.ts"
import { GRANTS_USAGE, handleGrants, handleRevoke, REVOKE_USAGE } from "./component-grants.ts"
import { handlePreview } from "./component-preview.ts"
import { handleUse } from "./component-use.ts"
import { handleValidate } from "./component-validate.ts"
import { bad, flagValue, formatTable, resolveScope, schemaReply } from "./factory-cli-shared.ts"

const SUB_USAGES: Readonly<Record<string, string>> = {
  list: "qualitylayer component list [--kind plan-block|check|review|stage|build-block|verify-block|skill|blueprint] [--json]",
  schema:
    "qualitylayer component schema [component|render|check-result|bridge|imports-lock|x-qualitylayer|local-state|standard-overlay | --list]",
  init: "qualitylayer component init <name> --kind <plan-block|check|review|stage> [--tier 1|2] [--from <ref>]",
  validate: "qualitylayer component validate [name|ref|path] [--json]",
  preview:
    "qualitylayer component preview <name|ref|path> [--data <file>] [--theme light|dark] [--json]",
  use: "qualitylayer component use <name|ref|path> --factory <id> [--as <id>] [--after <target> | --before <target>] [--with key=val]",
  eject: "qualitylayer component eject <ql-ref> [--as <local-name>]",
  sync: "qualitylayer component sync [--apply] [--json]",
  grants: GRANTS_USAGE,
  revoke: REVOKE_USAGE,
}

export function componentSubUsage(sub: string | undefined): string | null {
  return sub !== undefined && Object.hasOwn(SUB_USAGES, sub) ? (SUB_USAGES[sub] ?? null) : null
}

function formatComponentListTable(components: readonly ComponentDescriptor[]): string {
  if (components.length === 0) return "No components found."
  const rows = components.map((c) => [c.ref, c.kind, c.origin, c.trust, c.title])
  return formatTable(["REF", "KIND", "ORIGIN", "TRUST", "TITLE"], rows)
}

async function handleList(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const kindFilter = flagValue(args, "--kind")
  const raw = await listComponentsForCheckout(ctx, scope.root, {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
  })
  const all = await enrichComponentDescriptors(ctx, scope.root, raw)
  const components = kindFilter ? all.filter((c) => c.kind === kindFilter) : all
  return {
    ok: true,
    data: {
      projectId: scope.projectId,
      checkoutId: scope.checkoutId,
      count: components.length,
      components,
    },
    terminalText: formatComponentListTable(components),
  }
}

async function handleSync(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const scope = await resolveScope(ctx)
  const apply = args.includes("--apply")
  const all = await listComponentsForCheckout(ctx, scope.root, {
    projectId: scope.projectId,
    checkoutId: scope.checkoutId,
  })
  const locals = all.filter((c) => c.origin === "local")
  const relPaths: string[] = []
  for (const comp of locals) {
    if (!comp.relDir) continue
    const tree = await readRepoFolder(ctx, scope.root, comp.relDir)
    for (const f of Object.keys(tree.files)) relPaths.push(`${comp.relDir}/${f}`)
  }
  if (relPaths.length === 0) relPaths.push(`${COMPONENTS_REPO_DIR}/example/component.yaml`)
  if (apply) await applyGitignoreVisibilityPatch(ctx, scope.root)
  const gitVisibility = await computeGitVisibility(ctx, scope.root, relPaths)
  const invalid = locals.filter((c) => !c.valid)
  return ok({
    applied: apply,
    localCount: locals.length,
    validCount: locals.length - invalid.length,
    invalidRefs: invalid.map((c) => c.ref),
    gitVisibility,
  })
}

const SUBS = new Map<string, (ctx: Ctx, args: string[]) => Promise<Result<unknown>>>([
  ["list", handleList],
  ["schema", (_ctx, args) => schemaReply(args, "component")],
  ["init", handleInit],
  ["validate", handleValidate],
  ["preview", handlePreview],
  ["use", handleUse],
  ["eject", handleEject],
  ["sync", handleSync],
  ["grants", handleGrants],
  ["revoke", handleRevoke],
])

export async function componentCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub = "", ...rest] = args
  const run = SUBS.get(sub)
  return run ? run(ctx, rest) : bad(`usage: qualitylayer component ${[...SUBS.keys()].join(" | ")}`)
}
