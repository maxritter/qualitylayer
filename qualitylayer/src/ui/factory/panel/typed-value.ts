// A typed parameter value: what does not fit, in words, before anything is saved.
import type { FactoryParameterDef } from "../../../factory-contracts.ts"
import type { ParamValue } from "../standard-config.ts"

type NumberDef = Extract<FactoryParameterDef, { type: "number" }>
type TextDef = Extract<FactoryParameterDef, { type: "string" }>

function numberProblem({ min, max }: NumberDef, text: string): string | null {
  const value = Number(text)
  if (text.trim() === "" || !Number.isFinite(value)) return "Enter a number."
  if (min !== undefined && value < min) return `At least ${min}.`
  return max !== undefined && value > max ? `At most ${max}.` : null
}

function textProblem({ maxLength, pattern }: TextDef, text: string): string | null {
  if (maxLength !== undefined && text.length > maxLength) return `At most ${maxLength} characters.`
  if (pattern === undefined) return null
  try {
    return new RegExp(`^(?:${pattern})$`).test(text) ? null : `Must match ${pattern}.`
  } catch {
    return null
  }
}

export const fieldProblem = (def: NumberDef | TextDef, text: string): string | null =>
  def.type === "number" ? numberProblem(def, text) : textProblem(def, text)

export const typedValue = (def: NumberDef | TextDef, text: string): ParamValue =>
  def.type === "number" ? Number(text) : text
