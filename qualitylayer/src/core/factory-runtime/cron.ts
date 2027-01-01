// The 5-field cron engine of factory automations: what an expression means, and when it is due in the
// factory's own time zone.

import { DAY_MS, instantOf, MINUTE_MS, type Wall, wallAt } from "./zone-clock.ts"

export type ParsedCron = {
  minutes: ReadonlySet<number>
  hours: ReadonlySet<number>
  daysOfMonth: ReadonlySet<number>
  months: ReadonlySet<number>
  daysOfWeek: ReadonlySet<number>
  domWildcard: boolean
  dowWildcard: boolean
}

type CronField = { set: Set<number>; wildcard: boolean }
type CronFields = [
  minutes: CronField,
  hours: CronField,
  daysOfMonth: CronField,
  months: CronField,
  daysOfWeek: CronField,
]

/**
 * The values each field takes: minute, hour, day of month, month, day of week. Day of week accepts
 * 0-7 with both 0 and 7 meaning Sunday, in ranges, lists and steps alike.
 */
const FIELD_RANGES = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
] as const

function parseCronRangeBounds(
  rangePart: string,
  min: number,
  max: number,
): { lo: number; hi: number; wildcard: boolean } | null {
  if (rangePart === "*") return { lo: min, hi: max, wildcard: true }
  if (rangePart.includes("-")) {
    const [loRaw, hiRaw] = rangePart.split("-", 2)
    const lo = numberIn(loRaw)
    const hi = numberIn(hiRaw)
    const valid = isIntegerWithin(lo, min, max) && isIntegerWithin(hi, min, max) && lo <= hi
    return valid ? { lo, hi, wildcard: false } : null
  }
  const single = numberIn(rangePart)
  return isIntegerWithin(single, min, max) ? { lo: single, hi: single, wildcard: false } : null
}

const numberIn = (text = ""): number => (/^\d+$/.test(text) ? Number(text) : Number.NaN)

function isIntegerWithin(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max
}

function parseCronField(expr: string, min: number, max: number): CronField | null {
  const trimmed = expr.trim()
  if (!trimmed) return null
  const set = new Set<number>()
  let wildcard = false
  for (const part of trimmed.split(",")) {
    const [rangePart, stepPart] = part.split("/")
    const step = stepPart === undefined ? 1 : numberIn(stepPart)
    if (rangePart === undefined || !Number.isInteger(step) || step <= 0) return null
    const bounds = parseCronRangeBounds(rangePart, min, max)
    if (!bounds) return null
    if (bounds.wildcard) wildcard = true
    for (let v = bounds.lo; v <= bounds.hi; v += step) set.add(v)
  }
  return set.size > 0 ? { set: new Set([...set].sort((a, b) => a - b)), wildcard } : null
}

/** The short forms, as every cron reads them. */
export const CRON_SHORT: Readonly<Record<string, string>> = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@weekly": "0 0 * * 0",
  "@monthly": "0 0 1 * *",
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
}

const fieldsOf = (expr: string): string[] => {
  const written = expr.trim().toLowerCase()
  return (CRON_SHORT[written] ?? written).split(/\s+/)
}

/** Parses a 5-field cron expression (`min hour dom month dow`) or one of its short forms. */
export function parseCron(expr: string): ParsedCron | null {
  const fields = fieldsOf(expr)
  if (fields.length !== FIELD_RANGES.length) return null
  const parsed = FIELD_RANGES.flatMap(
    ([min, max], index) => parseCronField(fields[index] ?? "", min, max) ?? [],
  )
  // A field that does not parse leaves the list short.
  if (parsed.length !== FIELD_RANGES.length) return null
  const [minutes, hours, daysOfMonth, months, dow] = parsed as CronFields
  return {
    minutes: minutes.set,
    hours: hours.set,
    daysOfMonth: daysOfMonth.set,
    months: months.set,
    daysOfWeek: new Set([...dow.set].map((day) => (day === 7 ? 0 : day))),
    domWildcard: daysOfMonth.wildcard,
    dowWildcard: dow.wildcard,
  }
}

function matchesCronDay(cron: ParsedCron, date: Date): boolean {
  const domMatch = cron.daysOfMonth.has(date.getUTCDate())
  const dowMatch = cron.daysOfWeek.has(date.getUTCDay())
  // Two named kinds of day add up; a field that starts with `*` only narrows the other.
  return cron.domWildcard || cron.dowWildcard ? domMatch && dowMatch : domMatch || dowMatch
}

const HOUR_MS = 60 * MINUTE_MS
/** 29 February may be eight years away. */
const MAX_DAYS = 9 * 366

/** Every time of the day the expression names, on each of its days from the one of `start`. */
function* wallTimes(cron: ParsedCron, start: Wall): Generator<Wall> {
  const firstDay = Math.floor(start / DAY_MS) * DAY_MS
  for (let each = 0; each < MAX_DAYS; each++) {
    const day = firstDay + each * DAY_MS
    const date = new Date(day)
    if (!cron.months.has(date.getUTCMonth() + 1) || !matchesCronDay(cron, date)) continue
    for (const hour of cron.hours)
      for (const minute of cron.minutes) yield day + hour * HOUR_MS + minute * MINUTE_MS
  }
}

/** When the expression is due in `zone`, from the first time after `after` on. */
export function* occurrences(cron: ParsedCron, zone: string, after: number): Generator<number> {
  const start = wallAt(after, zone)
  let last = after
  for (const wall of wallTimes(cron, start)) {
    if (wall <= start) continue
    const at = instantOf(wall, zone)
    // Times the clock skips all come to the moment it goes on, which counts once.
    if (at <= last) continue
    last = at
    yield at
  }
}

/** When it is due next, after `after`; null for one that never is. */
export function nextOccurrence(expr: string, zone: string, after: number): number | null {
  const cron = parseCron(expr)
  return cron ? (occurrences(cron, zone, after).next().value ?? null) : null
}
