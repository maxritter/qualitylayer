// The Payments factory on the day before its first task (`?before`, story-world.ts): Verify has no checks and
// reviews yet. Once the person types the two lines its file ends with and saves, it is the whole factory.
import type { FactorySpec } from "../../factory-contracts.ts"
import { ON_PAYMENTS } from "./identity.ts"

const TYPED = /\n {8}checks: .*\n {8}reviewed_by: .*(?=\n*$)/

/** Whether the payments task does not exist yet. */
export const beforeTask = (): boolean =>
  typeof location !== "undefined" && new URLSearchParams(location.search).has("before")

const early = (factoryId: string): boolean => factoryId === ON_PAYMENTS.factoryId && beforeTask()

/** The factory's file as it stands on that day. */
export const fileBefore = (factoryId: string, relPath: string, content: string): string =>
  relPath === "factory.yaml" && early(factoryId) ? content.replace(TYPED, "") : content

/** The factory as it stands on that day, until `saved` holds the two lines. */
export function specBefore(spec: FactorySpec, saved: string | undefined): FactorySpec {
  const { verify } = spec.blueprint.stages
  if (!verify || !early(spec.id) || (saved !== undefined && TYPED.test(saved))) return spec
  const { suite: _suite, parallel: _parallel, ...bare } = verify
  return {
    ...spec,
    blueprint: { ...spec.blueprint, stages: { ...spec.blueprint.stages, verify: bare } },
  }
}
