// The `checks` of a stage as the steps of a suite: built-in checks, the factory's own commands and
// building blocks, each by its name.

import type { FactoryDiagnostic } from "../../factory-contracts.ts"
import { BUILTIN_CHECKS, SCAN_USES } from "./check-names.ts"
import { EXT, type Fields, isText } from "./document-values.ts"
import { didYouMean } from "./near-name.ts"
import { recordOrEmpty } from "./plain-record.ts"
import { addDiag } from "./validation/diagnostics.ts"

/** What the short form added, each with the stage it was written on. */
export type StageParts = { stages: Record<string, string>; suites: Record<string, string> }

/** A factory while its short forms are written out. */
export type ShortFactory = {
  doc: Fields
  root: Fields
  background: boolean
  files: Readonly<Record<string, unknown>>
  parts: StageParts
  out: FactoryDiagnostic[]
}

/** A built-in check as a step; a scan runs in every round. */
function builtinStep(use: string): Fields {
  if (SCAN_USES.has(use)) return { use, mode: "always" }
  return use === "project-checks" ? { use, onUnavailable: "recover" } : { use }
}

/** The step a name stands for, or null when nothing here has that name. */
function namedStep(name: string, commands: Fields): Fields | null {
  const run = commands[name]
  if (isText(run)) return { id: name, run, timeout: "20m", onUnavailable: "recover" }
  if (name.includes("/")) return { component: name }
  return BUILTIN_CHECKS.some((each) => each === name) ? builtinStep(name) : null
}

function stepOf({ root, out }: ShortFactory, named: unknown, where: string): Fields {
  if (!isText(named)) return recordOrEmpty(named)
  const commands = recordOrEmpty(root.commands)
  const step = namedStep(named, commands)
  if (step !== null) return step
  const own = Object.keys(commands)
  const known = own.length > 0 ? ` Its commands: ${own.join(", ")}.` : ""
  const meant = didYouMean(named, [...own, ...BUILTIN_CHECKS])
  addDiag(out, "ql.check-ref", where, `no check or command "${named}".${meant || known}`)
  return { use: "project-checks" }
}

/** Gives the stage a suite of its own and returns its name. */
export function addSuite(factory: ShortFactory, key: string, checks: readonly unknown[]): string {
  const { root } = factory
  const suites = recordOrEmpty(recordOrEmpty(root.checks).suites)
  const name = Object.hasOwn(suites, key) ? `${key}-checks` : key
  const at = `factory.yaml#/blueprint/stages/${key}/${EXT}/checks`
  const steps = checks.map((named, index) => stepOf(factory, named, `${at}/${index}`))
  factory.parts.suites[name] = key
  root.checks = { suites: { ...suites, [name]: { label: "Checks", steps } } }
  return name
}
