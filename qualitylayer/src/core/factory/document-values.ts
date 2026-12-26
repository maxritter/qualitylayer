// Reads the loosely typed YAML documents of a factory: each helper answers for one shape a field may have.
import { isRecord, recordOrEmpty } from "./plain-record.ts"

/** The block that carries QualityLayer's own fields in every Open Factory Spec document. */
export const EXT = "x-qualitylayer"

export type Fields = Record<string, unknown>

export const recordOf = (value: unknown): Fields | undefined =>
  isRecord(value) ? value : undefined

/** The `x-qualitylayer` fields of a mapping; none when it has no such block. */
export const extensionOf = (value: unknown): Fields => recordOrEmpty(recordOrEmpty(value)[EXT])

export const textOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined

export const numberOf = (value: unknown): number | undefined =>
  typeof value === "number" ? value : undefined

export const flagOf = (value: unknown): boolean | undefined =>
  typeof value === "boolean" ? value : undefined

export const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])

export const stringsOf = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.map(String) : undefined

export const isText = (value: unknown): value is string => typeof value === "string"

/** `{ param: <id> }`: the field takes the value of a parameter. */
export const paramRefOf = (value: unknown): { param: string } | undefined =>
  isRecord(value) && typeof value.param === "string" ? { param: value.param } : undefined

export const oneOf = <T>(value: unknown, allowed: readonly T[]): T | undefined =>
  allowed.find((each) => each === value)

type Given<T> = { [K in keyof T]?: Exclude<T[K], undefined> }

/** The fields that have a value, in their order: an absent field stays out of the frozen DTO. */
export const given = <T extends object>(fields: T): Given<T> =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Given<T>
