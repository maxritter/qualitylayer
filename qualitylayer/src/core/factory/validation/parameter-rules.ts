// The factory's parameters: what each one declares, and every field that takes its value from one.
import type { FactoryDiagnostic } from "../../../factory-contracts.ts"
import { EXT, type Fields, listOf } from "../document-values.ts"
import { isRecord } from "../plain-record.ts"
import type { RuleContext } from "./context.ts"
import { addDiag } from "./diagnostics.ts"

export function paramRefsIn(value: unknown, out: Fields[] = []): Fields[] {
  if (Array.isArray(value)) {
    for (const item of value) paramRefsIn(item, out)
  } else if (isRecord(value)) {
    if (typeof value.param === "string") out.push(value)
    for (const inner of Object.values(value)) paramRefsIn(inner, out)
  }
  return out
}

const choicesOf = (param: Fields): unknown[] =>
  listOf(param.choices).map((choice) => (isRecord(choice) ? choice.value : choice))

/** The values a parameter can take; null for one that has no closed set. */
function valuesOf(param: Fields): readonly unknown[] | null {
  if (param.type === "boolean") return [true, false]
  return param.type === "enum" ? choicesOf(param) : null
}

/** The values a condition tests its parameter for. */
function testedValues(ref: Fields): readonly unknown[] {
  if (Array.isArray(ref.in)) return ref.in
  return ref.is === undefined ? [] : [ref.is]
}

/** A field that names a parameter: it is declared, and can only yield what the field takes. */
export function expectParameter(
  { params, out }: RuleContext,
  ref: Fields,
  allowed: readonly unknown[] | null,
  where: string,
): void {
  const name = String(ref.param ?? "")
  const param = params[name]
  if (!isRecord(param)) {
    addDiag(out, "ql.param-ref", where, `parameter ${name} is not declared`)
    return
  }
  const values = valuesOf(param)
  if (values === null) return
  if (allowed && values.some((value) => !allowed.includes(value))) {
    addDiag(
      out,
      "ql.param-ref",
      where,
      `parameter ${name} can yield a value this field does not take (${allowed.join(", ")})`,
    )
  }
  for (const value of testedValues(ref)) {
    if (!values.includes(value)) {
      addDiag(out, "ql.param-ref", where, `${JSON.stringify(value)} is no value of ${name}`)
    }
  }
}

/** The same check for a field that may hold a plain value instead of a parameter. */
export function expectIfParameter(
  context: RuleContext,
  value: unknown,
  allowed: readonly unknown[],
  where: string,
): void {
  if (isRecord(value) && typeof value.param === "string")
    expectParameter(context, value, allowed, where)
}

/** Section B placement metadata: `stage`, `group` and `supersededBy` name things that exist. */
function lintParamMeta(
  { params, stageKeys, out }: RuleContext,
  id: string,
  param: Fields,
  where: string,
): void {
  if (typeof param.stage === "string" && !stageKeys.has(param.stage)) {
    addDiag(out, "ql.param-meta", where, `stage ${param.stage} is no stage of this factory`)
  }
  const named = [
    ...(typeof param.group === "string" ? [param.group] : []),
    ...(Array.isArray(param.supersededBy) ? param.supersededBy.map(String) : []),
  ]
  for (const other of named) {
    if (other === id) addDiag(out, "ql.param-meta", where, `${id} cannot name itself`)
    else if (!isRecord(params[other])) {
      addDiag(out, "ql.param-meta", where, `parameter ${other} is not declared`)
    }
  }
}

const isOutside = (value: number, { min, max }: Fields): boolean =>
  (typeof min === "number" && value < min) || (typeof max === "number" && value > max)

function lintParamDefault(param: Fields, where: string, out: FactoryDiagnostic[]): void {
  if (param.type === "enum" && !choicesOf(param).includes(param.default)) {
    addDiag(
      out,
      "ql.param-default",
      where,
      `default ${JSON.stringify(param.default)} is not one of the choices`,
    )
  }
  const { default: value } = param
  if (param.type === "number" && typeof value === "number" && isOutside(value, param)) {
    addDiag(out, "ql.param-default", where, "default is outside min and max")
  }
}

export function checkParameters(context: RuleContext): void {
  const { params, root, out } = context
  for (const [id, param] of Object.entries(params)) {
    if (!isRecord(param)) continue
    const where = `factory.yaml#/${EXT}/parameters/${id}`
    const choices = choicesOf(param)
    if (new Set(choices).size !== choices.length) {
      addDiag(out, "ql.param-choices", where, "choices repeat a value")
    }
    lintParamDefault(param, where, out)
    lintParamMeta(context, id, param, where)
  }
  for (const ref of paramRefsIn(root)) expectParameter(context, ref, null, `factory.yaml#/${EXT}`)
}
