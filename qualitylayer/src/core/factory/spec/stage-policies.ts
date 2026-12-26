// How a stage runs: its session, questions, loop, memory, runner and the checks while it builds.
import type {
  CheckBlockId,
  ComponentRef,
  FactoryStageDef,
  MemoryStagePolicy,
  StageSurface,
} from "../../../factory-contracts.ts"
import {
  type Fields,
  given,
  numberOf,
  oneOf,
  paramRefOf,
  stringsOf,
  textOf,
} from "../document-values.ts"
import { isRecord, recordOrEmpty } from "../plain-record.ts"
import { parseCondition } from "./conditions.ts"

const SESSION_STARTS = ["continue", "same", "fresh", "inherit"] as const

export function parseMemoryPolicy(value: unknown): MemoryStagePolicy {
  if (value === false || value === "off") return "off"
  if (value === "auto" || value === "read-only") return value
  if (!isRecord(value)) return "auto"
  return {
    read: Array.isArray(value.read)
      ? (value.read as ("project" | "personal")[])
      : Boolean(value.read),
    capture: Boolean(value.capture),
    maintain: Boolean(value.maintain),
    ...given({ tags: stringsOf(value.tags) }),
  }
}

export function sessionOf(ext: Fields, surface: StageSurface): FactoryStageDef["session"] {
  const session = recordOrEmpty(ext.session)
  const buildsByDefault = session.writes === undefined && surface === "build"
  return {
    start: oneOf(session.start, SESSION_STARTS) ?? paramRefOf(session.start) ?? "inherit",
    writes: session.writes === "workspace" || buildsByDefault ? "workspace" : "none",
  }
}

export function questionsOf(value: unknown, surface: StageSurface): FactoryStageDef["questions"] {
  if (value === "ask" || value === "non-blocking") return value
  if (value === "off" || value === false) return "off"
  return surface === "plan" ? "ask" : "off"
}

export function loopOf(ext: Fields): FactoryStageDef["loop"] {
  const loop = recordOrEmpty(ext.loop)
  return {
    maxRounds: numberOf(loop.maxRounds) ?? null,
    onBlocked: oneOf(loop.onBlocked, ["ask", "stop"] as const) ?? "handback",
  }
}

export const runnerOf = (ext: Fields, surface: StageSurface): string =>
  textOf(ext.runner) ?? (surface === "checks" ? "ql/local-shell" : "ql/local-cli")

export function whileBuildingOf(ext: Fields): FactoryStageDef["whileBuilding"] {
  if (!isRecord(ext.whileBuilding)) return undefined
  const { onSlice, onTurnEnd, when } = ext.whileBuilding
  return given({
    onSlice: stringsOf(onSlice) as (CheckBlockId | ComponentRef)[] | undefined,
    onTurnEnd: stringsOf(onTurnEnd) as (CheckBlockId | ComponentRef)[] | undefined,
    when: parseCondition(when),
  })
}
