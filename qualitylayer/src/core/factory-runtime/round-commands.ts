// The commands a round runs with the person's sign-ins, as its terms list them.

import { posix } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  FactoryAutomationDef,
  FactoryBuiltinCheckUse,
  FactoryParameterDef,
  FactorySpec,
  FactorySuiteStep,
} from "../../factory-contracts.ts"
import { resolveComponent } from "../factory/components/resolve.ts"
import { personalDir } from "../factory/personal-dir.ts"
import { ownValue } from "../own-value.ts"
import { collectStages } from "./stage-map.ts"

/** A command line and the folder of the checkout it starts in. */
type RoundCommand = { run: string; cwd: string }

const at = (run: string, cwd = "."): RoundCommand => ({ run, cwd: posix.normalize(cwd || ".") })

type Values = Readonly<Record<string, string | boolean | number>>
const defaultsOf = (defs: Readonly<Record<string, FactoryParameterDef>>): Values =>
  Object.fromEntries(Object.entries(defs).map(([id, def]) => [id, def.default]))
const filled = (run: string, values: Values): string =>
  run.replace(/\{param:([\w.-]+)\}/g, (as, id: string) => String(ownValue(values, id) ?? as))

/** The tools a built-in check starts. A regression test only looks for files. */
function builtinCommands(use: FactoryBuiltinCheckUse | undefined): RoundCommand[] {
  if (use === undefined || use === "regression-test" || use === "sonar") return []
  // The copy a round's commands run in has no Plan that could name any.
  return use === "project-checks" ? [] : [at(use)]
}

async function stepCommands(
  ctx: Ctx,
  checkoutRoot: string,
  spec: FactorySpec,
  step: FactorySuiteStep,
): Promise<RoundCommand[]> {
  const values = defaultsOf(spec.parameters)
  if (step.kind === "custom") return [at(filled(step.run, values), step.cwd)]
  if (step.kind === "builtin")
    return step.use === "sonar" && step.with?.command
      ? [at(filled(step.with.command, values))]
      : builtinCommands(step.use)
  const scope = { projectId: "", checkoutId: "", personal: personalDir(spec.relDir) }
  const component = await resolveComponent(ctx, checkoutRoot, scope, step.component)
  if (!component) return []
  const { command, descriptor, engineId } = component
  if (!command)
    return builtinCommands(engineId?.replace("ql/check/", "") as FactoryBuiltinCheckUse | undefined)
  const own = { ...defaultsOf(descriptor.params), ...values, ...step.with }
  const folder = descriptor.relDir ?? step.component
  return [at(filled(command.run, own).replaceAll("{component}", folder))]
}

/** Every command QualityLayer runs in a round with the person's sign-ins. */
export async function roundCommands(
  ctx: Ctx,
  checkoutRoot: string,
  { spec, automation }: { spec: FactorySpec; automation: FactoryAutomationDef },
): Promise<RoundCommand[]> {
  const work = [...collectStages(spec).values()].flatMap(({ stage }) => stage.work ?? [])
  const steps = Object.values(spec.suites).flatMap((suite) => suite.steps)
  const checks = await Promise.all(steps.map((step) => stepCommands(ctx, checkoutRoot, spec, step)))
  const named = Object.values(automation.commands ?? {})
  return [...work.map((run) => at(run)), ...checks.flat(), ...named.map((run) => at(run))]
}
