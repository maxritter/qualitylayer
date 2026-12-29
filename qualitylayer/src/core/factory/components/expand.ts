// Resolves and validates every component reference inside a factory, verifying kind match,
// `onSlice` eligibility, `with:` parameter types, and producing the pinned component closure.
import type { Ctx } from "../../../ctx.ts"
import type {
  CatalogKind,
  ComponentOrigin,
  ComponentRef,
  ComponentScope,
  FactoryDiagnostic,
  FactoryParameterDef,
} from "../../../factory-contracts.ts"
import { ownValue } from "../../own-value.ts"
import { near } from "../near-name.ts"
import { componentsFolder } from "../personal.ts"
import type { ParsedComponent } from "./manifest.ts"
import { builtinComponentMap, repoFolderNames, resolveComponent } from "./resolve.ts"

export type ComponentReferenceSite = {
  ref: ComponentRef
  expectedKinds: readonly CatalogKind[]
  where: string
  /** The line of `where` that names it, when the site knows it. */
  line?: number
  withParams?: Readonly<Record<string, unknown>>
  requireOnSlice?: boolean
}

export type PinnedComponentClosure = Record<
  string,
  { origin: ComponentOrigin; kind: CatalogKind; version: string; digest: string }
>

type NumberParameterDef = Extract<FactoryParameterDef, { type: "number" }>

function isNumberInRange(def: NumberParameterDef, value: unknown): boolean {
  if (typeof value !== "number" || !Number.isFinite(value)) return false
  const belowMin = def.min !== undefined && value < def.min
  const aboveMax = def.max !== undefined && value > def.max
  return !belowMin && !aboveMax
}

/** What the parameter accepts, when `value` is not that. */
function unmetValueRule(def: FactoryParameterDef, value: unknown): string | null {
  switch (def.type) {
    case "enum": {
      const choices = def.choices.map((c) => c.value)
      const chosen = typeof value === "string" && choices.includes(value)
      return chosen ? null : `must be one of: ${choices.join(", ")}`
    }
    case "boolean":
      return typeof value === "boolean" ? null : "must be a boolean"
    case "number":
      return isNumberInRange(def, value) ? null : "is out of range or not a number"
    case "string":
      return typeof value === "string" ? null : "must be a string"
  }
}

function withParamProblems(
  site: ComponentReferenceSite,
  declared: Readonly<Record<string, FactoryParameterDef>>,
): FactoryDiagnostic[] {
  return Object.entries(site.withParams ?? {}).flatMap(([key, value]): FactoryDiagnostic[] => {
    const def = ownValue(declared, key)
    if (!def) {
      return [
        {
          severity: "error",
          code: "ql.component.with-unknown",
          message: `Component ${site.ref} has no declared parameter "${key}"`,
          file: site.where,
        },
      ]
    }
    const unmet = unmetValueRule(def, value)
    if (unmet === null) return []
    return [
      {
        severity: "error",
        code: "ql.component.with-value",
        message: `Parameter "${key}" of ${site.ref} ${unmet}`,
        file: site.where,
      },
    ]
  })
}

/** Built-in checks quick enough to run after every slice without declaring it. */
const FAST_BUILTIN_CHECKS: readonly string[] = [
  "ql/check/project-checks",
  "ql/check/betterleaks",
  "ql/check/qlty",
]

function canRunOnSlice({ descriptor, command }: ParsedComponent): boolean {
  if (command?.onSlice === true) return true
  return descriptor.origin === "builtin" && FAST_BUILTIN_CHECKS.includes(descriptor.ref)
}

function siteProblem(
  site: ComponentReferenceSite,
  code: string,
  message: string,
): FactoryDiagnostic {
  return {
    severity: "error",
    code,
    message,
    file: site.where,
    ...(site.line === undefined ? {} : { line: site.line }),
  }
}

/** Why the component cannot be used where the site names it. */
function siteProblems(site: ComponentReferenceSite, comp: ParsedComponent): FactoryDiagnostic[] {
  const problems: FactoryDiagnostic[] = []
  if (!comp.descriptor.valid) {
    problems.push(
      siteProblem(
        site,
        "ql.component.invalid",
        `Referenced component "${site.ref}" has validation errors`,
      ),
    )
  }
  if (!site.expectedKinds.includes(comp.descriptor.kind)) {
    problems.push(
      siteProblem(
        site,
        "ql.component.kind-mismatch",
        `Component "${site.ref}" has kind "${comp.descriptor.kind}", expected ${site.expectedKinds.join(" or ")}`,
      ),
    )
  }
  if (site.requireOnSlice && !canRunOnSlice(comp)) {
    problems.push(
      siteProblem(
        site,
        "ql.component.on-slice",
        `Check "${site.ref}" cannot run in whileBuilding.onSlice without declaring onSlice: true`,
      ),
    )
  }
  return [...problems, ...withParamProblems(site, comp.descriptor.params)]
}

/** The name that was probably meant, and the command that lists every one of that kind. */
async function missingHint(
  ctx: Ctx,
  checkoutRoot: string,
  { personal }: ComponentScope,
  { ref, expectedKinds }: ComponentReferenceSite,
): Promise<string> {
  const shipped = [...builtinComponentMap().values()]
    .filter(({ descriptor }) => expectedKinds.includes(descriptor.kind))
    .map(({ descriptor }) => descriptor.ref)
  const place = componentsFolder(ctx, checkoutRoot, personal)
  const own = await repoFolderNames(ctx, place.root, place.dir)
  const meant = near<string>(ref, [...shipped, ...own.map((name) => `local/${name}`)], 2)
  const [kind] = expectedKinds
  const list = `qualitylayer component list${kind && expectedKinds.length === 1 ? ` --kind ${kind}` : ""}`
  return `${meant ? `Did you mean ${meant}? ` : ""}\`${list}\` shows every name.`
}

/**
 * Resolves all referenced components for a factory, records cross-file diagnostics for missing,
 * invalid, wrong-kind, or ineligible components, and returns the exact pinned closure map.
 */
export async function resolveFactoryComponentClosure(
  ctx: Ctx,
  checkoutRoot: string,
  scope: ComponentScope,
  sites: readonly ComponentReferenceSite[],
  diagnostics: FactoryDiagnostic[],
): Promise<{
  closure: PinnedComponentClosure
  resolved: Map<string, ParsedComponent>
}> {
  const closure: PinnedComponentClosure = {}
  const resolved = new Map<string, ParsedComponent>()

  for (const site of sites) {
    const comp =
      resolved.get(site.ref) ?? (await resolveComponent(ctx, checkoutRoot, scope, site.ref))
    if (!comp) {
      diagnostics.push({
        ...siteProblem(
          site,
          "ql.component.not-found",
          `Referenced component "${site.ref}" was not found`,
        ),
        hint: await missingHint(ctx, checkoutRoot, scope, site),
      })
      continue
    }
    resolved.set(site.ref, comp)
    diagnostics.push(...siteProblems(site, comp))

    const { origin, kind, version, digest } = comp.descriptor
    closure[site.ref] = { origin, kind, version, digest }
  }

  return { closure, resolved }
}
