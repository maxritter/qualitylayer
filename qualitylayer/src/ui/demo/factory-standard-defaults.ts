// Standard's defaults: personal and per repository, kept in memory for this demo session.

import type { FactorySpec } from "../../factory-contracts.ts"
import type {
  StandardDefaultsApi,
  StandardDefaultsState,
  StandardDefaultsTarget,
} from "../api-factories.ts"
import { ApiError } from "../http.ts"
import { standardSpec } from "./factory-catalog.ts"

type ParamValue = string | boolean | number
type Values = Record<string, ParamValue>

/** Standard with the given values as its parameter defaults: what new tasks start with. */
function withDefaults(spec: FactorySpec, values: Values): FactorySpec {
  const parameters = Object.fromEntries(
    Object.entries(spec.parameters).map(([id, def]) => [
      id,
      values[id] === undefined ? def : { ...def, default: values[id] },
    ]),
  ) as FactorySpec["parameters"]
  return { ...spec, parameters }
}

type Parameter = FactorySpec["parameters"][string]

/** A value of the parameter's type, or an enum choice it offers. */
function fits(def: Parameter, value: ParamValue): boolean {
  if (def.type === "enum") return def.choices.some((choice) => choice.value === value)
  if (def.type === "boolean") return typeof value === "boolean"
  return typeof value === (def.type === "number" ? "number" : "string")
}

/** The server's check: a known parameter, a value of its type, an enum choice it offers. */
function validate(spec: FactorySpec, patch: Record<string, ParamValue | null>) {
  for (const [id, value] of Object.entries(patch)) {
    const def = spec.parameters[id]
    if (!def) throw new ApiError(`Standard has no parameter "${id}".`, 400, "bad_args")
    if (value !== null && !fits(def, value))
      throw new ApiError(
        `"${String(value)}" is not a choice for ${def.label ?? id}.`,
        400,
        "bad_args",
      )
  }
}

const PERSONAL = "personal"

/** Where a target's values are kept: the person's own, or one repository's. */
const scopeKey = (target: StandardDefaultsTarget) =>
  target.scope === "project" ? `project:${target.projectId ?? ""}` : PERSONAL

/** A scope's values with a patch over them: `null` removes one. */
function patched(values: Values, patch: Readonly<Record<string, ParamValue | null>>): Values {
  const next: Values = { ...values }
  for (const [id, value] of Object.entries(patch)) {
    if (value === null) delete next[id]
    else next[id] = value
  }
  return next
}

/** The values each scope holds, and how often each was written. */
class ScopedValues {
  private readonly values = new Map<string, Values>()
  private readonly writes = new Map<string, number>()

  of(scope: string): Values {
    return this.values.get(scope) ?? {}
  }

  put(scope: string, values: Values): void {
    this.values.set(scope, values)
    this.writes.set(scope, (this.writes.get(scope) ?? 0) + 1)
  }

  revision(scope: string): string {
    return `demo-${scope}-${this.writes.get(scope) ?? 0}`
  }
}

function defaultsState(held: ScopedValues, target: StandardDefaultsTarget): StandardDefaultsState {
  const spec = standardSpec()
  const scope = scopeKey(target)
  const builtin = Object.fromEntries(
    Object.entries(spec.parameters).map(([id, def]) => [id, def.default]),
  ) as Values
  const personal = held.of(PERSONAL)
  const project = target.scope === "project" ? held.of(scope) : {}
  const personalRevision = held.revision(PERSONAL)
  const scopeRevision = held.revision(scope)
  return {
    scope: target.scope,
    parameters: { ...held.of(scope) },
    personal: { ...personal },
    project: { ...project },
    builtin,
    spec: withDefaults(spec, { ...builtin, ...personal, ...project }),
    revision: Object.keys(project).length > 0 ? scopeRevision : personalRevision,
    overlayRevision: `${personalRevision}|${scopeRevision}`,
  }
}

export function createDemoStandardDefaults(): StandardDefaultsApi {
  const held = new ScopedValues()
  const read = (target: StandardDefaultsTarget) => defaultsState(held, target)

  const check = (target: StandardDefaultsTarget, expected: string | undefined) => {
    if (!expected) return
    const now = read(target)
    const known = [now.revision, now.overlayRevision, held.revision(scopeKey(target))]
    if (!known.includes(expected))
      throw new ApiError("Reload Standard defaults before saving.", 409, "conflict")
  }

  return {
    read: async (target) => read(target),
    write: async (target, patch, expectedRevision) => {
      check(target, expectedRevision)
      validate(standardSpec(), patch)
      const scope = scopeKey(target)
      held.put(scope, patched(held.of(scope), patch))
      return read(target)
    },
    reset: async (target, expectedRevision) => {
      check(target, expectedRevision)
      held.put(scopeKey(target), {})
      return read(target)
    },
  }
}

/** The demo session's Standard defaults: the Studio's Config and the page's own requests share them. */
export const demoStandardDefaultsApi: StandardDefaultsApi = createDemoStandardDefaults()
